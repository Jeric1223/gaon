// Git 패널의 push. 사용자가 직접 누른 쓰기라 터미널에서 git을 칠 때처럼 훅·자격 도우미를 그대로 쓴다.
// 강제 push는 없다: 가지·원격 이름은 여기서 git에서 읽고, refspec은 늘 "refs/heads/x:refs/heads/x"다.
import { spawn } from "node:child_process";
import { root, run } from "./status";

const TIMEOUT = 120_000;
/** 오류로 보여 줄 git 출력의 끝부분 길이. */
const MAX_ERROR = 2000;

export interface Pushed {
  remote: string;
  branch: string;
  /** 이번에 upstream을 만들었다. */
  upstreamSet?: true;
  /** 이름이 다른 upstream이 있어 그대로 둔 경우 그 이름. */
  upstream?: string;
}

export function pushArgs(remote: string, branch: string, setUpstream: boolean): string[] {
  return [
    // followTags·submodule 설정이 다른 ref까지 올리지 않게 끈다.
    "-c", "push.followTags=false",
    "push", "--no-follow-tags", "--recurse-submodules=no",
    ...(setUpstream ? ["--set-upstream"] : []),
    // "--" 뒤는 옵션으로 읽히지 않는다. 앞이 "refs/"라 가지 이름이 +로 시작해도 강제 refspec이 되지 않는다.
    "--", remote, `refs/heads/${branch}:refs/heads/${branch}`,
  ];
}

export const isMainBranch = (branch: string) => /^(main|master)$/i.test(branch);

