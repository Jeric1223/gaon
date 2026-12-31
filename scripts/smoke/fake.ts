// 모델을 부르지 않는 가짜 하네스와 세션 기록. 기록은 서버가 떠 있는 동안 메모리에만 둔다.
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import type { ConnectionDeps } from "../../server/connection";
import { stripMentions } from "../../server/db/mentionBlock";
import { stripIntro } from "../../server/history/claude";
import type { TranscriptItem } from "../../shared/protocol";
import { reply as perfReply } from "../perf/data";

/** 화면 점검의 "[[rewind]]" 글만 되돌릴 기준(checkpoint)을 받는다. */
const REWIND = { canRewind: true, filesChanged: ["src/app.ts", "notes.md"], insertions: 3, deletions: 1 };

/** "[[rewind-files]]": 점검 작업 폴더(임시 HOME 안)에 git 저장소를 만들고 턴이 고친 상태로 둔다. 돌려주는 것은 되돌리기. */
function fakeEdit(cwd: string): () => void {
  if (!cwd.startsWith(homedir() + path.sep)) throw new Error("점검 폴더 밖에서는 파일을 만들지 않습니다");
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, stdio: "ignore" });
  const write = (name: string, text: string) => writeFileSync(path.join(cwd, name), text);
  const old = ["clean.txt", "dirty.txt"];
  const made = ["gone.txt", "gone-edited.txt"];
  git("init", "-q");
  for (const n of old) write(n, "원래 내용\n");
  git("add", ...old);
  git("commit", "-qm", "base");
  for (const n of [...old, ...made]) write(n, "턴이 만든 내용\n");
  return () => {
    for (const n of old) write(n, "원래 내용\n");
    for (const n of made) rmSync(path.join(cwd, n));
  };
}

/**
 * "[[ship]]": 점검 작업 폴더를 커밋 하나를 안 올린 main 저장소로 만든다. 원격은 임시 HOME 옆의 로컬 bare 저장소뿐이다.
 */
function fakeRepo(cwd: string): void {
  if (!cwd.startsWith(homedir() + path.sep)) throw new Error("점검 폴더 밖에서는 파일을 만들지 않습니다");
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, stdio: "ignore" });
  const bare = path.join(path.dirname(homedir()), "origin.git");
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", bare]);
  git("init", "-q", "-b", "main");
  git("commit", "-q", "--allow-empty", "-m", "base");
  git("remote", "add", "origin", bare);
  git("push", "-q", "origin", "main");
  git("commit", "-q", "--allow-empty", "-m", "local");
}

/** "[[make-tool]]": 첫 메시지의 안내문에 적힌 초안 폴더에 화면과 스킬이 있는 도구 하나를 쓴다. */
function fakeTool(prompt: string): void {
  const dir = /초안 폴더: (.+?)\/ \./.exec(prompt)?.[1];
  if (!dir?.startsWith(homedir() + path.sep)) throw new Error("점검 폴더 밖에서는 파일을 만들지 않습니다");
  const write = (rel: string, text: string) => {
    mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    writeFileSync(path.join(dir, rel), text);
  };
  write("widgets/hex.html", "<p style='color:var(--fg)'>16진수 계산기 화면</p>");
  write("skills/hex/SKILL.md", "---\nname: hex\ndescription: 16진수를 바꾼다\n---\n\n16진수를 10진수로 바꾼다.\n");
  write("tool.json", JSON.stringify({ title: "16진수 계산기", tabs: [{ id: "hex", title: "16진수 계산기", widgets: [{ type: "custom", entry: "widgets/hex.html", permissions: [] }] }] }));
}

export const REPLY = "결과는 다음과 같습니다.\n\n| 항목 | 값 |\n| --- | ---: |\n| 점검용행 | 42 |\n";

const paragraphs = (label: string, n: number) => Array.from({ length: n }, (_, i) => `${label} ${i + 1}번째 문단입니다.\n\n`).join("");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 화면 점검이 보낸 글의 표시에 따라 답을 바꾼다. 표시가 없으면 reply 하나. */
async function* answer(prompt: string, reply: string, stopped: () => boolean): AsyncGenerator<string> {
  if (prompt.includes("[[perf]]")) return yield* perfStream();
  if (prompt.includes("[[crash]]")) return yield "[[crash]] 답";
  if (prompt.includes("[[long]]")) return yield paragraphs("긴 답", 80);
  if (prompt.includes("[[stream]]")) {
    // 첫 조각 전에 화면을 올려 둘 틈을 준다.
    await sleep(700);
    for (let i = 0; i < 40 && !stopped(); i++) {
      yield paragraphs(`조각 ${i + 1}`, 2);
      await sleep(80);
    }
    return;
  }
  yield reply;
}

