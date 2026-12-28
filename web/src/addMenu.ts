/** + 메뉴 검색: 적은 낱말이 모두 들어 있는가. */
export function matches(query: string, ...texts: string[]): boolean {
  const all = texts.join(" ").toLowerCase();
  return query.toLowerCase().split(/\s+/).every((word) => all.includes(word));
}

/** "새 Markdown"에 적은 이름. 확장자가 .md가 아니면 붙인다. 비었으면 "". */
export function markdownName(input: string): string {
  const name = input.trim();
  return !name || name.toLowerCase().endsWith(".md") ? name : `${name}.md`;
}
