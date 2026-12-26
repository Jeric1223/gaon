// 남이 쓴 글을 <자료> 구역에 담기 전에 거친다. 화면(web/src/untrusted.ts)과 비서 도구(server/chief/tools.ts)가 같이 쓴다.
// 여닫는 표시 사이에 끼워도 같은 표시로 읽히는 것: 공백·줄바꿈, 빗금 꼴, 보이지 않는 글자.
const GAP = "[\\s/／∕⁄\\\\\\p{Cf}\\u034f\\u115f\\u1160\\u3164\\uffa0\\ufe00-\\ufe0f]*";
// 자모를 풀어 쓴(NFD) 글자도 같은 글자로 보인다.
const letter = (c: string) => `(?:${c}|${c.normalize("NFD")})`;
const MARK = new RegExp(`[<＜﹤](?=${GAP}${letter("자")}${GAP}${letter("료")})`, "gu");

/** 제어·방향 전환 문자를 지우고, 자료 구역을 여닫는 글자를 흉내 내지 못하게 바꾼다. */
export function defang(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, "")
    .replace(MARK, "‹");
}
