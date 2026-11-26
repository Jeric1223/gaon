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
    // 페이지를 연 호스트로 붙는다(폰에서 Tailscale IP로 열 때). Electron은 file://이라 hostname이 비어 127.0.0.1을 쓴다.
    ws = new WebSocket(`ws://${location.hostname || "127.0.0.1"}:${port}/ws?token=${encodeURIComponent(token)}`);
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
    // 반환값을 비워 둔다: 스토어 액션이 useEffect 본문에서 그대로 반환되기 때문에 false가 새면 React가 cleanup으로 호출하려다 죽는다.
    send(m: ClientMsg): void {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m));
    },
    close: () => {
      stopped = true;
      ws.close();
    },
  };
}
