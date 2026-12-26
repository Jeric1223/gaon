// Git 패널의 PR 만들기. 초안을 만드는 것은 읽기뿐이고, gh pr create는 사용자가 누를 때만 돈다.
// 가지와 기준 가지는 여기서 git·gh로 정한다. 화면이 보낸 값은 비교에만 쓴다.
import { ghError, type GhRun } from "./gh";
import { secretsOf, target } from "./ship";
import { root, run } from "./status";

const MAX_DIFF = 24 * 1024;
const MAX_TITLE = 256;
/** GitHub의 본문 한도. */
const MAX_BODY = 65_536;
const MAX_COMMITS = 30;

export interface PrDraft {
  branch: string;
  base: string;
  title: string;
  body: string;
  /** AI가 썼다. 아니면 커밋 제목과 파일 목록이다. */
  ai: boolean;
}

export type PrWriter = (s: { commits: string; diff: string }) => Promise<{ title: string; body: string }>;

const count = async (cwd: string, range: string) => Number((await run(cwd, ["rev-list", "--count", range, "--"])).trim());
const exists = (cwd: string, ref: string) => run(cwd, ["rev-parse", "--verify", "-q", ref]).then(() => true, () => false);

/** PR을 만들 수 있는 상태인지 보고 가지·기준을 정한다. 안 되면 할 일을 던진다. */
async function context(dir: string, gh: GhRun) {
  const cwd = await root(dir);
  const { branch, remote } = await target(cwd);
  const secrets = await secretsOf(cwd, remote);
  let base: string;
  try {
    base = (JSON.parse(await gh(["repo", "view", "--json", "defaultBranchRef"], cwd)) as { defaultBranchRef: { name: string } }).defaultBranchRef.name;
  } catch (e) {
    // gh가 없거나 로그인 전이면 만들 수도 없으므로 여기서 알린다.
    throw new Error(ghError(e, secrets));
  }
  if (branch === base) throw new Error(`${base}에서는 PR을 만들 수 없습니다. 작업 가지를 만든 뒤 push하세요 (git switch -c <이름>)`);
  const pushed = `refs/remotes/${remote}/${branch}`;
  // 원격에만 있는 커밋이 있으면 초안에 빠진 채 PR에 담긴다.
  if ((await exists(cwd, pushed)) && (await count(cwd, `HEAD..${pushed}`)) > 0) throw new Error(`${remote}/${branch}가 앞서 있습니다. 터미널에서 git pull --rebase ${remote} ${branch}로 받고 Push한 뒤 PR을 만드세요`);
  if (!(await exists(cwd, pushed)) || (await count(cwd, `${pushed}..HEAD`)) > 0) throw new Error("원격에 올리지 않은 커밋이 있습니다. 먼저 Push를 누른 뒤 PR을 만드세요");
  const from = `refs/remotes/${remote}/${base}`;
  if (!(await exists(cwd, from))) throw new Error(`기준 가지 ${remote}/${base}가 로컬에 없습니다. git fetch ${remote} 후 다시 누르세요`);
  if ((await count(cwd, `${from}..HEAD`)) === 0) throw new Error(`${base}보다 앞선 커밋이 없어 PR을 만들 수 없습니다`);
  return { cwd, branch, base, from, secrets };
}

export async function prDraft(dir: string, gh: GhRun, write?: PrWriter): Promise<PrDraft> {
  const { cwd, branch, base, from } = await context(dir, gh);
  const range = `${from}..HEAD`;
  const commits = await run(cwd, ["log", `--max-count=${MAX_COMMITS}`, "--reverse", "--format=- %s%n%w(0,2,2)%b", range, "--"]);
  const diff = await run(cwd, ["diff", "--no-color", "--no-ext-diff", "--no-textconv", "--stat", "--patch", "-U2", `${from}...HEAD`, "--"]);
  const written = write ? await write({ commits, diff: diff.length > MAX_DIFF ? `${diff.slice(0, MAX_DIFF)}\n…(잘림)` : diff }).catch(() => null) : null;
  if (written?.title.trim()) return { branch, base, title: written.title.trim().slice(0, MAX_TITLE), body: written.body.trim().slice(0, MAX_BODY), ai: true };

  const subjects = (await run(cwd, ["log", `--max-count=${MAX_COMMITS}`, "--reverse", "--format=%s", range, "--"])).split("\n").filter(Boolean);
  const files = (await run(cwd, ["diff", "--name-status", "--no-ext-diff", "--no-textconv", `${from}...HEAD`, "--"])).split("\n").filter(Boolean);
  const listed = files.length ? ["", "바뀐 파일:", ...files.slice(0, 50).map((f) => `- ${f.replace(/\t/g, " ")}`)] : [];
  const body = [...subjects.map((s) => `- ${s}`), ...listed].join("\n");
  return { branch, base, title: (subjects.at(-1) ?? branch).slice(0, MAX_TITLE), body: body.slice(0, MAX_BODY), ai: false };
}

/** 사용자가 고친 제목·본문으로 PR을 만들고 주소를 돌려준다. */
export async function prCreate(dir: string, want: { branch: string; base: string; title: string; body: string; draft: boolean }, gh: GhRun): Promise<string> {
  const title = want.title.trim();
  if (!title) throw new Error("제목이 비었습니다");
  if (title.length > MAX_TITLE || /[\r\n\0]/.test(title)) throw new Error(`제목은 한 줄, ${MAX_TITLE}자까지입니다`);
  if (want.body.length > MAX_BODY || want.body.includes("\0")) throw new Error(`본문은 ${MAX_BODY}자까지입니다`);
  const { cwd, branch, base, secrets } = await context(dir, gh);
  if (want.branch !== branch || want.base !== base) throw new Error(`그사이 가지가 바뀌었습니다(지금 ${branch} → ${base}). 창을 닫고 다시 여세요`);
  try {
    // 값은 "="로 붙여 "-"로 시작해도 옵션이 되지 않게 하고, 본문은 표준 입력으로 넘긴다. --head가 있으면 gh가 스스로 push하지 않는다.
    const out = await gh(["pr", "create", `--title=${title}`, "--body-file", "-", `--head=${branch}`, `--base=${base}`, ...(want.draft ? ["--draft"] : [])], cwd, want.body);
    const url = out.split("\n").map((l) => l.trim()).filter((l) => l.startsWith("https://")).at(-1);
    if (!url) throw new Error("gh가 PR 주소를 돌려주지 않았습니다. GitHub에서 확인하세요");
    return url;
  } catch (e) {
    throw new Error(ghError(e, secrets));
  }
}
