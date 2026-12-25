// 실패한 CI 체크의 로그 끝부분을 읽는다(읽기만). 체크 목록과 job id는 화면이 아니라 여기서 gh로 다시 구한다.
import { ghError, type GhRun } from "./gh";
import { lookupPr } from "./pr";
import { allSecrets, redact } from "./ship";
import { root } from "./status";

const MAX_LINES = 200;
const MAX_CHARS = 16 * 1024;
/** 로그를 읽는 실패 체크 수. 나머지는 이름만 알린다. */
const MAX_CHECKS = 3;
const JOB = /^https:\/\/[^/]+\/[^/]+\/[^/]+\/actions\/runs\/\d+\/job\/(\d+)(?:[?#].*)?$/;

export interface CiFailure {
  number: number;
  checks: { name: string; url?: string; log?: string; note?: string }[];
  /** 로그를 싣지 않은 나머지 실패 체크 이름. */
  more: string[];
}

/** 색·커서 제어 문자를 지우고 끝부분만 남긴다. */
export function tail(log: string, lines: number, chars: number): string {
  const clean = log
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")
    .replace(/\r\n?/g, "\n")
    .replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, "");
  return clean.trimEnd().split("\n").slice(-lines).join("\n").slice(-chars);
}

export async function ciFailure(dir: string, gh: GhRun): Promise<CiFailure> {
  const cwd = await root(dir);
  const { pr, help } = await lookupPr(cwd, gh);
  if (!pr) throw new Error(help ?? "PR을 읽지 못했습니다. gh 설치·로그인(gh auth login)과 이 가지의 PR을 확인하세요");
  const failed = pr.checks.filter((c) => c.state === "fail");
  if (!failed.length) throw new Error("실패한 체크가 없습니다. 새로고침해 주세요");
  const shown = failed.slice(0, MAX_CHECKS);
  const jobs = shown.filter((c) => JOB.test(c.url ?? "")).length || 1;
  const checks: CiFailure["checks"] = [];
  const secrets = await allSecrets(cwd);
  for (const c of shown) {
    const base = { name: c.name, ...(c.url && { url: c.url }) };
    const job = JOB.exec(c.url ?? "")?.[1];
    if (!job) {
      checks.push({ ...base, note: "GitHub Actions가 아니라 로그를 읽을 수 없습니다. 주소에서 확인하세요" });
      continue;
    }
    try {
      const log = tail(redact(await gh(["run", "view", "--job", job, "--log-failed"], cwd), secrets), Math.floor(MAX_LINES / jobs), Math.floor(MAX_CHARS / jobs));
      checks.push(log ? { ...base, log } : { ...base, note: "실패한 단계의 로그가 비어 있습니다" });
    } catch (e) {
      checks.push({ ...base, note: `로그를 읽지 못했습니다: ${ghError(e, secrets).slice(-300)}` });
    }
  }
  return { number: pr.number, checks, more: failed.slice(MAX_CHECKS).map((c) => c.name) };
}
