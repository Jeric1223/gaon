import { elapsedLabel } from "./activity";
import { parseBlocks, parseInline } from "./markdown";
import type { ChatMessage } from "./store";

const MAX = 120;
/** 이만큼 모이면 뒤 문단은 붙이지 않는다. */
const ENOUGH = 40;
const EDIT_TOOLS = new Set(["Edit", "MultiEdit", "Write", "NotebookEdit"]);

const plain = (md: string) => parseInline(md).map((n) => n.text).join("").replace(/\s+/g, " ").trim();

/** 답의 앞부분을 서식 없는 한 줄로 줄인다. 코드·표·제안 마커(<<…>>)는 빼고, 제목은 본문이 없을 때만 쓴다. */
export function gist(text: string): string {
  const blocks = parseBlocks(text.replace(/^<<.*$/gm, ""));
  const body = blocks.flatMap((b) => (b.t === "p" || b.t === "quote" ? [b.text] : b.t === "ul" || b.t === "ol" ? b.items : []));
  const parts = body.length ? body : blocks.flatMap((b) => (b.t === "heading" ? [b.text] : []));
  let out = "";
  for (const p of parts.map(plain).filter(Boolean)) {
    out = out ? `${out} ${p}` : p;
    if (out.length >= ENOUGH) break;
  }
  const chars = [...out];
  return chars.length > MAX ? `${chars.slice(0, MAX - 1).join("").trimEnd()}…` : out;
}

/** 방금 끝난 턴(마지막 사용자 글 뒤)의 요약: 마지막 답의 요지와, 고친 파일·명령 수·걸린 시간. 모델을 부르지 않는다. */
export function turnSummary(messages: ChatMessage[], now: number): { gist: string; work: string } {
  const start = messages.map((m) => m.role).lastIndexOf("user");
  const turn = messages.slice(start + 1);
  const answer = turn.filter((m) => m.role === "assistant" && m.text.trim()).at(-1);
  const done = turn.filter((m) => m.role === "tool" && m.status === "done");
  const files = new Set(
    done.flatMap((m) => {
      const i = m.input as { file_path?: unknown; notebook_path?: unknown } | null | undefined;
      const file = i?.file_path ?? i?.notebook_path;
      return EDIT_TOOLS.has(m.text) && typeof file === "string" ? [file] : [];
    }),
  ).size;
  const commands = done.filter((m) => m.text === "Bash").length;
  const at = messages[start]?.at;
  return {
    gist: answer ? gist(answer.text) : "",
    work: [files && `파일 ${files}개 수정`, commands && `명령 ${commands}개`, at && elapsedLabel(now - at)].filter(Boolean).join(" · "),
  };
}
