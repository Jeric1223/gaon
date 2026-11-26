/** Git 패널 diff의 한 줄에 단 코멘트. line은 side 쪽 파일의 줄 번호(old = 지운 줄이라 HEAD 기준). */
export interface DiffComment {
  id: string;
  path: string;
  line: number;
  side: "old" | "new";
  /** 코멘트를 단 줄의 내용. 에이전트가 줄 번호가 밀려도 찾을 수 있게 같이 보낸다. */
  code: string;
  text: string;
}

/** 코멘트를 파일·줄 순서로 묶어 채팅에 넣을 글로 만든다. */
export function composeReview(comments: DiffComment[]): string {
  if (comments.length === 0) return "";
  const sorted = [...comments].sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line);
  const parts = sorted.map((c) => [`\`${c.path}:${c.line}\`${c.side === "old" ? " (지운 줄)" : ""}`, `> ${c.code}`, c.text].join("\n"));
  return ["변경 사항에 남긴 코멘트입니다. 반영해 주세요.", ...parts].join("\n\n");
}
