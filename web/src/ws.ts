import { BRAND } from "../../shared/brand";
import type { ClientMsg, ServerMsg } from "../../shared/protocol";

// Electron 쉘이 `#port=…&token=…`으로 실제 값을 넘긴다. 없으면 토큰이 비어 서버가 거부한다(개발 시 `bun run dev`가 출력하는 URL로 접속).
function endpoint(): { port: number; token: string } {
  const h = new URLSearchParams(location.hash.slice(1));
  return { port: Number(h.get("port")) || BRAND.serverPort, token: h.get("token") ?? "" };
}

export function connectSocket(onMessage: (m: ServerMsg) => void, onStatus: (connected: boolean) => void) {
  const { port, token } = endpoint();
  let ws: WebSocket;
  let stopped = false;
  const open = () => {
    ws = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${encodeURIComponent(token)}`);
    ws.onopen = () => onStatus(true);
    ws.onmessage = (e) => {
      try {
        onMessage(JSON.parse(String(e.data)) as ServerMsg);
      } catch {
        // 형식이 다른 메시지는 무시
      }
    };
    ws.onclose = () => {
      onStatus(false);
      if (!stopped) setTimeout(open, 1000);
    };
  };
  open();
  return {
    send: (m: ClientMsg) => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify(m)),
    close: () => {
      stopped = true;
      ws.close();
    },
  };
}
