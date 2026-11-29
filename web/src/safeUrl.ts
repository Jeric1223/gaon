/** 팩 매니페스트의 링크는 신뢰하지 않는다: https만 통과시키고 그 외(javascript: 등)는 null. */
export function safeHttpsUrl(raw: string | undefined): URL | null {
  try {
    const u = new URL(raw ?? "");
    return u.protocol === "https:" ? u : null;
  } catch {
    return null;
  }
}
