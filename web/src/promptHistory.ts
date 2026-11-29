/** 채팅별로 쓰다 만 글. 탭을 옮기면 Chat이 다시 마운트되므로 컴포넌트 밖에 둔다(새로고침하면 사라진다). */
const drafts = new Map<string, string>();

export const draftFor = (key: string) => drafts.get(key) ?? "";

export function saveDraft(key: string, text: string) {
  if (text) drafts.set(key, text);
  else drafts.delete(key);
}

/**
 * 보낸 프롬프트 사이를 ↑(-1)/↓(+1)로 오간다. index가 null이면 고르는 중이 아니다.
 * 가장 최근 것을 지나 내려오면 고르기 전에 쓰던 글(draft)로 돌아간다. 할 일이 없으면 null.
 */
export function recall(sent: string[], index: number | null, dir: -1 | 1, draft: string): { index: number | null; text: string } | null {
  if (dir === -1) {
    if (sent.length === 0) return null;
    const i = index === null ? sent.length - 1 : Math.max(0, index - 1);
    return { index: i, text: sent[i]! };
  }
  if (index === null) return null;
  return index + 1 < sent.length ? { index: index + 1, text: sent[index + 1]! } : { index: null, text: draft };
}
