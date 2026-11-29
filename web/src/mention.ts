// 입력칸의 @파일 멘션. 고른 파일은 "@경로" 글자로 들어가고, 에이전트가 그 경로를 보고 읽는다.

export interface Mention {
  /** @의 위치 */
  start: number;
  query: string;
}

/** 커서 바로 앞이 (맨 앞이나 공백 뒤의) @단어면 그 위치와 검색어. a@b 같은 이메일은 아니다. */
export function mentionQuery(text: string, caret: number): Mention | null {
  const m = /(^|\s)@([^\s@]*)$/.exec(text.slice(0, caret));
  return m ? { start: caret - m[2]!.length - 1, query: m[2]! } : null;
}

/** @검색어를 "@경로 "로 바꾼다. 뒤에 공백이 이미 있으면 더 넣지 않는다. 커서는 그 공백 뒤. */
export function insertMention(text: string, at: Mention, path: string): { text: string; caret: number } {
  const rest = text.slice(at.start + 1 + at.query.length);
  const head = `${text.slice(0, at.start)}@${path}`;
  return /^\s/.test(rest) ? { text: head + rest, caret: head.length + 1 } : { text: `${head} ${rest}`, caret: head.length + 1 };
}
