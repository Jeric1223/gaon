import type { HarnessInfo } from "../../shared/protocol";

// 서버 openSession이 채팅으로 여는 하네스(server/harness/manager.ts의 openClaude·ENGINES와 같은 목록).
// Gemini는 사용자 MCP를 끌 수 없어 서버가 거부한다(manager.ts NOT_ISOLATED).
const CHAT = ["claude", "codex"];
const BADGE: Record<string, string> = { codex: "Codex" };

/** 새 채팅 메뉴에 보일 하네스. 설치 안 된 것도 보이되 고를 수 없게 하고 설치 안내를 붙인다. */
export function chatHarnesses(list: HarnessInfo[]): { id: string; label: string; installed: boolean; hint: string }[] {
  return CHAT.flatMap((id) => {
    const h = list.find((x) => x.id === id);
    return h ? [{ id, label: h.label, installed: h.installed, hint: h.installHint }] : [];
  });
}

/** 채팅 탭 이름 옆에 붙일 하네스 이름. 기본(Claude)이면 붙이지 않는다. */
export const harnessBadge = (id: string | undefined): string | null => (id ? (BADGE[id] ?? null) : null);
