/** 첫 화면에 쓴 문장에서 임시 팩 이름을 만든다. 첫 줄 앞 20자. 길면 에이전트가 짧게 바꾼다. */
export function packNameFrom(text: string): string {
  const firstLine = text.trim().split("\n")[0].trim();
  return Array.from(firstLine).slice(0, 20).join("");
}
