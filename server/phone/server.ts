import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { WebSocketServer, type WebSocket } from "ws";
import type { ClientMsg } from "../../shared/protocol";
import type { DeviceFlag, DeviceStore } from "../devices/store";
import { isSendId, MAX_PHONE_MESSAGE, type PhoneAllow } from "./command";
import type { Hub } from "./hub";
import type { Pairing } from "./pairing";
import type { Push } from "./push";

const MAX_BODY = 4096;

function readJson(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new Error("too large"));
        req.destroy();
      } else chunks.push(c);
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch (e) {
        reject(e);
      }
    });
    req.on("error", reject);
  });
}

/** 폰 기기 키면 기기 id와 허용한 것을, 아니면 null. */
const phoneAuth = (req: IncomingMessage, devices: DeviceStore): { id: string; allow: Required<PhoneAllow> } | null => {
  const key = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
  const d = key ? devices.verify(key) : null;
  return d && (d.scope === "phone" || d.scope === "phone-term") ? { id: d.id, allow: { terminal: d.scope === "phone-term", changes: d.changes === true, control: d.control === true } } : null;
};

export interface PhoneServer {
  port: number;
  online(deviceId: string): boolean;
  /** 그 기기의 열린 소켓을 바로 끊는다. */
  disconnect(deviceId: string): void;
  /** 그 기기의 열린 소켓에 변경 보기 허용을 바로 반영하고 새 스냅샷을 보낸다. */
  setAllow(deviceId: string, flag: DeviceFlag, allow: boolean): void;
  close(): Promise<void>;
}

/**
 * 폰 전용 서버. 맥 화면용 서버(터미널 = 셸)와 포트를 분리해, 폰이 열 수 있는 것을 채팅 미러링으로 제한한다.
 * POST /pair {ticket, name} → 기기 키, WS /phone(Bearer 기기 키) → 스냅샷·이벤트 수신, phone.cmd 송신.
 */