/** 성능 측정용: 앞 조각이 그려질 틈(150ms)을 두고 표·코드·긴 글을 섞어 흘린다. */
async function* perfStream(): AsyncGenerator<string> {
  for (let i = 0; i < 100; i++) {
    yield `${perfReply(i)}\n\n`;
    await sleep(150);
  }
}

/** "[[runlog]]": Claude Code의 세션 기록 모양. 겹친 도구, 묶일 Read 3번, 실패, 팩 도구, 잘린 줄이 있다. */
function fakeRunLog(prompt: string): string {
  const t0 = Date.now();
  const line = (type: "user" | "assistant", s: number, content: unknown) => JSON.stringify({ type, timestamp: new Date(t0 + s * 1000).toISOString(), message: { content } });
  const use = (id: string, name: string, input: object, s = 1) => line("assistant", s, [{ type: "tool_use", id, name, input }]);
  const done = (id: string, s: number, content: string, is_error?: true) => line("user", s, [{ type: "tool_result", tool_use_id: id, content, ...(is_error ? { is_error } : {}) }]);
  return [
    line("user", 0, prompt),
    ...["r1", "r2", "r3"].flatMap((id, i) => [use(id, "Read", { file_path: `/x/${id}.ts` }), done(id, 2 + i, "내용")]),
    use("sh", "Bash", { command: "긴명령낱말" }),
    use("bad", "Bash", { command: "false" }),
    done("bad", 8, "실패결과낱말", true),
    done("sh", 41, "긴결과낱말"),
    use("pk", "mcp__gateway-fin__get_balance", {}, 42),
    done("pk", 43, "잔고비밀낱말"),
    line("assistant", 45, [{ type: "text", text: "마쳤습니다" }]),
    '{"type":"assistant","message":{"con',
  ].join("\n");
}

/** "[[runlog-live]]": 도는 중에 늘어나는 기록. i번째 도구 호출과 결과. */
const liveStep = (i: number) =>
  [
    { type: "assistant", timestamp: new Date().toISOString(), message: { content: [{ type: "tool_use", id: `live${i}`, name: "Bash", input: { command: `step ${i}` } }] } },
    { type: "user", timestamp: new Date().toISOString(), message: { content: [{ type: "tool_result", tool_use_id: `live${i}`, content: "ok" }] } },
  ]
    .map((l) => JSON.stringify(l))
    .join("\n") + "\n";

