/** q의 글자가 s 안에 순서대로 다 있는가. */
function subsequence(s: string, q: string): boolean {
  let i = 0;
  for (const ch of s) if (ch === q[i]) i++;
  return i === q.length;
}

/**
 * ⌘P 빠른 열기 순위. 글자가 순서대로 다 있는 경로만, 점수 높은 순으로 limit개.
 * 점수: 파일 이름이 검색어로 시작 4 > 이름에 이어서 있음 3 > 경로에 이어서 있음 2 > 이름에 흩어져 있음 1 > 경로에 흩어져 있음 0.
 * 같은 점수면 짧은 이름, 다음 짧은 경로가 앞.
 */
export function rankFiles(paths: string[], query: string, limit: number): string[] {
  const q = query.trim().toLowerCase();
  if (!q) return paths.slice(0, limit);
  const hits: { path: string; score: number; name: number }[] = [];
  for (const path of paths) {
    const p = path.toLowerCase();
    if (!subsequence(p, q)) continue;
    const name = p.slice(p.lastIndexOf("/") + 1);
    const score = name.startsWith(q) ? 4 : name.includes(q) ? 3 : p.includes(q) ? 2 : subsequence(name, q) ? 1 : 0;
    hits.push({ path, score, name: name.length });
  }
  hits.sort((a, b) => b.score - a.score || a.name - b.name || a.path.length - b.path.length);
  return hits.slice(0, limit).map((h) => h.path);
}
