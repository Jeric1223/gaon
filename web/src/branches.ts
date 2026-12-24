// 서버 server/git/worktree.ts의 NAME(영소문자·숫자·하이픈, 40자)에 맞춘다.
const MAX = 40;

/** 고른 가지로 만들 worktree 이름. 같은 가지는 늘 같은 이름이라 다시 고르면 그 worktree를 다시 쓴다. */
export function worktreeNameFor(branch: string, remote: boolean): string {
  const base = remote ? branch.slice(branch.indexOf("/") + 1) : branch;
  const slug = base.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, MAX).replace(/-+$/, "");
  if (slug) return slug;
  // 영문·숫자가 하나도 없는 이름(한글 등)은 이름에서 만든 짧은 해시로.
  let h = 0;
  for (const ch of base) h = (h * 31 + ch.codePointAt(0)!) >>> 0;
  return `b-${h.toString(36).padStart(6, "0").slice(-6)}`;
}
