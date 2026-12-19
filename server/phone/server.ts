import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { WebSocketServer } from "ws";
import type { ClientMsg } from "../../shared/protocol";
import type { DeviceStore } from "../devices/store";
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

/** 폰 기기 키면 기기 id와 터미널 허용 여부를, 아니면 null. */
const phoneAuth = (req: IncomingMessage, devices: DeviceStore): { id: string; terminal: boolean } | null => {
  const key = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
  const d = key ? devices.verify(key) : null;
  return d && (d.scope === "phone" || d.scope === "phone-term") ? { id: d.id, terminal: d.scope === "phone-term" } : null;
};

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
}): Promise<{ port: number; close(): Promise<void> }> {
  const { hub, devices, pairing, push } = opts;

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
        const { key } = await devices.create(name.trim().slice(0, 64), grant.terminal ? "phone-term" : "phone");
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ key }));
      },
      () => void res.writeHead(400).end(),
    );
  });

  const wss = new WebSocketServer({ noServer: true });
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
      const snapshot = () => send({ type: "phone.snapshot", conns: hub.snapshot(), terminal: auth.terminal });
      const off = hub.subscribe(({ connId, msg }) => send({ type: "phone.event", connId, msg }), { terminal: auth.terminal });
      const closed = push?.opened();
      ws.on("close", () => {
        off();
        closed?.();
      });
      ws.on("message", (data) => {
        let m: { type?: unknown; connId?: unknown; msg?: unknown };
        try {
          m = JSON.parse(String(data));
        } catch {
          return;
        }
        if (m.type === "phone.sync") return void snapshot();
        if (m.type === "phone.push") {
          const token = (m as { token?: unknown }).token;
          // APNs 기기 토큰은 16진수 문자열. URL 경로에 쓰이므로 모양을 확인한다.
          if (typeof token === "string" && /^[0-9a-f]{32,200}$/i.test(token)) push?.register(auth.id, token).catch((e) => console.error("푸시 토큰 저장 실패:", e));
          return;
        }
        if (m.type === "phone.cmd" && typeof m.connId === "string" && m.msg && typeof (m.msg as { type?: unknown }).type === "string") {
          hub.route(m.connId, m.msg as ClientMsg, { terminal: auth.terminal }).catch((e) => send({ type: "phone.error", message: e instanceof Error ? e.message : String(e) }));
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
    close: () =>
      new Promise<void>((resolve) => {
        for (const c of wss.clients) c.terminate();
        wss.close();
        http.close(() => resolve());
        http.closeAllConnections();
      }),
  };
}