export async function startPhoneServer(opts: {
  port: number;
  host: string;
  hub: Hub;
  devices: DeviceStore;
  pairing: Pairing;
  push?: Push;
  /** 폰이 티켓을 써서 기기 키를 받았다. */
  onPaired?: (ticket: string, name: string) => void;
  /** 폰 소켓이 열리거나 닫혔다. */
  onPresence?: () => void;
}): Promise<PhoneServer> {
  const { hub, devices, pairing, push } = opts;
  /** 기기 id → 열린 소켓과 그 뒷정리. 여기서 빠진 소켓이 보낸 글은 처리하지 않는다. */
  const live = new Map<string, Map<WebSocket, { drop(): void; setAllow(flag: DeviceFlag, on: boolean): void }>>();

  const http = createServer((req, res) => {
    const path = new URL(req.url ?? "/", "http://x").pathname;
    if (path !== "/pair") return void res.writeHead(404).end();
    if (req.method !== "POST") return void res.writeHead(405).end();
    readJson(req).then(
      async (body) => {
        const { ticket, name } = (body ?? {}) as { ticket?: unknown; name?: unknown };
        if (typeof ticket !== "string" || typeof name !== "string" || !name.trim()) return void res.writeHead(400).end();
        const grant = pairing.redeem(ticket);
        if (!grant) return void res.writeHead(401).end();
        const label = name.trim().slice(0, 64);
        const { key } = await devices.create(label, grant.terminal ? "phone-term" : "phone");
        opts.onPaired?.(ticket, label);
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ key }));
      },
      () => void res.writeHead(400).end(),
    );
  });

  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_PHONE_MESSAGE });
  http.on("upgrade", (req, socket, head) => {
    const path = new URL(req.url ?? "/", "http://x").pathname;
    const auth = path === "/phone" ? phoneAuth(req, devices) : null;
    if (!auth) {
      socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      const send = (m: unknown) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(m));
      const snapshot = () => send({ type: "phone.snapshot", conns: hub.snapshot(), terminal: auth.allow.terminal, ...(auth.allow.changes && { changes: true }), ...(auth.allow.control && { control: true }) });
      const off = hub.subscribe(({ connId, msg }) => send({ type: "phone.event", connId, msg, at: Date.now() }), auth.allow);
      const closed = push?.opened();
      const mine = live.get(auth.id) ?? new Map<WebSocket, { drop(): void; setAllow(flag: DeviceFlag, on: boolean): void }>();
      live.set(auth.id, mine);
      const drop = () => {
        if (!mine.delete(ws)) return;
        if (!mine.size && live.get(auth.id) === mine) live.delete(auth.id);
        off();
        closed?.();
        opts.onPresence?.();
      };
      mine.set(ws, {
        drop,
        setAllow(flag, on) {
          auth.allow[flag] = on;
          snapshot();
        },
      });
      opts.onPresence?.();
      ws.on("close", drop);
      // 너무 큰 글을 보낸 소켓은 ws가 닫는다. 듣지 않으면 앱 전체의 uncaught 예외가 된다.
      ws.on("error", () => {});
      ws.on("message", (data) => {
        // 해제한 뒤에 도착한, 이미 받아 둔 글은 버린다.
        if (!mine.has(ws)) return;
        let m: { type?: unknown; connId?: unknown; msg?: unknown };
        try {
          m = JSON.parse(String(data));
        } catch {
          return;
        }
        if (m.type === "phone.sync") return void snapshot();
        // 끊긴 사이에 보낸 메시지가 채팅에 들어갔는지 묻는다. 들어간 것만 답한다.
        if (m.type === "phone.sent") {
          const { ids } = m as { ids?: unknown };
          if (Array.isArray(ids) && ids.length <= 100 && ids.every(isSendId)) send({ type: "phone.sent", ids: hub.sent(ids), asked: ids });
          return;
        }
        if (m.type === "phone.push") {
          const token = (m as { token?: unknown }).token;
          // APNs 기기 토큰은 16진수 문자열. URL 경로에 쓰이므로 모양을 확인한다.
          if (typeof token === "string" && /^[0-9a-f]{32,200}$/i.test(token)) push?.register(auth.id, token).catch((e) => console.error("푸시 토큰 저장 실패:", e));
          return;
        }
        if (m.type === "phone.cmd" && typeof m.connId === "string" && m.msg && typeof (m.msg as { type?: unknown }).type === "string") {
          const { type: cmd, sendId } = m.msg as { type: string; sendId?: unknown };
          const id = cmd === "chat.send" && isSendId(sendId) ? sendId : undefined;
          // 이미 들어간 메시지면 chat.user가 다시 오지 않으므로 바로 알린다.
          if (id && hub.sent([id]).length) return send({ type: "phone.sent", ids: [id], asked: [id] });
          // 무엇이 실패했는지도 알려, 폰이 그 화면이나 그 메시지에 이유를 붙이게 한다.
          hub.route(m.connId, m.msg as ClientMsg, auth.allow).catch((e) => {
            // 채팅에 들어간 뒤의 실패다(응답 중 오류). 다시 보낼 메시지가 아니다.
            const lost = id && !hub.sent([id]).length;
            send({ type: "phone.error", message: e instanceof Error ? e.message : String(e), cmd: cmd.slice(0, 50), ...(lost ? { sendId: id } : {}) });
          });
        }
      });
      snapshot();
    });
  });

  // 포트를 다른 프로세스(예: 개발 서버)가 쓰고 있으면 거부한다. error를 듣지 않으면 앱 전체의 uncaught 예외가 된다.
  await new Promise<void>((resolve, reject) => {
    http.once("error", reject);
    http.listen(opts.port, opts.host, () => {
      http.off("error", reject);
      resolve();
    });
  });
  return {
    port: (http.address() as AddressInfo).port,
    online: (id) => live.has(id),
    disconnect(id) {
      for (const [ws, { drop }] of [...(live.get(id) ?? [])]) {
        drop();
        ws.terminate();
      }
    },
    setAllow(id, flag, on) {
      for (const s of live.get(id)?.values() ?? []) s.setAllow(flag, on);
    },
    close: () =>
      new Promise<void>((resolve) => {
        for (const c of wss.clients) c.terminate();
        wss.close();
        http.close(() => resolve());
        http.closeAllConnections();
      }),
  };
}
