import { execFile } from "node:child_process";
import type { IssueCard } from "../../shared/protocol";
import { ghGuide } from "./gh";
import { NO_REMOTE } from "./ship";
import { run as git } from "./status";

export interface PrCheck {
  name: string;
  state: "pass" | "fail" | "pending" | "skip";
  url?: string;
}

export interface PullRequest {
  number: number;
  title: string;
  url: string;
  state: string;
  checks: PrCheck[];
}

// gh의 statusCheckRollup: GitHub Actions 등은 CheckRun, 옛 상태 API는 StatusContext.
type Rollup = { __typename?: string; name?: string; status?: string; conclusion?: string; detailsUrl?: string; context?: string; state?: string; targetUrl?: string };

const https = (u?: string) => (u?.startsWith("https://") ? { url: u } : {});

function toCheck(r: Rollup): PrCheck {
  if (r.__typename === "StatusContext") {
    const state = r.state === "SUCCESS" ? "pass" : r.state === "PENDING" || r.state === "EXPECTED" ? "pending" : "fail";
    return { name: r.context ?? "", state, ...https(r.targetUrl) };
  }
  const c = r.conclusion;
  const state = r.status !== "COMPLETED" ? "pending" : c === "SUCCESS" || c === "NEUTRAL" ? "pass" : c === "SKIPPED" ? "skip" : "fail";
  return { name: r.name ?? "", state, ...https(r.detailsUrl) };
}

type Gh = (args: string[], cwd: string) => Promise<string>;

const gh: Gh = (args, cwd) =>
  new Promise((resolve, reject) =>
    execFile("gh", args, { cwd, timeout: 8000, encoding: "utf8", env: { ...process.env, GH_PROMPT_DISABLED: "1" } }, (err, out) => (err ? reject(err) : resolve(out))),
  );

/** 현재 가지의 PR과 CI 체크(읽기만 한다). 못 읽은 까닭이 원격·gh 설치·로그인이면 help에 할 일을 담는다. */
export async function lookupPr(cwd: string, run: Gh = gh): Promise<{ pr: PullRequest | null; help?: string }> {
  try {
    const { number, title, url, state, statusCheckRollup } = JSON.parse(await run(["pr", "view", "--json", "number,title,url,state,statusCheckRollup"], cwd)) as Omit<PullRequest, "checks"> & { statusCheckRollup?: Rollup[] };
    return { pr: url.startsWith("https://") ? { number, title, url, state, checks: (statusCheckRollup ?? []).map(toCheck) } : null };
  } catch (e) {
    // git 저장소가 아니면(실패) 원격이 있는 것으로 보고 원격 안내를 하지 않는다.
    const remotes = await git(cwd, ["remote"]).catch(() => null);
    const help = remotes?.trim() === "" ? NO_REMOTE : ghGuide(e);
    return { pr: null, ...(help && { help }) };
  }
}

/** PR만. PR이 없거나 못 읽으면 null. */
export const gitPr = async (cwd: string, run: Gh = gh): Promise<PullRequest | null> => (await lookupPr(cwd, run)).pr;

export interface Issue {
  number: number;
  title: string;
  body: string;
  url: string;
}

const MAX_BODY = 2000;

/** 이슈 하나를 읽는다(읽기만 한다). 못 읽으면 null. */
export async function gitIssue(cwd: string, number: number, run: Gh = gh): Promise<Issue | null> {
  if (!Number.isInteger(number) || number <= 0) return null;
  try {
    const { title, body, url } = JSON.parse(await run(["issue", "view", String(number), "--json", "number,title,body,url"], cwd)) as Issue;
    return { number, title, body: (body ?? "").slice(0, MAX_BODY), url };
  } catch {
    return null;
  }
}

type RawIssue = { number: number; title: string; state: string; labels?: { name: string }[]; assignees?: { login: string }[]; url: string };

/** 이슈 칸반용 목록(열림·닫힘 최근 100개, 읽기만 한다). https 주소가 아닌 건 뺀다. 못 읽으면 null. */
export async function gitIssues(cwd: string, run: Gh = gh): Promise<IssueCard[] | null> {
  try {
    const raw = JSON.parse(await run(["issue", "list", "--state", "all", "--limit", "100", "--json", "number,title,state,labels,assignees,url"], cwd)) as RawIssue[];
    return raw
      .filter((i) => i.url.startsWith("https://"))
      .map((i) => ({
        number: i.number,
        title: i.title,
        state: i.state === "OPEN" ? "open" : "closed",
        labels: (i.labels ?? []).map((l) => l.name),
        assignees: (i.assignees ?? []).map((a) => a.login),
        url: i.url,
      }));
  } catch {
    return null;
  }
}
