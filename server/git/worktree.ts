import { readFile, realpath, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { exec } from "./status";

// 웹소켓으로 받은 이름을 경로와 가지 이름에 그대로 쓰므로 영소문자·숫자·하이픈만 받는다.
const NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;
export const isWorktreeName = (name: string) => NAME.test(name);
// 큰 저장소는 체크아웃이 몇 초 넘게 걸린다.
const ADD_TIMEOUT = 120_000;

const exists = (p: string) => stat(p).then(() => true, () => false);

const hasRef = (top: string, ref: string) => exec(top, ["rev-parse", "--verify", "--quiet", ref]).then(() => true, () => false);
/**
 * 채팅 하나가 쓸 worktree를 <root>/<저장소 이름>/<name>에 만들고(가지 gaon/<name>), 그 안에서 워크스페이스에 해당하는 폴더를 돌려준다.
 * branch를 주면 새 가지 대신 그 가지(로컬, 또는 원격만 있으면 추적 로컬 가지를 만들어)를 꺼낸다.
 * 이미 있으면 그대로 쓴다. 채팅을 닫아도 지우지 않는다(지우는 것은 removeWorktree).
 * fresh는 새 가지를 만들 때만 쓴다: base는 갈라 낼 기준 가지(없으면 지금 폴더의 HEAD), label은 화면에 보일 이름.
 */
export async function ensureWorktree(dir: string, root: string, name: string, branch?: string, fresh?: { base?: string; label?: string }): Promise<{ cwd: string; branch: string; trusted: boolean }> {
  // 같은 worktree를 동시에 열면 둘 다 만들려다 하나가 실패하므로 차례로 한다.
  const key = `${root}\0${name}`;
  const next = (creating.get(key) ?? Promise.resolve()).catch(() => {}).then(() => createWorktree(dir, root, name, branch, fresh));
  creating.set(key, next);
  try {
    return await next;
  } finally {
    if (creating.get(key) === next) creating.delete(key);
  }
}

const creating = new Map<string, Promise<unknown>>();

async function createWorktree(dir: string, root: string, name: string, branch?: string, fresh?: { base?: string; label?: string }): Promise<{ cwd: string; branch: string; trusted: boolean }> {
  if (!NAME.test(name)) throw new Error(`worktree 이름으로 쓸 수 없습니다: ${name}`);
  const top = (await exec(dir, ["rev-parse", "--show-toplevel"]).catch(() => "")).trim();
  if (!top) throw new Error(`git 저장소가 아니라 worktree를 만들 수 없습니다: ${dir}`);
  const own = `gaon/${name}`;
  const wt = path.join(root, path.basename(top), name);
  // git은 실경로를 돌려주므로 워크스페이스 경로도 실경로로 맞춰야 하위 폴더를 바르게 계산한다(macOS /var → /private/var).
  const cwd = path.join(wt, path.relative(top, await realpath(dir)));
  const current = async () => (await exec(wt, ["branch", "--show-current"]).catch(() => "")).trim();
  if (branch !== undefined) {
    // 웹소켓으로 받은 가지 이름이 git 옵션으로 읽히지 않게 막고, 있는 가지만 받는다.
    if (branch.startsWith("-")) throw new Error(`가지 이름으로 쓸 수 없습니다: ${branch}`);
    const isLocal = await hasRef(top, `refs/heads/${branch}`);
    if (!isLocal && !(await hasRef(top, `refs/remotes/${branch}`))) throw new Error(`가지를 찾을 수 없습니다: ${branch}`);
    const want = isLocal ? branch : branch.slice(branch.indexOf("/") + 1);
    // 이름이 겹쳐 다른 가지의 worktree를 여는 일이 없게 한다.
    if (await exists(wt)) {
      const cur = await current();
      if (cur !== want) throw new Error(`이 worktree(${name})는 다른 가지(${cur || "분리된 HEAD"})를 쓰고 있습니다`);
      return { cwd, branch: want, trusted: false };
    }
    await exec(top, ["worktree", "prune"]);
    // 고른 가지의 내용은 믿을 수 없다. core.hooksPath가 저장소 안(.husky 등)을 가리키면 그 가지의 post-checkout이 돌므로 훅을 끈다.
    await exec(top, ["-c", "core.hooksPath=/dev/null", "worktree", "add", ...(isLocal ? [wt, branch] : ["--track", "-b", want, wt, branch])], {}, ADD_TIMEOUT);
    await markOrigin(wt, "branch");
    return { cwd, branch: want, trusted: false };
  }
  // 고른 가지로 만든 worktree도 있으니 가지 이름은 짐작하지 않고 그 안에서 읽는다.
  if (await exists(wt)) return { cwd, branch: (await current()) || own, trusted: await trustedWorktree(wt, own) };
  // 폴더를 손으로 지웠으면 git에 남은 기록부터 정리해야 같은 경로에 다시 만들 수 있다.
  await exec(top, ["worktree", "prune"]);
  // 이미 있던 gaon/<이름> 가지는 원격에서 받아 온 것일 수 있어 지금 폴더(HEAD)에서 새로 만든 가지만 믿는다.
  if (await hasRef(top, `refs/heads/${own}`)) {
    await exec(top, ["-c", "core.hooksPath=/dev/null", "worktree", "add", wt, own], {}, ADD_TIMEOUT);
    await markOrigin(wt, "branch");
    return { cwd, branch: own, trusted: false };
  }
  const base = fresh?.base;
  if (base === undefined) {
    await exec(top, ["worktree", "add", "-b", own, wt, "HEAD"], {}, ADD_TIMEOUT);
    await markOrigin(wt, "head");
  } else {
    // 전체 ref 이름으로 넘겨 옵션이나 커밋 식(main~1 등)으로 읽히지 않게, 있는 가지만 받는다.
    // rev-parse는 main~1 같은 식도 통과시키므로 show-ref로 확인한다.
    const isRef = (r: string) => exec(top, ["show-ref", "--verify", "--quiet", r]).then(() => true, () => false);
    const ref = (await isRef(`refs/heads/${base}`)) ? `refs/heads/${base}` : (await isRef(`refs/remotes/${base}`)) ? `refs/remotes/${base}` : undefined;
    if (!ref) throw new Error(`기준 가지를 찾을 수 없습니다: ${base}`);
    // 고른 가지의 내용이므로 믿지 않는다. --no-track: 원격 기준이어도 새 가지가 그 원격 가지를 따라가지 않는다.
    await exec(top, ["-c", "core.hooksPath=/dev/null", "worktree", "add", "--no-track", "-b", own, wt, ref], {}, ADD_TIMEOUT);
    await markOrigin(wt, "branch");
  }
  if (fresh?.label) await writeLabel(wt, fresh.label);
  return { cwd, branch: own, trusted: base === undefined };
}

/**
 * worktree를 어떻게 만들었는지(지금 폴더에서 새 가지 = head, 고른 가지 = branch)를 그 worktree의 git 관리 폴더(.git/worktrees/<이름>)에 남긴다.
 * 작업 폴더 안이 아니라 가지 내용으로 바꿀 수 없고, 나중에 가지를 바꾸거나 HEAD를 떼도 그대로다.
 */
const ORIGIN = "gaon-origin";
const adminDir = async (wt: string) => (await exec(wt, ["rev-parse", "--absolute-git-dir"])).trim();

async function markOrigin(wt: string, origin: "head" | "branch"): Promise<void> {
  await writeFile(path.join(await adminDir(wt), ORIGIN), origin);
}

/** 화면에 보일 이름. 가지·폴더 이름은 바꾸지 않는다. 표시와 같은 git 관리 폴더에 두어 worktree를 지우면 함께 사라진다. */
const LABEL = "gaon-label";
export const LABEL_MAX = 60;

async function writeLabel(wt: string, label: string): Promise<void> {
  await writeFile(path.join(await adminDir(wt), LABEL), label.replace(/\s+/g, " ").trim().slice(0, LABEL_MAX));
}

const readLabel = async (wt: string) => (await readFile(path.join(await adminDir(wt), LABEL), "utf8").catch(() => "")).trim();

/** 가온 worktree의 이름을 바꾼다. 빈 이름이면 다시 가지 이름으로 보인다. */
export async function renameWorktree(dir: string, root: string, name: string, label: string): Promise<void> {
  const wt = (await listWorktrees(dir, root)).find((w) => w.name === name);
  if (!wt) throw new Error(`worktree를 찾을 수 없습니다: ${name}`);
  await writeLabel(wt.path, label);
}

/**
 * 프로젝트 설정(.claude 훅 등)을 읽어도 되는 worktree인가. 가온이 지금 폴더에서 새로 만들었고(표시 head) 지금도 그 가온 가지일 때만.
 * 표시가 없거나(옛 worktree 포함) 읽지 못하거나 HEAD를 뗐거나 다른 가지면 믿지 않는다.
 */
async function trustedWorktree(wt: string, own: string): Promise<boolean> {
  try {
    const origin = (await readFile(path.join(await adminDir(wt), ORIGIN), "utf8")).trim();
    return origin === "head" && (await exec(wt, ["branch", "--show-current"])).trim() === own;
  } catch {
    return false;
  }
}

export interface Branch {
  /** 로컬은 가지 이름, 원격은 "origin/이름". */
  name: string;
  remote: boolean;
  /** 이미 어느 worktree(본 폴더 포함)에 체크아웃돼 있어 새 worktree로 꺼낼 수 없다. */
  checkedOut: boolean;
}

const MAX_BRANCHES = 200;

/** worktree로 꺼낼 수 있는 가지 목록. 최근 커밋 순. 원격 가지는 같은 이름의 로컬 가지가 없을 때만. */
export async function listBranches(dir: string): Promise<Branch[]> {
  const top = (await exec(dir, ["rev-parse", "--show-toplevel"]).catch(() => "")).trim();
  if (!top) return [];
  const out = await exec(top, ["for-each-ref", "--sort=-committerdate", "--format=%(refname)%00%(worktreepath)", "refs/heads", "refs/remotes"]);
  const rows = out.split("\n").filter(Boolean).map((l) => l.split("\0") as [string, string?]);
  const locals = new Set(rows.flatMap(([ref]) => (ref.startsWith("refs/heads/") ? [ref.slice(11)] : [])));
  const list: Branch[] = [];
  for (const [ref, wt] of rows) {
    if (ref.startsWith("refs/heads/")) list.push({ name: ref.slice(11), remote: false, checkedOut: !!wt });
    else if (!ref.endsWith("/HEAD")) {
      const name = ref.slice(13);
      if (!locals.has(name.slice(name.indexOf("/") + 1))) list.push({ name, remote: true, checkedOut: false });
    }
  }
  return list.slice(0, MAX_BRANCHES);
}

export interface Worktree {
  name: string;
  branch: string;
  path: string;
  /** 커밋하지 않은 변경(새 파일 포함)이 있다. */
  dirty: boolean;
  /** git worktree lock으로 잠겨 있다. git이 지우지 않는다. */
  locked?: true;
  label?: string;
  /** 직접 고른 가지에서 만들었거나 다른 가지를 꺼낸 worktree. */
  untrusted?: true;
}

/** 이 저장소의 worktree 중 가온이 <root>/<저장소 이름>/ 아래에 만든 것. */
export async function listWorktrees(dir: string, root: string): Promise<Worktree[]> {
  const top = (await exec(dir, ["rev-parse", "--show-toplevel"]).catch(() => "")).trim();
  if (!top) return [];
  const base = path.join(await realpath(root).catch(() => root), path.basename(top));
  const blocks = (await exec(top, ["worktree", "list", "--porcelain"])).split("\n\n");
  const found: Worktree[] = [];
  for (const block of blocks) {
    const wt = /^worktree (.+)$/m.exec(block)?.[1];
    if (!wt || path.dirname(wt) !== base || !NAME.test(path.basename(wt)) || !(await exists(wt))) continue;
    const branch = /^branch refs\/heads\/(.+)$/m.exec(block)?.[1] ?? "";
    // 상태를 읽지 못하면 지우지 않는 쪽으로 본다.
    const dirty = await exec(wt, ["status", "--porcelain"]).then((out) => out.trim() !== "", () => true);
    const name = path.basename(wt);
    const label = await readLabel(wt).catch(() => "");
    const trusted = await trustedWorktree(wt, `gaon/${name}`);
    const locked = /^locked( |$)/m.test(block);
    found.push({ name, branch, path: wt, dirty, ...(locked && { locked: true as const }), ...(label && { label }), ...(!trusted && { untrusted: true as const }) });
  }
  return found.sort((a, b) => a.name.localeCompare(b.name));
}

/** worktree 폴더를 지운다. 가지는 남긴다. 커밋하지 않은 변경이 있으면 지우지 않는다(--force를 쓰지 않는다). */
export async function removeWorktree(dir: string, root: string, name: string): Promise<void> {
  const wt = (await listWorktrees(dir, root)).find((w) => w.name === name);
  if (!wt) throw new Error(`worktree를 찾을 수 없습니다: ${name}`);
  if (wt.dirty) throw new Error(`커밋하지 않은 변경이 있어 지우지 않았습니다: ${wt.branch}`);
  await exec(dir, ["worktree", "remove", wt.path], {}, ADD_TIMEOUT);
}

/** 이미 있는 가온 worktree에서 워크스페이스(dir)에 해당하는 작업 폴더. 만들지 않는다. 없으면 throw. */
export async function worktreeCwd(dir: string, root: string, name: string): Promise<string> {
  const wt = (await listWorktrees(dir, root)).find((x) => x.name === name);
  if (!wt) throw new Error(`worktree를 찾을 수 없습니다: ${name}`);
  const top = (await exec(dir, ["rev-parse", "--show-toplevel"])).trim();
  return path.join(wt.path, path.relative(top, await realpath(dir)));
}
