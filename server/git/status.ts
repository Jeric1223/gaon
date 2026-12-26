// 참고: ruri(MIT, justin06lee) server/gitState.ts — 잠금 없이 git을 묻는 방식(GIT_OPTIONAL_LOCKS=0)과 status 머리줄 해석.
import { execFile } from "node:child_process";
import { lstat, readFile, readlink, realpath, stat } from "node:fs/promises";
import path from "node:path";
import type { FileDiff, GitStatus, ImageDiff } from "../../shared/protocol";
import { IMAGES, MAX_IMAGE } from "../files/view";
import { buildDiff, parseUnifiedDiff } from "./diff";

// 에이전트가 같은 저장소에서 git을 돌리고 있을 수 있다. index를 갱신하는 status가 잠금을 뺏지 않게 한다.
// GIT_ALLOW_PROTOCOL은 저장소의 protocol.*.allow 설정보다 우선한다. 목록에 없는 이름을 줘서 모든 전송을 막는다
// (부분 클론은 빠진 내용을 원격에서 가져오려 하고, 그때 저장소가 정한 원격 명령이 돈다).
const ENV = { ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0", GIT_ALLOW_PROTOCOL: "none", LC_ALL: "C" };
const MAX_FILES = 500;
// 새 파일을 diff로 보여 줄 때 읽는 한도.
const MAX_NEW_FILE = 1024 * 1024;

// 패널은 폴더를 열기만 해도 git을 자동으로 돌린다. 받아 온 저장소의 .git/config가 프로그램을 실행시키지 못하게 막는다
// (fsmonitor는 status 때마다, filter의 clean·process는 내용 비교 때 실행된다. textconv·외부 diff는 diff 인자로,
// 서브모듈 안쪽은 --ignore-submodules=dirty로 들여다보지 않아 막는다).
const SAFE = ["-c", "core.quotePath=false", "-c", "core.fsmonitor=false"];

export const exec = (cwd: string, args: string[], env: Record<string, string> = {}, timeout = 5000) =>
  new Promise<string>((resolve, reject) =>
    execFile("git", [...SAFE, ...args], { cwd, env: { ...ENV, ...env }, timeout, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }, (err, out) =>
      err ? reject(err) : resolve(out),
    ),
  );

/**
 * 설정된 filter 드라이버를 전부 빈 명령으로 덮는 환경 변수. 이름에 "="가 들어 있어도 키가 갈라지지 않게 -c 대신 GIT_CONFIG_KEY_n으로 넘긴다.
 * 설정을 읽기만 하는 git config는 아무것도 실행하지 않는다. 읽기에 실패하면 git을 돌리지 않는다.
 */
async function filtersOff(cwd: string): Promise<Record<string, string>> {
  const out = await exec(cwd, ["config", "--null", "--name-only", "--get-regexp", "^filter\\."]).catch((err: { code?: number }) => {
    // 1 = 필터가 하나도 없다.
    if (err.code === 1) return "";
    throw err;
  });
  const names = new Set(out.split("\0").flatMap((key) => /^filter\.(.+)\.[^.]+$/s.exec(key)?.[1] ?? []));
  const pairs = [...names].flatMap((n) => [["clean", ""], ["smudge", ""], ["process", ""], ["required", "false"]].map(([k, v]) => [`filter.${n}.${k}`, v!] as const));
  const env: Record<string, string> = { GIT_CONFIG_COUNT: String(pairs.length) };
  pairs.forEach(([k, v], i) => {
    env[`GIT_CONFIG_KEY_${i}`] = k;
    env[`GIT_CONFIG_VALUE_${i}`] = v;
  });
  return env;
}

export const run = async (cwd: string, args: string[]) => exec(cwd, args, await filtersOff(cwd));

/** run과 같은 조건(필터 끔)으로, 출력을 바이트 그대로 받는다. */
export const runRaw = async (cwd: string, args: string[]) => {
  const env = { ...ENV, ...(await filtersOff(cwd)) };
  return new Promise<Buffer>((resolve, reject) =>
    execFile("git", [...SAFE, ...args], { cwd, env, timeout: 5000, encoding: "buffer", maxBuffer: 16 * 1024 * 1024 }, (err, out) => (err ? reject(err) : resolve(out))),
  );
};

export const root = async (dir: string) => (await run(dir, ["rev-parse", "--show-toplevel"])).trim();

/** dir이 속한 저장소의 상태. git 저장소가 아니면 null. */
export async function gitStatus(dir: string): Promise<GitStatus | null> {
  let out: string;
  try {
    out = await run(dir, ["status", "--porcelain=v1", "--branch", "--untracked-files=all", "--ignore-submodules=dirty", "-z"]);
  } catch {
    return null;
  }
  const parts = out.split("\0");
  // "## main...origin/main [ahead 1, behind 2]", "## HEAD (no branch)", "## No commits yet on main"
  const top = parts[0]?.startsWith("## ") ? parts.shift()!.slice(3) : "";
  const [names = "", counts = ""] = top.split(" [");
  const [branch = "", upstream] = names.replace(/^No commits yet on /, "").split("...");
  const files: GitStatus["files"] = [];
  for (let i = 0; i < parts.length; i++) {
    const entry = parts[i]!;
    if (!entry) continue;
    const xy = entry.slice(0, 2);
    files.push({ path: entry.slice(3), xy });
    // 이름 바꾸기·복사는 다음 칸에 원래 이름이 온다.
    if (xy[0] === "R" || xy[0] === "C") i++;
  }
  const prefix = (await run(dir, ["rev-parse", "--show-prefix"])).trim();
  return {
    branch: branch.startsWith("HEAD") ? "" : branch,
    ...(upstream ? { upstream } : {}),
    ahead: Number(/ahead (\d+)/.exec(counts)?.[1] ?? 0),
    behind: Number(/behind (\d+)/.exec(counts)?.[1] ?? 0),
    files: files.slice(0, MAX_FILES),
    ...(files.length > MAX_FILES ? { truncated: true } : {}),
    ...(prefix ? { prefix } : {}),
  };
}

/** 한 화면 diff(모든 변경)에 담는 파일 수 한도. */
const MAX_ALL = 60;

/** 바뀐 파일 전부의 diff(상태 순서). 바이너리·너무 큰 새 파일은 뺀다. 저장소가 아니면 빈 목록. */
export async function gitDiffAll(dir: string, max = MAX_ALL): Promise<{ diffs: FileDiff[]; truncated?: true }> {
  const files = (await gitStatus(dir))?.files ?? [];
  const diffs: FileDiff[] = [];
  for (const f of files.slice(0, max)) {
    const d = await gitDiff(dir, f.path).catch(() => null);
    if (d) diffs.push(d);
  }
  return { diffs, ...(files.length > max && { truncated: true as const }) };
}

/**
 * 바뀐 이미지의 HEAD 쪽(before)과 지금 쪽(after). 새 파일은 before가, 지운 파일은 after가 없다. 이미지가 아니면 null.
 * HEAD 쪽은 cat-file blob으로 읽는다(필터·textconv를 거치지 않는다). 너무 큰 쪽은 뺀다.
 */
export async function gitImageDiff(dir: string, file: string): Promise<ImageDiff | null> {
  const mediaType = IMAGES[path.extname(file).toLowerCase()];
  if (!mediaType) return null;
  const top = await root(dir);
  const abs = path.resolve(top, file);
  if (path.isAbsolute(file) || !abs.startsWith(top + path.sep)) throw new Error("저장소 밖 경로입니다");
  const spec = `HEAD:${path.relative(top, abs).split(path.sep).join("/")}`;
  const headSize = Number(await run(top, ["cat-file", "-s", spec]).catch(() => "-1"));
  const before = headSize >= 0 && headSize <= MAX_IMAGE ? (await blob(top, spec)).toString("base64") : undefined;
  // 링크가 저장소 밖을 가리키면 읽지 않는다(받아 온 저장소의 그림 이름 링크로 밖의 파일이 화면에 실려 나가지 않게).
  const real = await realpath(abs).catch(() => null);
  const inside = !!real && real.startsWith((await realpath(top)) + path.sep);
  const s = inside ? await stat(real).catch(() => null) : null;
  const after = s?.isFile() && s.size <= MAX_IMAGE ? (await readFile(real!)).toString("base64") : undefined;
  return { mediaType, ...(before !== undefined && { before }), ...(after !== undefined && { after }) };
}

const blob = (cwd: string, spec: string) =>
  new Promise<Buffer>((resolve, reject) =>
    execFile("git", [...SAFE, "cat-file", "blob", spec], { cwd, env: ENV, timeout: 5000, encoding: "buffer", maxBuffer: MAX_IMAGE + 1024 }, (err, out) =>
      err ? reject(err) : resolve(out),
    ),
  );

/** 파일 하나의 HEAD 대비 변경(스테이징 여부 무관). file은 저장소 루트 기준 경로. 바뀐 게 없거나 바이너리면 null. */
export async function gitDiff(dir: string, file: string): Promise<FileDiff | null> {
  const top = await root(dir);
  const abs = path.resolve(top, file);
  if (path.isAbsolute(file) || !abs.startsWith(top + path.sep)) throw new Error("저장소 밖 경로입니다");
  const tracked = await run(top, ["--literal-pathspecs", "ls-files", "--error-unmatch", "--", file]).then(
    () => true,
    () => false,
  );
  const hasHead = await run(top, ["rev-parse", "--verify", "HEAD"]).then(
    () => true,
    () => false,
  );
  if (tracked && hasHead) return parseUnifiedDiff(file, await run(top, ["--literal-pathspecs", "diff", "HEAD", "--no-color", "--no-ext-diff", "--no-textconv", "--ignore-submodules=dirty", "-U3", "--", file]));
  // 아직 추적하지 않는 파일(또는 첫 커밋 전): 전체가 추가.
  // 링크는 git처럼 가리키는 경로 글만 보인다(저장소 밖 파일의 내용을 읽지 않는다. 모든 변경 탭은 이걸 자동으로 돌린다).
  // 링크된 폴더를 거친 경로(ln/secret.txt)도 밖이므로 거절한다.
  const realTop = await realpath(top);
  const parent = await realpath(path.dirname(abs));
  if (parent !== realTop && !parent.startsWith(realTop + path.sep)) throw new Error("저장소 밖 경로입니다");
  if ((await lstat(abs)).isSymbolicLink()) return buildDiff(file, null, await readlink(abs));
  if ((await stat(abs)).size > MAX_NEW_FILE) throw new Error("파일이 너무 커서 보여 줄 수 없습니다");
  const text = await readFile(abs, "utf8");
  return text.includes("\0") ? null : buildDiff(file, null, text);
}