/** 주소의 사용자:비밀번호, 토큰 매개변수, 알려진 토큰 꼴을 가린다. secrets는 원격 주소에서 뽑은 글자 그대로의 값. */
export function redact(text: string, secrets: string[] = []): string {
  let out = text;
  for (const s of secrets) if (s.length >= 4) out = out.replaceAll(s, "***");
  return out
    .replace(/([a-z][a-z0-9+.-]*:\/\/)[^/\s'"]*@/gi, "$1***@")
    .replace(/([?&](?:access_token|token|auth|password|key)=)[^&\s'"]+/gi, "$1***")
    .replace(/\b(gh[pousr]_|github_pat_|glpat-)[A-Za-z0-9_-]+/g, "$1***");
}

/** 없는 설정·ref는 실패가 아니라 빈 값. */
const ask = (cwd: string, args: string[]) => run(cwd, args).then((o) => o.trim(), () => "");

export async function secretsOf(cwd: string, remote: string): Promise<string[]> {
  const urls = `${await ask(cwd, ["remote", "get-url", "--all", "--", remote])}\n${await ask(cwd, ["remote", "get-url", "--push", "--all", "--", remote])}`;
  return urls.split("\n").flatMap((u) => {
    const info = /:\/\/([^/]*)@/.exec(u)?.[1];
    if (!info) return [];
    const password = info.slice(info.indexOf(":") + 1);
    return [info, password];
  });
}

/** 모든 원격 주소의 비밀값. */
export async function allSecrets(cwd: string): Promise<string[]> {
  const remotes = (await ask(cwd, ["remote"])).split("\n").filter(Boolean);
  return (await Promise.all(remotes.map((r) => secretsOf(cwd, r)))).flat();
}

export const NO_REMOTE = "원격 저장소가 없습니다. 터미널에서 git remote add origin <주소>로 추가하세요";

/** 지금 가지와 보낼 원격. 고를 수 없으면 이유를 던진다. */
export async function target(cwd: string): Promise<{ branch: string; remote: string; upstream?: { remote: string; branch: string } }> {
  const head = await ask(cwd, ["symbolic-ref", "-q", "HEAD"]);
  if (!head.startsWith("refs/heads/")) throw new Error("분리된 HEAD에서는 push할 수 없습니다. 가지를 만든 뒤에 push하세요 (git switch -c <이름>)");
  const branch = head.slice("refs/heads/".length);
  if (!(await ask(cwd, ["rev-parse", "--verify", "-q", "HEAD^{commit}"]))) throw new Error("커밋이 없어 push할 것이 없습니다. 먼저 커밋하세요");

  const remotes = (await run(cwd, ["remote"])).split("\n").filter(Boolean);
  if (!remotes.length) throw new Error(NO_REMOTE);
  const config = (key: string) => ask(cwd, ["config", "--get", key]);
  const upstreamRemote = await config(`branch.${branch}.remote`);
  const merge = await config(`branch.${branch}.merge`);
  // "."은 로컬 가지를 따라가는 설정이라 원격이 아니다.
  const tracked = upstreamRemote && upstreamRemote !== "." ? upstreamRemote : "";
  if (tracked && !remotes.includes(tracked)) throw new Error(`upstream의 원격 "${tracked}"이 원격 목록에 없습니다. git remote -v로 확인하세요`);
  const remote = tracked || (remotes.includes("origin") ? "origin" : remotes.length === 1 ? remotes[0]! : "");
  if (!remote) throw new Error(`원격이 여럿(${remotes.join(", ")})이라 고를 수 없습니다. 터미널에서 git push -u <원격> ${branch}로 한 번 정해 주세요`);
  // 사용자가 올릴 곳을 따로 정해 뒀으면 다른 곳에 올리지 않는다.
  const pushRemote = (await config(`branch.${branch}.pushRemote`)) || (await config("remote.pushDefault"));
  if (pushRemote && pushRemote !== remote) throw new Error(`git 설정은 "${pushRemote}"에 올리게 돼 있어 가온이 고르지 않습니다. 터미널에서 git push 하세요`);
  return { branch, remote, ...(tracked && merge ? { upstream: { remote: tracked, branch: merge.replace(/^refs\/heads\//, "") } } : {}) };
}

/** git을 돌린다. 시간이 지나면 훅·ssh까지 프로세스 그룹째 끝낸다. */
async function push(cwd: string, args: string[], timeout: number): Promise<void> {
  // 암호를 물으며 멈추지 않게 한다. 빈 GIT_ASKPASS는 core.askPass·SSH_ASKPASS 창도 끈다.
  const env: NodeJS.ProcessEnv = { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "", SSH_ASKPASS_REQUIRE: "never", GCM_INTERACTIVE: "never", LC_ALL: "C" };
  // 사용자가 ssh 명령을 따로 정하지 않았을 때만 BatchMode를 건다.
  if (!env.GIT_SSH_COMMAND && !env.GIT_SSH && !(await ask(cwd, ["config", "--get", "core.sshCommand"]))) env.GIT_SSH_COMMAND = "ssh -o BatchMode=yes";
  await new Promise<void>((resolve, reject) => {
    const child = spawn("git", args, { cwd, env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    const take = (d: Buffer) => (out = (out + d.toString()).slice(-16_000));
    child.stdout.on("data", take);
    child.stderr.on("data", take);
    let late = false;
    const timer = setTimeout(() => {
      late = true;
      try {
        process.kill(-child.pid!, "SIGKILL");
      } catch {
        // 이미 끝났다.
      }
    }, timeout);
    child.on("error", (e) => (clearTimeout(timer), reject(e)));
    child.on("close", (code) => {
      clearTimeout(timer);
      if (late) reject(new Error("push가 시간 초과로 중단됐습니다. 네트워크와 인증을 확인하고 터미널에서 git push로 다시 해 보세요"));
      else if (code === 0) resolve();
      else reject(new Error(out.trim() || `git push 실패(종료 ${code})`));
    });
  });
}

/** git의 영어 오류를 할 일로. 모르는 것은 끝부분을 그대로 보인다. */
function pushError(message: string, remote: string, branch: string): string {
  if (/\[rejected\]|non-fast-forward|fetch first/.test(message)) return `${remote}/${branch}가 앞서 있어 거부됐습니다. 터미널에서 git pull --rebase ${remote} ${branch}로 받은 뒤 다시 push하세요`;
  if (/Authentication failed|could not read Username|could not read Password|terminal prompts disabled|Permission denied \(publickey|returned error: 40[13]/.test(message))
    return `인증에 실패했습니다. 터미널에서 git push를 한 번 해 로그인한 뒤 다시 눌러 주세요\n${message.slice(-MAX_ERROR)}`;
  return message.slice(-MAX_ERROR);
}

/**
 * 지금 가지를 같은 이름의 원격 가지로 올린다. want.branch는 화면이 본 가지, want.confirmed는 main·master 확인 창에 보인 이름.
 * 둘 다 비교에만 쓰고 git 인자로는 여기서 읽은 이름만 쓴다.
 */
export async function gitPush(dir: string, want: { branch: string; confirmed?: string }, opts: { timeout?: number } = {}): Promise<Pushed> {
  const cwd = await root(dir);
  const { branch, remote, upstream } = await target(cwd);
  if (want.branch !== branch) throw new Error(`그사이 가지가 ${branch}(으)로 바뀌었습니다. 확인하고 다시 눌러 주세요`);
  if (isMainBranch(branch) && want.confirmed !== branch) throw new Error(`${branch}에 push하려면 확인이 필요합니다`);
  const secrets = await secretsOf(cwd, remote);
  try {
    await push(cwd, pushArgs(remote, branch, !upstream), opts.timeout ?? TIMEOUT);
  } catch (e) {
    // 가린 뒤에 자른다. 먼저 자르면 잘린 비밀번호·토큰 조각이 남는다.
    throw new Error(pushError(redact((e as Error).message, secrets), remote, branch));
  }
  return {
    remote,
    branch,
    ...(!upstream ? { upstreamSet: true as const } : {}),
    ...(upstream && upstream.branch !== branch ? { upstream: `${upstream.remote}/${upstream.branch}` } : {}),
  };
}
