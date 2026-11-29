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

let client: Yagami | undefined;

/** 사용자가 로그인한 claude CLI로 한 번 묻는다(도구 없음). 가볍게 haiku를 쓴다. */
export async function suggestCommitMessage(s: { diff: string; recent: string[] }): Promise<string> {
  const prompt = commitPrompt(s);
  client ??= new Yagami({ providers: [new ClaudeProvider()], syncHostConfig: false });
  const r = await client.messages.create({ model: "haiku", max_tokens: 400, messages: [{ role: "user", content: prompt }] });
  return cleanMessage(r.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join(""));
}
