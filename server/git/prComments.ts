// PR의 리뷰 코멘트를 읽기만 한다. 남이 쓴 글이라 토큰 꼴을 가리고 길이·개수를 자른다. 감싸기는 화면(web/src/untrusted.ts)이 한다.
import type { PrComment } from "../../shared/protocol";
import { ghError, type GhRun } from "./gh";
import { allSecrets, redact } from "./ship";
import { root } from "./status";

/** 종류마다 읽는 수(GitHub 한 쪽). */
const PAGE = 100;
const MAX_BODY = 2000;

type Raw = { body?: string; author?: { login?: string }; user?: { login?: string }; path?: string; line?: number | null; original_line?: number | null; state?: string };

export async function prComments(dir: string, gh: GhRun): Promise<{ number: number; comments: PrComment[]; more?: true }> {
  const cwd = await root(dir);
  let number: number;
  let lineRaw: Raw[];
  let view: { reviews?: Raw[]; comments?: Raw[] };
  try {
    const got = JSON.parse(await gh(["pr", "view", "--json", "number,reviews,comments"], cwd)) as { number: number } & typeof view;
    if (!Number.isInteger(got.number)) throw new Error("PR 번호가 없습니다");
    [number, view] = [got.number, got];
    // {owner}·{repo}는 gh가 폴더의 저장소로 채운다. 최근 것부터 한 쪽만 읽는다.
    lineRaw = JSON.parse(await gh(["api", `repos/{owner}/{repo}/pulls/${number}/comments?per_page=${PAGE}&sort=created&direction=desc`], cwd)) as Raw[];
    if (!Array.isArray(lineRaw)) throw new Error("응답 형식이 다릅니다");
  } catch (e) {
    throw new Error(`리뷰 코멘트를 읽지 못했습니다: ${ghError(e, await allSecrets(cwd))}`);
  }
  let clippedAny = false;
  const make = (kind: PrComment["kind"], c: Raw): PrComment[] => {
    const text = redact((c.body ?? "").trim());
    if (!text) return [];
    const clipped = text.length > MAX_BODY;
    clippedAny ||= clipped;
    const line = c.line ?? c.original_line;
    return [
      {
        id: 0,
        kind,
        author: redact(c.author?.login ?? c.user?.login ?? "알 수 없음").slice(0, 100),
        ...(c.path && { path: redact(c.path).slice(0, 300) }),
        ...(typeof line === "number" && { line }),
        body: clipped ? `${text.slice(0, MAX_BODY)}…` : text,
        ...(clipped && { clipped: true as const }),
      },
    ];
  };
  const reviews = view.reviews ?? [];
  const talk = view.comments ?? [];
  const all = [...lineRaw.flatMap((c) => make("line", c)), ...reviews.slice(-PAGE).flatMap((c) => make("review", c)), ...talk.slice(-PAGE).flatMap((c) => make("comment", c))];
  const more = lineRaw.length >= PAGE || reviews.length >= PAGE || talk.length >= PAGE;
  return { number, comments: all.map((c, id) => ({ ...c, id })), ...(more && { more: true as const }) };
}
