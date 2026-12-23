// 출처: ruri(MIT, justin06lee) server/usage.ts의 Claude 부분과 server/accounts.ts의 keychainService를 고쳐 씀.
// Claude Code의 /usage와 같은 엔드포인트를 이미 로그인된 Claude Code 토큰으로 조회한다(추가 로그인 없음).
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import type { UsageLimits } from "../../shared/protocol";

type Window = { utilization?: number | null; resets_at?: string | null } | null;
export interface ClaudeUsageResponse {
  five_hour?: Window;
  seven_day?: Window;
  /** 새 형식: 창마다 한 항목. */
  limits?: Array<{
    kind?: string;
    percent?: number | null;
    resets_at?: string | null;
    scope?: { model?: { display_name?: string | null } | null } | null;
  }> | null;
}

const epoch = (iso: string | null | undefined) => {
  const ms = iso ? Date.parse(iso) : NaN;
  return Number.isNaN(ms) ? undefined : ms;
};

export function parseClaudeUsage(data: ClaudeUsageResponse): UsageLimits {
  const u: UsageLimits = {};
  const resets: NonNullable<UsageLimits["resets"]> = {};
  // 예전 형식 먼저: limits가 빠진 응답에서도 값이 보이게.
  if (typeof data.five_hour?.utilization === "number") u.fiveHour = data.five_hour.utilization;
  if (typeof data.seven_day?.utilization === "number") u.weekly = data.seven_day.utilization;
  resets.fiveHour = epoch(data.five_hour?.resets_at);
  resets.weekly = epoch(data.seven_day?.resets_at);
  for (const e of data.limits ?? []) {
    if (typeof e.percent !== "number") continue;
    const at = epoch(e.resets_at);
    if (e.kind === "session") [u.fiveHour, resets.fiveHour] = [e.percent, at];
    else if (e.kind === "weekly_all") [u.weekly, resets.weekly] = [e.percent, at];
    else if (e.kind === "weekly_scoped" && e.scope?.model?.display_name) {
      u.scoped = { label: e.scope.model.display_name, percent: e.percent };
      resets.scoped = at;
    }
  }
  const known = Object.fromEntries(Object.entries(resets).filter(([, v]) => v !== undefined));
  if (Object.keys(known).length) u.resets = known;
  return u;
}

/** Claude Code가 설정 폴더별로 쓰는 키체인 항목 이름. */
export function keychainService(configDir: string | undefined): string {
  if (!configDir) return "Claude Code-credentials";
  return `Claude Code-credentials-${createHash("sha256").update(configDir.normalize("NFC")).digest("hex").slice(0, 8)}`;
}

const parseToken = (raw: string) => {
  try {
    return (JSON.parse(raw) as { claudeAiOauth?: { accessToken?: string } }).claudeAiOauth?.accessToken ?? null;
  } catch {
    return null;
  }
};

/** macOS 키체인(CLI가 갱신하는 최신본) → 설정 폴더의 .credentials.json 순. */
async function accessToken(): Promise<string | null> {
  const configDir = process.env.CLAUDE_CONFIG_DIR;
  if (process.platform === "darwin") {
    const raw = await new Promise<string>((resolve) =>
      execFile("security", ["find-generic-password", "-s", keychainService(configDir), "-w"], (err, out) => resolve(err ? "" : out)),
    );
    const token = raw && parseToken(raw);
    if (token) return token;
  }
  const raw = await readFile(path.join(configDir || path.join(homedir(), ".claude"), ".credentials.json"), "utf8").catch(() => "");
  return raw ? parseToken(raw) : null;
}

// 이 엔드포인트는 자주 물으면 429를 몇 시간씩 돌려준다(ruri에서 겪은 일). 1분에 한 번만, 429 뒤에는 최소 5분 쉰다.
const EVERY_MS = 60_000;
const BACKOFF_MS = 5 * 60_000;
let askedAt = 0;
let quietUntil = 0;
/** 연결(창)이 여럿이어도 한 번 물은 값을 나눠 쓴다. */
let last: UsageLimits | null = null;
let askedFor: string | undefined;

/** 묻지 않는 동안(간격 제한·429)에는 마지막 값을, 조회할 수 없으면(로그인 전·API 키) null. */
export async function fetchClaudeUsage(): Promise<UsageLimits | null> {
  const now = Date.now();
  // 계정을 바꾸면 앞 계정의 값과 대기 시간을 버린다.
  if (askedFor !== process.env.CLAUDE_CONFIG_DIR) {
    askedFor = process.env.CLAUDE_CONFIG_DIR;
    last = null;
    askedAt = quietUntil = 0;
  }
  if (now < quietUntil || now - askedAt < EVERY_MS) return last;
  const token = await accessToken();
  if (!token) return null;
  askedAt = now;
  try {
    const res = await fetch("https://api.anthropic.com/api/oauth/usage", {
      headers: { authorization: `Bearer ${token}`, "anthropic-beta": "oauth-2025-04-20" },
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status === 429) {
      const after = Number(res.headers.get("retry-after"));
      quietUntil = Date.now() + Math.max(BACKOFF_MS, Number.isFinite(after) ? after * 1000 : 0);
    } else if (res.ok) {
      last = parseClaudeUsage((await res.json()) as ClaudeUsageResponse);
    }
  } catch {
    // 네트워크 오류는 마지막 값으로 버틴다.
  }
  return last;
}
