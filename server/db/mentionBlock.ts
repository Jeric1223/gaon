// `#`로 고른 테이블의 구조를 내 메시지에 붙일 때의 표시. 지난 대화를 읽을 때는 떼고 보인다.
const OPEN = "<<gaon:db>>";
const CLOSE = "<<gaon:db:end>>";
const BLOCK = `${OPEN}\\n[\\s\\S]*?\\n${CLOSE}`;

/** 자료 안에 표시를 흉내 낸 글이 있어도 덩어리가 일찍 끝나지 않게 바꾼다. */
export const wrapMentions = (body: string): string => `${OPEN}\n${body.replaceAll("<<gaon:", "<gaon:")}\n${CLOSE}`;

/** 덩어리는 내 글 앞에 붙는다. /명령은 맨 앞에 있어야 하므로 뒤에 붙인다. */
export const withMentions = (text: string, block: string): string => (!block ? text : text.startsWith("/") ? `${text}\n\n${block}` : `${block}\n\n${text}`);

export function stripMentions(text: string): string {
  return text.replace(new RegExp(`^\\s*${BLOCK}\\n\\n`), "").replace(new RegExp(`(^\\s*/[\\s\\S]*?)\\n\\n${BLOCK}\\s*$`), "$1");
}
