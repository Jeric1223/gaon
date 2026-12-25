// 모델을 부르지 않는 가짜 하네스와 세션 기록. 기록은 서버가 떠 있는 동안 메모리에만 둔다.
import type { ConnectionDeps } from "../../server/connection";
import type { TranscriptItem } from "../../shared/protocol";

export const REPLY = "결과는 다음과 같습니다.\n\n| 항목 | 값 |\n| --- | ---: |\n| 점검용행 | 42 |\n";

export function createFake(reply: string = REPLY): Pick<ConnectionDeps, "harness" | "history"> {
  const sessions = new Map<string, TranscriptItem[]>();
  let seq = 0;
  return {
    harness: {
      list: () => [{ id: "claude", label: "Claude", installed: true, loginCommand: "claude login", installHint: "" }],
      open: (o) => {
        const id = o.resume ?? `smoke-${++seq}`;
        return {
          async *send(text) {
            const items = sessions.get(id) ?? [];
            sessions.set(id, items);
            items.push({ type: "user", text }, { type: "text", text: reply }, { type: "done", sessionId: id });
            yield { type: "text", text: reply };
            yield { type: "done", sessionId: id };
          },
          interrupt: async () => {},
          close: async () => {},
        };
      },
    },
    history: {
      list: async () => [],
      // 실제 기록 읽기처럼 첫 메시지 앞의 가온 안내문(strip)을 뺀다.
      read: async (_cwd, id, strip) => {
        const items = sessions.get(id);
        return items ? { items: items.map((it) => (it.type === "user" ? { ...it, text: it.text.replace(strip, "").trimStart() } : it)) } : null;
      },
      has: async (_cwd, id) => sessions.has(id),
    },
  };
}
