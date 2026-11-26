import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { WebSocketServer } from "ws";
import type { ClientMsg, ServerMsg } from "../shared/protocol";
import { verifyLocalToken } from "./auth";
import type { DeviceStore } from "./devices/store";
import type { StatusJson } from "./status";

export interface ConnectionHandler {
  start(): void;
  handle(msg: ClientMsg): Promise<void>;
  close(): Promise<void>;
}

function verifyDeviceKey(header: string | undefined, devices?: DeviceStore): boolean {
  const key = header?.match(/^Bearer (.+)$/)?.[1];
  return !!key && !!devices?.verify(key);
}

export async function startServer(opts: {
  port: number;
  /** 기본 127.0.0.1. 터미널이 있어 접속 = 셸이므로 외부 주소는 개발 중 Tailscale IP처럼 믿을 수 있는 망에만 쓴다. */
  host?: string;
  localToken: string;
  workspace?: string;
  /** GET /status 응답 생성기. 없으면 /status는 404. */
  status?: () => Promise<StatusJson>;
  devices?: DeviceStore;
  /** WS 연결마다 호출되어 메시지를 처리할 핸들러를 만든다. */
  makeConnection?: (send: (m: ServerMsg) => void) => ConnectionHandler;
}): Promise<{ close(): Promise<void>; port: number }> {
  const http = createServer((req, res) => {
    const path = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
    // 기기 키는 /status만 열 수 있다. 그 외 경로는 로컬 토큰이 필요하다.
    const deviceOk = path === "/status" && verifyDeviceKey(req.headers.authorization, opts.devices);
    if (!deviceOk && !verifyLocalToken(req, opts.localToken)) {
      res.writeHead(401).end();
      return;
    }
    if (path === "/status" && opts.status) {
      opts.status().then(
        (body) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(body)),
        () => res.writeHead(500).end(),
      );
      return;
    }
    if (path === "/health") {
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ok: true }));
      return;
    }
    res.writeHead(404).end();
  });

  const wss = new WebSocketServer({ noServer: true });
  http.on("upgrade", (req, socket, head) => {
    wss.handleUpgrade(req, socket, head, (ws) => {
      if (!verifyLocalToken(req, opts.localToken)) {
        ws.close(1008, "unauthorized");
        return;
      }
      const send = (m: ServerMsg) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(m));
      send({ type: "hello", version: 1 });
      const conn = opts.makeConnection?.(send);
      if (!conn) return;
      conn.start();
      ws.on("message", (data) => {
        let msg: unknown;
        try {
          msg = JSON.parse(String(data));
        } catch {
          return;
        }
        if (msg && typeof msg === "object" && typeof (msg as { type?: unknown }).type === "string") {
          void conn.handle(msg as ClientMsg);
        }
      });
      ws.on("close", () => void conn.close());
    });
  });

  await new Promise<void>((resolve) => http.listen(opts.port, opts.host ?? "127.0.0.1", resolve));
  const port = (http.address() as AddressInfo).port;

  return {
    port,
    close: () =>
      new Promise<void>((resolve) => {
        for (const c of wss.clients) c.terminate();
        wss.close();
        http.close(() => resolve());
        http.closeAllConnections();
      }),
  };
}
