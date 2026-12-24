// 서버 server/git/worktree.ts의 NAME(영소문자·숫자·하이픈, 40자)에 맞춘다.
const MAX = 40;

/** 고른 가지로 만들 worktree 이름. 같은 가지는 늘 같은 이름이라 다시 고르면 그 worktree를 다시 쓴다. */
export function worktreeNameFor(branch: string, remote: boolean): string {
  const base = remote ? branch.slice(branch.indexOf("/") + 1) : branch;
  const slug = base.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  if (slug === base && slug.length <= MAX) return slug;
  // 바꿔야 했으면(feature/a-b와 feature-a/b가 같아지는 등) 원래 이름의 짧은 해시를 붙여 겹치지 않게 한다.
  let h = 0;
  for (const ch of base) h = (h * 31 + ch.codePointAt(0)!) >>> 0;
  const hash = h.toString(36).padStart(6, "0").slice(-6);
  const head = slug.slice(0, MAX - 7).replace(/-+$/, "");
  return head ? `${head}-${hash}` : `b-${hash}`;
}
