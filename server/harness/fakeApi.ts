// 테스트용 가짜 Anthropic Messages API와 격리 환경. 실제 claude CLI를 돌리되 실제 모델·계정·~/.claude는 쓰지 않는다.
// 무엇을 할지는 프롬프트에 실어 보낸다(fakePrompt). 서버는 요청만 보고 다음 도구 호출을 정하므로 상태가 없다.
import { resolveClaudeExecutable } from "@justin06lee/yagami";
import { spawn } from "node:child_process";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

/** force: 모델에게 주지 않은 도구도 부른다(막혀 있는지 볼 때). */
export type FakeStep = { name: string; input: Record<string, unknown>; force?: true };

/** 모델에게 간 요청 하나에서 테스트가 보는 것. */
export type FakeRequest = { tools: string[]; system: string; messages: string };

export const readStep = (file: string): FakeStep => ({ name: "Read", input: { file_path: file } });
export const writeStep = (file: string, content: string): FakeStep => ({ name: "Write", input: { file_path: file, content } });
export const editStep = (file: string, from: string, to: string): FakeStep => ({ name: "Edit", input: { file_path: file, old_string: from, new_string: to } });
export const bashStep = (command: string): FakeStep => ({ name: "Bash", input: { command } });

const MARK = /FAKE\[\[([A-Za-z0-9+/=]+)\]\]/;

/** 이 글을 보내면 가짜 모델이 steps의 도구를 차례로 부르고 "ok"로 턴을 끝낸다. */
export const fakePrompt = (label: string, steps: FakeStep[]) => `${label} FAKE[[${Buffer.from(JSON.stringify(steps)).toString("base64")}]]`;

type Block = { type: string; text?: string };
type Request = { model: string; stream?: boolean; system?: unknown; tools?: { name: string }[]; messages: { role: string; content: string | Block[] }[] };

export function startFakeApi() {
  let n = 0;
  const seen: FakeRequest[] = [];
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(req) {
      if (new URL(req.url).pathname === "/seen") return Response.json(seen);
      if (req.method !== "POST" || !new URL(req.url).pathname.endsWith("/v1/messages")) return new Response("{}", { status: 404 });
      const body = (await req.json()) as Request;
      let steps: FakeStep[] = [];
      let done = 0;
      for (const m of body.messages) {
        if (m.role === "assistant") done++;
        else {
          for (const b of typeof m.content === "string" ? [{ type: "text", text: m.content }] : m.content) {
            const found = b.type === "text" ? MARK.exec(b.text ?? "") : null;
            if (found) [steps, done] = [JSON.parse(Buffer.from(found[1]!, "base64").toString()) as FakeStep[], 0];
          }
        }
      }
      seen.push({ tools: (body.tools ?? []).map((t) => t.name), system: JSON.stringify(body.system ?? ""), messages: JSON.stringify(body.messages) });
      const step = steps[done];
      // 제목 짓기처럼 도구 없이 오는 요청에는 글로만 답한다.
      const tool = step && body.tools?.length && (step.force || body.tools.some((t) => t.name === step.name)) ? step : undefined;
      n++;
      const content = tool ? { type: "tool_use", id: `toolu_${n}`, name: tool.name, input: tool.input } : { type: "text", text: "ok" };
      const message = { id: `msg_${n}`, type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } };
      const stop_reason = tool ? "tool_use" : "end_turn";
      if (!body.stream) return Response.json({ ...message, content: [content], stop_reason });
      const events = [
        { type: "message_start", message },
        { type: "content_block_start", index: 0, content_block: tool ? { ...content, input: {} } : { type: "text", text: "" } },
        { type: "content_block_delta", index: 0, delta: tool ? { type: "input_json_delta", partial_json: JSON.stringify(tool.input) } : { type: "text_delta", text: "ok" } },
        { type: "content_block_stop", index: 0 },
        { type: "message_delta", delta: { stop_reason, stop_sequence: null }, usage: { output_tokens: 1 } },
        { type: "message_stop" },
      ];
      return new Response(events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(""), { headers: { "content-type": "text/event-stream" } });
    },
  });
  return { url: `http://127.0.0.1:${server.port}`, stop: () => server.stop(true) };
}

/**
 * fixture를 임시 HOME의 자식 프로세스로 돌리고 마지막 줄의 JSON을 돌려준다. 첫 인자로 작업 폴더를 준다.
 * 환경 변수는 여기 적은 것만 넘긴다: 사용자의 로그인·API 키·프록시·CLAUDE_* 설정이 섞이지 않는다.
 */
export async function runIsolated<T>(fixture: string): Promise<T> {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), "gaon-rewind-")));
  const api = startFakeApi();
  let group: number | undefined;
  try {
    const env = {
      PATH: "/usr/bin:/bin",
      HOME: root,
      TMPDIR: root,
      CLAUDE_CONFIG_DIR: path.join(root, ".claude"),
      ANTHROPIC_BASE_URL: api.url,
      ANTHROPIC_API_KEY: "sk-ant-fake",
      DISABLE_AUTOUPDATER: "1",
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
      // 앱이 쓰는 것과 같은 claude. 임시 HOME에서는 못 찾으므로 여기서 찾아 넘긴다.
      YAGAMI_CLAUDE_PATH: resolveClaudeExecutable(),
    };
    // 가짜 API가 이 프로세스에서 돌고 있어 동기 실행(spawnSync)은 쓸 수 없다.
    const child = spawn(process.execPath, [fixture, root], { env, cwd: root, stdio: ["ignore", "pipe", "pipe"], timeout: 90_000, detached: true });
    group = child.pid;
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    const code = await new Promise<number | null>((resolve, reject) => child.on("error", reject).on("close", resolve));
    if (code !== 0) throw new Error(`fixture 실패(종료 ${code}):\n${err.slice(-4000)}`);
    return JSON.parse(out.trim().split("\n").at(-1)!) as T;
  } finally {
    api.stop();
    // fixture가 끝난 뒤에도 claude가 잠깐 남아 지운 폴더를 다시 만들 수 있다. 모두 끝난 뒤에 지운다.
    if (group) await endGroup(group);
    await rm(root, { recursive: true, force: true });
  }
}

/** 프로세스 그룹을 끝내고 없어질 때까지(5초까지) 기다린다. */
async function endGroup(pid: number): Promise<void> {
  for (let i = 0; i < 500; i++) {
    try {
      process.kill(-pid, "SIGKILL");
    } catch {
      return;
    }
    await new Promise((r) => setTimeout(r, 10));
  }
}
