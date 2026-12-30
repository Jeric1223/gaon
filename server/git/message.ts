import { ClaudeProvider, Yagami } from "@justin06lee/yagami";

/** 올린 변경으로 커밋 메시지를 쓰게 하는 지시문. 최근 제목을 같이 줘서 저장소의 말투·형식을 따르게 한다. */
export function commitPrompt(s: { diff: string; recent: string[] }): string {
  return [
    "Write a git commit message for the staged changes below.",
    "Match the language and format of the recent commit subjects (e.g. conventional prefixes, Korean or English).",
    "Subject line under 72 characters. Add a short body only if the change needs explaining.",
    "Reply with the commit message only — no quotes, no code fences, no commentary.",
    "",
    "Recent commit subjects:",
    ...(s.recent.length > 0 ? s.recent.map((r) => `- ${r}`) : ["(none)"]),
    "",
    "Staged diff:",
    s.diff,
  ].join("\n");
}

/** 모델이 지시를 어기고 감싼 코드 울타리·따옴표를 걷어 낸다. */
export function cleanMessage(text: string): string {
  return text
    .trim()
    .replace(/^```[\w-]*\n([\s\S]*?)\n?```$/, "$1")
    .replace(/^"([\s\S]*)"$/, "$1")
    .trim();
}

/** 가지의 커밋과 diff로 PR 제목·본문 초안을 쓰게 하는 지시문. */
export function prPrompt(s: { commits: string; diff: string }): string {
  return [
    "Write a pull request title and description for the branch below.",
    "Match the language of the commit messages.",
    "First line: the title only, under 72 characters. Then a blank line, then a short Markdown description of what changed and why.",
    "Reply with the title and description only — no code fences around the reply, no commentary.",
    "",
    "Commits:",
    s.commits,
    "",
    "Diff:",
    s.diff,
  ].join("\n");
}

export function splitPr(text: string): { title: string; body: string } {
  const [title = "", ...rest] = cleanMessage(text).split("\n");
  return { title: title.replace(/^#+\s*/, "").trim(), body: rest.join("\n").trim() };
}

let client: Yagami | undefined;

/** 사용자가 로그인한 claude CLI로 한 번 묻는다(도구 없음). 따로 정하지 않으면 가볍게 haiku를 쓴다. */
export async function ask(prompt: string, maxTokens: number, model = "haiku"): Promise<string> {
  client ??= new Yagami({ providers: [new ClaudeProvider()], syncHostConfig: false });
  const r = await client.messages.create({ model, max_tokens: maxTokens, messages: [{ role: "user", content: prompt }] });
  return r.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
}

/** ask와 같지만 답을 조각으로 받고 중간에 멈출 수 있다(도구 없음). */
export async function askStream(prompt: string, o: { model: string; signal: AbortSignal; onText: (delta: string) => void }): Promise<string> {
  client ??= new Yagami({ providers: [new ClaudeProvider()], syncHostConfig: false });
  const r = await client.turn({ harness: "claude", model: o.model, text: prompt, signal: o.signal, onText: o.onText });
  return r.text;
}

export const writeSql = (prompt: string, o: { signal: AbortSignal; onText: (delta: string) => void }): Promise<string> => askStream(prompt, { model: "sonnet", ...o });

export const suggestCommitMessage = async (s: { diff: string; recent: string[] }): Promise<string> => cleanMessage(await ask(commitPrompt(s), 400));

export const suggestPr = async (s: { commits: string; diff: string }) => splitPr(await ask(prPrompt(s), 1200));