/** seed: 이어 열 수 있게 미리 넣어 두는 세션(id → 기록). */
export function createFake(reply: string = REPLY, seed: Record<string, TranscriptItem[]> = {}, opts: { codex?: boolean; /** 모델·권한 선택칸을 띄운다. */ options?: boolean } = {}): Pick<ConnectionDeps, "harness" | "history"> {
  const sessions = new Map<string, TranscriptItem[]>(Object.entries(seed));
  let seq = 0;
  const runLogs = new Map<string, string>();
  // 화면 점검의 되돌리기: uuid → 미리보기 결과와 실행할 일.
  // left: 실행한 뒤에도 남는(건너뛴) 파일.
  const rewinds = new Map<string, { files: string[]; apply?: () => void; left?: string[]; applied?: true; fail?: true }>();
  return {
    harness: {
      list: () => [
        { id: "claude", label: "Claude", installed: true, loginCommand: "claude login", installHint: "" },
        ...(opts.codex ? [{ id: "codex", label: "Codex", installed: true, loginCommand: "codex login", installHint: "" }] : []),
      ],
      open: (o) => {
        const id = o.resume ?? `smoke-${++seq}`;
        // 중단하면 "[[stream]]" 답이 거기서 끝난다.
        let stopped = false;
        return {
          sessionId: () => id,
          async *send(text) {
            stopped = false;
            const items = sessions.get(id) ?? [];
            sessions.set(id, items);
            // 실제처럼 Codex에는 되돌릴 기준이 없다.
            const uuid = o.harness === "claude" && text.includes("[[rewind") ? randomUUID() : undefined;
            if (uuid && text.includes("[[rewind-files]]")) rewinds.set(uuid, { files: ["clean.txt", "dirty.txt", "gone.txt", "gone-edited.txt"], apply: fakeEdit(o.cwd) });
            else if (uuid)
              rewinds.set(uuid, {
                files: text.includes("[[rewind-empty]]") ? [] : REWIND.filesChanged,
                ...(text.includes("[[rewind-skip]]") ? { left: ["src/app.ts"] } : {}),
                ...(text.includes("[[rewind-fail]]") ? { fail: true as const } : {}),
              });
            if (text.includes("[[ship]]")) fakeRepo(o.cwd);
            if (text.includes("[[make-tool]]")) fakeTool(text);
            items.push({ type: "user", text, ...(uuid ? { uuid } : {}) });
            if (uuid) yield { type: "checkpoint", uuid };
            // 접힌 도구 줄: 설명이 칩에 보이므로 명령은 펼쳐야 보인다을 남긴다.
            if (text.includes("[[tool]]")) {
              const input = { command: "ls 숨은낱말", description: "목록 보기" };
              items.push({ type: "tool", name: "Bash", status: "completed", input });
              yield { type: "tool", id: "t1", name: "Bash", status: "started", input };
              yield { type: "tool", id: "t1", name: "Bash", status: "completed" };
            }
            if (text.includes("[[runlog-live]]")) {
              runLogs.set(id, Array.from({ length: 60 }, (_, i) => liveStep(i)).join(""));
              for (let i = 60; i < 200 && !stopped; i++) {
                await sleep(700);
                runLogs.set(id, runLogs.get(id)! + liveStep(i));
              }
            }
            if (text.includes("[[runlog]]")) runLogs.set(id, fakeRunLog("[[runlog]] 해 줘"));
            if (text.includes("[[toolout]]")) {
              const calls = [
                { name: "Bash", input: { command: "ls" }, output: "성공결과낱말" },
                { name: "Bash", input: { command: "false" }, output: "실패결과낱말", failed: true },
                { name: "TodoRead", output: "" },
                { name: "mcp__gateway-fin__get_balance", input: {}, output: "잔고비밀낱말" },
              ];
              for (const [i, c] of calls.entries()) {
                // 새로고침한 뒤에도 지난 대화에서 다시 물을 수 있게 기록에 남긴다.
                items.push({ type: "tool", id: `o${i}`, name: c.name, status: "started", ...(c.input ? { input: c.input } : {}) }, { type: "tool", id: `o${i}`, name: "", status: c.failed ? "failed" : "completed", output: c.output });
                yield { type: "tool", id: `o${i}`, name: c.name, status: "started", ...(c.input ? { input: c.input } : {}) };
                yield { type: "tool", id: `o${i}`, name: "", status: c.failed ? "failed" : "completed", output: c.output };
              }
            }
            // 도는 중인 도구: 잠시 뒤에 끝난다.
            if (text.includes("[[toolout-slow]]")) {
              yield { type: "tool", id: "slow", name: "Bash", status: "started", input: { command: "sleep" } };
              await sleep(2500);
              items.push({ type: "tool", id: "slow", name: "Bash", status: "completed", output: "늦은결과낱말" });
              yield { type: "tool", id: "slow", name: "", status: "completed", output: "늦은결과낱말" };
            }
            // 기록에서 밀려난 도구: 서버가 갖는 500개를 넘겨 앞의 도구를 밀어낸다.
            if (text.includes("[[toolout-gone]]")) {
              yield { type: "tool", id: "gone", name: "Bash", status: "started", input: { command: "gone" } };
              yield { type: "tool", id: "gone", name: "", status: "completed", output: "밀려난결과낱말" };
              for (let i = 0; i < 500; i++) yield { type: "text", text: "." };
            }
            // 승인 카드를 띄운 도구의 실행 기록.
            if (text.includes("[[runlog-wait]]")) {
              const input = { command: "승인낱말" };
              const stamp = () => new Date().toISOString();
              const asked = stamp();
              await o.askPermission({ tool: "Bash", input });
              runLogs.set(id, [{ type: "assistant", timestamp: asked, message: { content: [{ type: "tool_use", id: "w", name: "Bash", input }] } }, { type: "user", timestamp: stamp(), message: { content: [{ type: "tool_result", tool_use_id: "w", content: "ok" }] } }].map((l) => JSON.stringify(l)).join("\n") + "\n");
            }
            // DB 조회 점검: 실제 DB 도구(가짜 DB)를 부르고 도구 줄로 보여 준다. 도구가 없으면 그렇게 답한다.
            if (text.includes("[[db]]")) {
              if (!o.db) yield { type: "text", text: "DB 도구가 없습니다. " };
              else {
                for (const [id, name, input] of [["db1", "query", { sql: "SELECT id, name FROM people" }], ["db2", "suggest_sql", { sql: "DELETE FROM people WHERE id = 1" }]] as const) {
                  yield { type: "tool", id, name: `mcp__gaon_db__${name}`, status: "started", input };
                  const r = await o.db.call(name, input);
                  yield { type: "tool", id, name: "", status: r.isError ? "failed" : "completed", output: r.content.map((c) => c.text).join("\n") };
                }
              }
            }
            // 규칙 점검: 같은 명령의 허가를 3번 잇따라 묻는다.
            if (text.includes("[[repeat]]")) {
              for (let i = 0; i < 3; i++) await o.askPermission({ tool: "Bash", input: { command: "bun test" } });
            }
            // 답을 기다리는 요청: 화면을 올려 둘 틈을 두고 권한과 질문을 함께 묻는다.
            if (text.includes("[[ask]]")) {
              await sleep(1500);
              await Promise.all([
                o.askPermission({ tool: "Bash", input: { command: "rm -rf build", description: "빌드 폴더 지우기" } }),
                o.askPermission({ tool: "AskUserQuestion", input: { questions: [{ question: "어느 쪽으로 할까요?", options: [{ label: "첫째" }, { label: "둘째" }] }] } }),
              ]);
            }
            for await (const chunk of answer(text, reply, () => stopped)) {
              items.push({ type: "text", text: chunk });
              yield { type: "text", text: chunk };
            }
            items.push({ type: "done", sessionId: id });
            yield { type: "done", sessionId: id };
          },
          // 작업 폴더 안의 경로로 돌려준다(실제 CLI처럼 절대 경로).
          ...(o.harness !== "claude"
            ? {}
            : {
                rewind: async (uuid: string, dryRun: boolean) => {
                  const found = rewinds.get(uuid);
                  if (!found || found.fail) return { canRewind: false, error: "No file checkpoint found for this message." };
                  // 실제 CLI처럼 실행한 뒤의 미리보기에는 남은 파일만 있다.
                  const files = found.applied ? (found.left ?? []) : found.files;
                  if (!dryRun) {
                    found.apply?.();
                    found.applied = true;
                  }
                  return { ...REWIND, ...(dryRun ? {} : { skippedLinks: found.left?.length ?? 0 }), filesChanged: files.map((name) => `${o.cwd}/${name}`) };
                },
              }),
          ...(opts.options ? { options: async () => ({ models: [{ id: "default", label: "기본", efforts: [] }, { id: "opus", label: "Opus", efforts: ["low", "medium", "high"] }, { id: "sonnet", label: "Sonnet", efforts: ["low", "medium", "high"] }], permissionModes: ["default" as const, "acceptEdits" as const, "plan" as const, "bypassPermissions" as const] }), configure: () => {} } : {}),
          interrupt: async () => {
            stopped = true;
          },
          close: async () => {},
        };
      },
    },
    history: {
      // 미리 넣은 세션만 지난 세션 목록에 보인다.
      list: async () => Object.keys(seed).map((id) => ({ id, title: id, updatedAt: Date.now() })),
      // 실제 기록 읽기처럼 첫 메시지 앞의 가온 안내문(strip)을 뺀다.
      read: async (_cwd, id, strip) => {
        const items = sessions.get(id);
        return items ? { items: items.map((it) => (it.type === "user" ? { ...it, text: stripMentions(stripIntro(it.text, strip).trimStart()) } : it)) } : null;
      },
      has: async (_cwd, id) => sessions.has(id),
      raw: async (_cwd, id) => (runLogs.has(id) ? { text: runLogs.get(id)!, from: 0, next: 0 } : null),
    },
  };
}
