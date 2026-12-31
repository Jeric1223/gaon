import type { DbSessionTools } from "../db/chat";
import { DB_SERVER } from "../db/tools";
import type { McpServerConfig, McpSdkServerConfigWithInstance, RewindFilesResult } from "@anthropic-ai/claude-agent-sdk";
import {
  AgentSession,
  AuthRequiredError,
  ProviderNotInstalledError,
  UsageLimitError,
  createProvider,
  detectProviders,
  isSessionProvider,
} from "@justin06lee/yagami";
import type { EngineModel, McpServerSpec } from "@justin06lee/yagami";
import type { PackManifest } from "../../shared/pack";
import type { SessionCosts } from "./costs";
import type { ChatEvent, ChatImage, ChatSettings, HarnessInfo, ModelOption, PermissionMode } from "../../shared/protocol";

export type { ChatEvent, HarnessInfo };

export interface GatewayAccess {
  url: string;
  headers: Record<string, string>;
  /** 게이트웨이가 노출하는 도구 이름(read·prepare). */
  allowedTools: string[];
}

export interface OpenSessionOptions {
  harness: string;
  cwd: string;
  mcp: PackManifest["mcp"];
  /** 팩에 MCP가 없으면 생략한다. */
  gateway?: GatewayAccess;
  /** 팩을 여러 개 붙였을 때 두 번째부터의 게이트웨이. 이름은 서버 이름(도구는 mcp__<name>__<tool>)이다. */
  gateways?: Array<GatewayAccess & { name: string }>;
  /** 에이전트가 쓰기 도구·셸 등을 호출할 때 사용자에게 물어 허용 여부를 돌려준다. */
  askPermission: (req: { tool: string; server?: string; input?: unknown }) => Promise<PermissionReply>;
  /** 설정에서 고른 개인 MCP 서버(Claude만). 실제로 싣는지는 sessionMcp가 정한다. */
  userMcp?: Record<string, McpServerConfig>;
  /** 모든 곳에서 쓰는 스킬의 플러그인 폴더(Claude만). 실제로 싣는지는 sessionSkills가 정한다. */
  sharedSkills?: string;
  /** 이어 열 세션 id. */
  resume?: string;
  /** resume 세션을 갈라 새 세션으로 연다(Claude). 원래 세션은 그대로 남는다. */
  fork?: true;
  /** 일반 채팅: 대화 전용. 파일·셸 도구와 사용자 설정 없이 연다(Claude만). */
  chatOnly?: boolean;
  /** 믿을 수 없는 폴더(고른 가지의 worktree). 프로젝트 설정·훅(.claude)을 읽지 않는다. */
  untrusted?: true;
  /** 목표 비서: 읽기 도구와 결정 도구(in-process MCP)만 가진 판단용 세션. */
  judge?: { tools: McpSdkServerConfigWithInstance; fallbackModel?: string };
  /** 총괄 비서: 비서 MCP의 도구만 가진 대화 세션(Claude만). tools는 세션을 만들 때마다 새로 부른다(MCP 서버는 한 번만 붙는다). */
  chief?: { tools(): McpSdkServerConfigWithInstance; allowed: string[]; systemPrompt: string };
  /** 세션별 누적 비용 기록. 이어 연 세션의 첫 턴 몫을 가려내는 데 쓴다. */
  costs?: SessionCosts;
  /** 허용한 DB를 조회하는 도구. Claude 프로젝트 채팅에만 싣는다. */
  db?: DbSessionTools;
}

/** 파일 체크포인트를 켜고, 내 메시지를 uuid가 붙은 채로 되돌려 받는다(replay-user-messages가 없으면 uuid를 알 수 없다). */
export const CHECKPOINT = { enableFileCheckpointing: true, extraArgs: { "replay-user-messages": null } };

/** user 자리에 있지만 내가 보낸 글이 아닌 것: 중단 표시, /compact 같은 로컬 명령의 출력. */
const NOT_PROMPT = /^(\[Request interrupted by user|<local-command-std(out|err)>)/;

/** user 메시지의 내용이 내가 보낸 글인가. 도구 결과도 user 메시지로 오지만 체크포인트가 아니다. */
export function isPrompt(content: unknown): boolean {
  if (typeof content === "string") return !!content.trim() && !NOT_PROMPT.test(content);
  if (!Array.isArray(content) || content.length === 0) return false;
  return !(content as Block[]).some((b) => b.type === "tool_result" || (b.type === "text" && NOT_PROMPT.test(b.text ?? "")));
}

type StreamMessage = { type: string; uuid?: string; isReplay?: boolean; isSynthetic?: boolean; parent_tool_use_id?: string | null; message?: { content?: unknown } };

/** SDK가 되돌려 준 내 메시지면 그 uuid. */
export function promptUuid(m: StreamMessage): string | undefined {
  return m.type === "user" && m.isReplay && !m.isSynthetic && !m.parent_tool_use_id && isPrompt(m.message?.content) ? m.uuid : undefined;
}

/** 목표 비서의 Claude 세션 설정. */
export const JUDGE = {
  parity: "isolated" as const,
  options: { tools: ["Read", "Grep", "Glob"], allowedTools: ["mcp__goal__goal_decide", "mcp__goal__squad_plan", "mcp__goal__squad_verdict"], maxTurns: 10 },
};

/**
 * 총괄 비서의 Claude 세션 설정. 여기 적은 것과 비서 MCP만 넘긴다(다른 세션의 설정을 이어받지 않는다):
 * 내장 도구·스킬·플러그인 없음, 사용자·프로젝트 설정(훅·권한·MCP)을 읽지 않음, bypass를 허용하지 않음.
 */
export const CHIEF = {
  parity: "isolated" as const,
  options: {
    tools: [] as string[],
    strictMcpConfig: true,
    skills: [] as string[],
    plugins: [],
    settings: { disableAllHooks: true },
    permissionMode: "default" as const,
    maxTurns: 12,
    // 도구 미루기를 끈다: 켜 두면 비서 도구 옆에 자리표시 도구가 하나 더 실린다.
    env: { CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1", ENABLE_TOOL_SEARCH: "false" },
  },
};

/** total_cost_usd는 세션 누적값이다. 기준값을 모르거나 누적이 줄었으면(복원되지 않음) 전체를 센다: 비용 상한이 적게 세면 안 된다. */
export const turnCost = (total: number, last: number | undefined): number => (last === undefined || total < last ? total : total - last);

/** 일반 채팅의 Claude 세션 설정. tools에 없는 내장 도구는 모델에게 아예 보이지 않는다. */
export const CHAT_ONLY = {
  parity: "isolated" as const,
  options: {
    tools: ["WebSearch", "WebFetch", "AskUserQuestion"],
    systemPrompt: "You are Claude, a helpful assistant in a general chat. You have no access to the user's files or shell; answer conversationally and search the web when you need current information.",
  },
};

/** answers는 질문 도구(AskUserQuestion)에 대한 답. 질문 → 고른 라벨. */
export interface PermissionReply {
  allow: boolean;
  answers?: Record<string, string>;
}

export interface ChatOptions {
  models: ModelOption[];
  permissionModes: PermissionMode[];
}

export interface ChatSession {
  send(text: string, images?: ChatImage[]): AsyncGenerator<ChatEvent, void, undefined>;
  /** 지금 세션 id(첫 턴이 도는 중에도). 모르면 undefined. */
  sessionId?(): string | undefined;
  interrupt(): Promise<void>;
  close(): Promise<void>;
  /** 거부된 세션처럼 고를 것이 없으면 없다. */
  options?(): Promise<ChatOptions>;
  /** 원하는 전체 설정. 응답 중에 바뀌어도 다음 send부터 적용한다. */
  configure?(settings: ChatSettings): void;
  /** 파일을 uuid 메시지 전으로 되돌린다. 파일 체크포인트가 없는 세션(일반 채팅·다른 하네스)에는 없다. 응답 중에 부르지 않는다. */
  rewind?(uuid: string, dryRun: boolean): Promise<RewindFilesResult>;
}

const GATEWAY = "gateway";

/** 첫 게이트웨이는 옛 이름("gateway")을 유지하고, 나머지는 자기 이름으로 붙인다. */
function gatewayList(o: Partial<Pick<OpenSessionOptions, "gateway" | "gateways">>): Array<GatewayAccess & { name: string }> {
  return [...(o.gateway ? [{ name: GATEWAY, ...o.gateway }] : []), ...(o.gateways ?? [])];
}
/**
 * Claude 세션에 싣는 MCP: 팩 게이트웨이와, 프로젝트 채팅이면 고른 개인 MCP(권한 모드를 그대로 따른다).
 * commit 도구가 있는 팩의 채팅에는 개인 MCP를 싣지 않는다. 같은 서버를 따로 등록해 뒀으면 앱의 승인 없이 부를 수 있다.
 */
export function sessionMcp(o: Partial<Pick<OpenSessionOptions, "userMcp" | "mcp" | "gateway" | "gateways" | "judge" | "chatOnly" | "untrusted" | "chief" | "db">>): Record<string, McpServerConfig> {
  const commits = Object.values(o.mcp ?? {}).some((s) => Object.values(s.tools).includes("commit"));
  const user = o.judge || o.chatOnly || o.untrusted || o.chief || commits ? {} : o.userMcp;
  // 개인 MCP와 이름이 겹치면 가온 것이 이긴다.
  const db = sessionDb(o);
  return { ...user, ...Object.fromEntries(gatewayList(o).map((g) => [g.name, { type: "http" as const, url: g.url, headers: g.headers }])), ...(db ? { [DB_SERVER]: db.tools() } : {}) };
}
/** 채팅의 DB 도구. 프로젝트 채팅에만 싣는다. */
export const sessionDb = (o: Partial<Pick<OpenSessionOptions, "db" | "judge" | "chatOnly" | "untrusted" | "chief">>) => (o.judge || o.chatOnly || o.untrusted || o.chief ? undefined : o.db);
/** 모든 곳에서 쓰는 스킬을 싣는 설정. 일반 채팅은 도구가 정해져 있어 Skill 도구를 더한다. 비서 세션과 믿지 않는 폴더에는 싣지 않는다. */
export function sessionSkills(o: Partial<Pick<OpenSessionOptions, "sharedSkills" | "judge" | "chatOnly" | "untrusted" | "chief">>) {
  if (!o.sharedSkills || o.judge || o.chief || o.untrusted) return {};
  const plugins = [{ type: "local" as const, path: o.sharedSkills }];
  return o.chatOnly ? { plugins, tools: [...CHAT_ONLY.options.tools, "Skill"], allowedTools: ["Skill"] } : { plugins };
}
// 에이전트 도구 호출을 게이트웨이로 강제할 수 있다고 확인된 하네스만 허용한다.
const SUPPORTED = new Set(["claude", "codex"]);

export function listHarnesses(): HarnessInfo[] {
  return detectProviders().map(({ id, label, installed, loginCommand, installHint }) => ({
    id,
    label,
    installed,
    loginCommand,
    installHint,
  }));
}

const toErrorEvent = (e: unknown): ChatEvent => {
  if (e instanceof AuthRequiredError) return { type: "error", kind: "needs-login", message: e.loginCommand };
  if (e instanceof ProviderNotInstalledError) return { type: "error", kind: "not-installed", message: e.installHint };
  if (e instanceof UsageLimitError) return { type: "error", kind: "limit", message: e.message };
  return { type: "error", kind: "failed", message: e instanceof Error ? e.message : String(e) };
};

type ModelInfo = Awaited<ReturnType<AgentSession["supportedModels"]>>[number];

export const PERMISSION_MODES: PermissionMode[] = ["default", "acceptEdits", "plan", "bypassPermissions"];

type Usage = { input_tokens: number; output_tokens: number; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null };
/** 마지막 응답 기준으로 대화가 차지한 토큰(ruri와 같은 계산). */
export const contextTokens = (u: Usage) =>
  u.input_tokens + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + u.output_tokens;

export const claudeModelOptions = (list: ModelInfo[]): ModelOption[] =>
  list.map((m) => ({ id: m.value, label: m.displayName, efforts: m.supportedEffortLevels ?? [] }));

export const codexModelOptions = (list: EngineModel[]): ModelOption[] =>
  list.map((m) => ({
    id: m.id,
    label: m.display_name,
    efforts: (m.reasoning_efforts ?? []).map((e) => e.id),
    ...(m.default_reasoning_effort ? { defaultEffort: m.default_reasoning_effort } : {}),
  }));

const sameSettings = (a: ChatSettings, b: ChatSettings) =>
  a.model === b.model && a.effort === b.effort && a.permissionMode === b.permissionMode;

const refused = (message: string): ChatSession => ({
  async *send() {
    yield { type: "error", kind: "refused", message };
  },
  interrupt: async () => {},
  close: async () => {},
});

export function openSession(opts: OpenSessionOptions): ChatSession {
  const hasCommit = Object.values(opts.mcp ?? {}).some((m) => Object.values(m.tools).includes("commit"));
  if (hasCommit && !SUPPORTED.has(opts.harness)) {
    return refused(`${opts.harness}는 주문 도구 차단을 보장할 수 없어 이 팩에서 사용할 수 없습니다`);
  }
  if (opts.chatOnly && opts.harness !== "claude") return refused("일반 채팅은 Claude에서만 쓸 수 있습니다");
  if (opts.chief && opts.harness !== "claude") return refused("비서는 Claude만 씁니다");
  if (opts.harness === "claude") return openClaude(opts);
  if (ENGINES[opts.harness]) return openEngine(opts, opts.harness);
  if (NOT_ISOLATED.has(opts.harness)) return refused(`${opts.harness}는 사용자 MCP 서버를 끌 수 없어(격리 미지원) 가온 채팅으로 열지 않습니다. 터미널에서 직접 실행하세요`);
  return refused(`지원하지 않는 하네스: ${opts.harness}`);
}

type ErrorKind = Extract<ChatEvent, { type: "error" }>["kind"];
type ResultMessage = { subtype?: string; is_error?: boolean; result?: string; errors?: string[]; api_error_status?: number | null };

/** 실패한 턴의 result를 오류 이벤트 내용으로. apiError는 마지막 assistant 메시지의 error 값. 성공이면 undefined. */
function turnFailure(r: ResultMessage, apiError?: string): { kind: ErrorKind; message: string } | undefined {
  if (!r.is_error && (r.subtype ?? "success") === "success") return undefined;
  const message = r.result || r.errors?.join("; ") || r.subtype || "알 수 없는 오류";
  if (apiError === "authentication_failed" || r.api_error_status === 401) return { kind: "needs-login", message: "claude (then /login)" };
  if (apiError === "rate_limit" || apiError === "billing_error" || r.api_error_status === 429) return { kind: "limit", message };
  return { kind: "failed", message };
}

type Block = { type: string; text?: string; id?: string; name?: string; input?: unknown; tool_use_id?: string; is_error?: boolean; content?: unknown };

/** 기록에 둘 도구 결과의 상한(글자). */
const MAX_OUTPUT = 20_000;

/** 도구 결과에서 글만 꺼낸다. 사진은 "[이미지]"로 적고, 모르는 모양은 JSON으로 둔다. 비었으면 undefined. */
export function toolOutput(content: unknown): string | undefined {
  if (content === undefined || content === null) return undefined;
  const one = (b: unknown): string => {
    if (typeof b === "string") return b;
    const x = (b ?? {}) as { type?: unknown; text?: unknown };
    return typeof x.text === "string" ? x.text : x.type === "image" ? "[이미지]" : JSON.stringify(b);
  };
  const shell = content as { output?: unknown; exitCode?: unknown };
  const text = Array.isArray(content)
    ? content.map(one).join("\n")
    : typeof shell.output === "string"
      ? `${shell.output}${typeof shell.exitCode === "number" && shell.exitCode !== 0 ? `\n(종료 코드 ${shell.exitCode})` : ""}`
      : one(content);
  if (!text) return undefined;
  return text.length > MAX_OUTPUT ? `${text.slice(0, MAX_OUTPUT)}\n… (${text.length - MAX_OUTPUT}자 더 있음)` : text;
}

/** Claude SDK 메시지 하나를 채팅 이벤트로. 서브에이전트(parent_tool_use_id) 메시지는 주 대화가 아니라 도구 호출만 진행 표시용 subtool로 내보낸다. */
export function claudeEvents(m: { type: string; parent_tool_use_id?: string | null; message?: { content?: unknown } }): ChatEvent[] {
  if (!Array.isArray(m.message?.content)) return [];
  const out: ChatEvent[] = [];
  if (m.parent_tool_use_id) {
    for (const b of m.message.content as Block[]) {
      if (m.type === "assistant" && b.type === "tool_use" && b.name) out.push({ type: "subtool", parent: m.parent_tool_use_id, name: b.name, input: b.input });
    }
    return out;
  }
  for (const b of m.message.content as Block[]) {
    if (m.type === "assistant" && b.type === "text" && b.text) out.push({ type: "text", text: b.text });
    if (m.type === "assistant" && b.type === "tool_use" && b.name) out.push({ type: "tool", id: b.id, name: b.name, status: "started", input: b.input });
    if (m.type === "user" && b.type === "tool_result" && b.tool_use_id) {
      const output = toolOutput(b.content);
      out.push({ type: "tool", id: b.tool_use_id, name: "", status: b.is_error ? "failed" : "completed", ...(output === undefined ? {} : { output }) });
    }
  }
  return out;
}

/** 사용자 응답 → Claude SDK 권한 결정. 질문 답은 입력에 answers를 얹어 허용하는 방식으로 돌려준다(ruri와 같은 방식). */
export function claudeDecision(
  req: { input: Record<string, unknown> },
  r: PermissionReply,
): { behavior: "allow"; updatedInput?: Record<string, unknown> } | { behavior: "deny"; message: string } {
  if (!r.allow) return { behavior: "deny", message: "사용자가 거부했습니다" };
  return r.answers ? { behavior: "allow", updatedInput: { ...req.input, answers: r.answers } } : { behavior: "allow" };
}

/** Claude 세션이 읽을 설정. 프로젝트 채팅은 폴더의 .claude·CLAUDE.md를 읽고, 판단·일반 채팅·믿을 수 없는 폴더는 아무것도 읽지 않는다. */
export function claudeParity(o: Pick<OpenSessionOptions, "judge" | "chatOnly" | "untrusted" | "chief">): "project" | "isolated" {
  return o.chief ? CHIEF.parity : o.judge ? JUDGE.parity : o.chatOnly ? CHAT_ONLY.parity : o.untrusted ? "isolated" : "project";
}

function openClaude(o: OpenSessionOptions): ChatSession {
  const chief = (c: NonNullable<OpenSessionOptions["chief"]>, s: ChatSettings, resume?: string) =>
    new AgentSession({
      cwd: o.cwd,
      parity: CHIEF.parity,
      model: s.model,
      // 허용 목록 밖의 도구는 누가 무엇을 답하든 거절한다.
      onPermission: async () => ({ behavior: "deny" as const, message: "비서는 읽기 도구만 씁니다" }),
      options: {
        ...CHIEF.options,
        mcpServers: { chief: c.tools() },
        allowedTools: c.allowed,
        systemPrompt: c.systemPrompt,
        ...(resume ? { resume } : {}),
      },
    });
  const make = (s: ChatSettings, resume?: string) =>
    o.chief ? chief(o.chief, s, resume) : new AgentSession({
      cwd: o.cwd,
      parity: claudeParity(o),
      model: s.model,
      onPermission: async (req) => claudeDecision(req, await o.askPermission({ tool: req.toolName, input: req.input })),
      options: {
        mcpServers: sessionMcp(o),
        strictMcpConfig: true,
        allowedTools: [...gatewayList(o).flatMap((g) => g.allowedTools.map((t) => `mcp__${g.name}__${t}`)), ...(sessionDb(o)?.allowed ?? [])],
        // 대화 중에 bypass로 바꿀 수 있으려면 시작할 때 허용해 둬야 한다. 시작 모드는 permissionMode가 정한다.
        allowDangerouslySkipPermissions: true,
        // 판단·일반 채팅은 파일을 고치지 않는다.
        ...(o.judge || o.chatOnly ? {} : CHECKPOINT),
        ...(s.permissionMode ? { permissionMode: s.permissionMode } : {}),
        ...(s.effort ? { effort: s.effort as "low" | "medium" | "high" | "xhigh" | "max" } : {}),
        ...(resume ? { resume } : {}),
        // 첫 턴 전(아직 새 id가 없을 때)만 갈라 연다. 그 뒤에는 갈라진 새 세션을 잇는다.
        ...(o.fork && resume === o.resume ? { forkSession: true } : {}),
        ...(o.chatOnly ? CHAT_ONLY.options : {}),
        ...sessionSkills(o),
        ...(o.judge ? { ...JUDGE.options, mcpServers: { goal: o.judge.tools }, fallbackModel: o.judge.fallbackModel } : {}),
      },
    });
  // 비용 기준값. 새 세션은 0, 이어 연 세션은 기록해 둔 누적값(없으면 모름).
  let lastCost: number | undefined = o.resume ? o.costs?.get(o.resume) : 0;
  let applied: ChatSettings = {};
  let wanted: ChatSettings = {};
  let session = make(applied, o.resume);
  // AgentSession은 모든 턴의 메시지를 하나의 이터레이터로 내보낸다. 턴 경계는 result 메시지.
  let it = session[Symbol.asyncIterator]();
  // 이터레이터는 한 번 throw하거나 끝나면 다시 값을 주지 않으므로, 그 뒤에는 세션을 새로 만든다.
  let dead = false;
  let closed = false;
  let interrupted = false;
  // 마지막으로 확인한 세션 id. 세션을 다시 만든 직후(아직 턴이 없음)에 또 만들어도 대화를 잃지 않게 한다.
  let known = o.resume;

  /** 지금까지의 대화를 이어 새 세션을 만든다. */
  const remake = (s: ChatSettings) => {
    // 첫 턴 전에는 sessionId가 아직 없으므로 알고 있던 id를 쓴다.
    const resume = session.sessionId ?? known;
    known = resume;
    session.close();
    session = make(s, resume);
    lastCost = resume ? (o.costs?.get(resume) ?? lastCost) : 0;
    it = session[Symbol.asyncIterator]();
    dead = false;
  };

  const apply = async () => {
    if (sameSettings(wanted, applied)) return;
    // 추론 강도는 세션을 만들 때만 정할 수 있어 다시 만들고 resume으로 대화를 잇는다(ruri와 같은 방식).
    if (wanted.effort !== applied.effort || !session.sessionId || (applied.model && !wanted.model)) {
      remake(wanted);
    } else {
      if (wanted.model && wanted.model !== applied.model) await session.setModel(wanted.model);
      if (wanted.permissionMode !== applied.permissionMode) await session.setPermissionMode(wanted.permissionMode ?? "default");
    }
    applied = { ...wanted };
  };

  const rewind = async (uuid: string, dryRun: boolean) => {
    if (dead) remake(applied);
    if (!session.sessionId && !known) throw new Error("되돌릴 대화 기록이 없습니다");
    try {
      return await session.rewindFiles(uuid, { dryRun });
    } catch (e) {
      dead = true;
      throw e;
    }
  };

  return {
    ...(o.judge || o.chatOnly || o.chief ? {} : { rewind }),
    async *send(text, images) {
      try {
        interrupted = false;
        if (dead) remake(applied);
        await apply();
        session.send(text, images?.length ? { images } : undefined);
        let usage: Usage | undefined;
        let apiError: string | undefined;
        let marked = false;
        for (;;) {
          const { value, done } = await it.next();
          if (done) {
            // 닫은 채팅에 이벤트를 보내면 화면에 탭이 되살아난다.
            if (closed) return;
            throw new Error("Claude 세션이 종료됐습니다. 다시 보내면 새 세션에서 이어 갑니다.");
          }
          const m = value as unknown as StreamMessage & { error?: string; message?: { content?: unknown; usage?: Usage } };
          // 턴의 첫 번째가 내가 보낸 글이다.
          const uuid = marked ? undefined : promptUuid(m);
          if (uuid) {
            marked = true;
            yield { type: "checkpoint", uuid };
          }
          if (m.type === "assistant" && !m.parent_tool_use_id) {
            // 서브에이전트 응답은 주 대화의 컨텍스트가 아니다.
            if (m.message?.usage) usage = m.message.usage;
            apiError = m.error;
          }
          if (m.type === "result") {
            known = session.sessionId ?? known;
            if (usage) yield { type: "context", tokens: contextTokens(usage), ...(session.contextWindow ? { window: session.contextWindow } : {}) };
            const total = (m as { total_cost_usd?: number }).total_cost_usd;
            const costUsd = total === undefined ? undefined : turnCost(total, lastCost);
            if (total !== undefined) {
              lastCost = total;
              if (session.sessionId) o.costs?.set(session.sessionId, total);
            }
            const end = { ...(session.sessionId ? { sessionId: session.sessionId } : {}), ...(costUsd !== undefined ? { costUsd } : {}) };
            // 사용자가 중단한 턴도 SDK는 오류 result로 끝내므로 실패로 치지 않는다.
            const failure = interrupted ? undefined : turnFailure(m as ResultMessage, apiError);
            yield failure ? { type: "error", ...failure, ...end } : { type: "done", ...end };
            return;
          }
          yield* claudeEvents(m);
        }
      } catch (e) {
        dead = true;
        if (!closed) yield toErrorEvent(e);
      }
    },
    sessionId: () => session.sessionId ?? known,
    interrupt: () => {
      interrupted = true;
      return session.interrupt();
    },
    close: async () => {
      closed = true;
      session.close();
    },
    async options() {
      try {
        return { models: claudeModelOptions(await session.supportedModels()), permissionModes: PERMISSION_MODES };
      } catch {
        // 로그인 전 등. 실패 사유는 첫 send의 오류 이벤트로 알린다.
        return { models: [], permissionModes: PERMISSION_MODES };
      }
    },
    configure(settings) {
      wanted = { ...settings };
    },
  };
}

/**
 * Claude 말고 가온이 여는 하네스. 사용자 MCP 서버를 끄는 parity "isolated"를 지키는 엔진만 넣는다.
 * Gemini 등 ACP 하네스는 yagami의 ACP 세션이 isolated를 무시해(사용자·폴더 설정의 MCP가 그대로 뜬다) 가온 게이트웨이 밖 도구를 막지 못하므로 거부한다.
 */
const ENGINES: Record<string, string> = { codex: "Codex" };
const NOT_ISOLATED = new Set(["gemini"]);

function openEngine(o: OpenSessionOptions, id: string): ChatSession {
  try {
    const provider = createProvider(id);
    if (!isSessionProvider(provider)) return refused(`${id}가 세션을 지원하지 않습니다`);
    const specs: Record<string, McpServerSpec> = Object.fromEntries(
      gatewayList(o).map((g) => [g.name, { url: g.url, headers: g.headers, allowedTools: g.allowedTools }]),
    );
    // isolated: 사용자의 기존 MCP 서버(토스 직접 등록 포함)를 이 스레드에서 끈다.
    const make = (st: ChatSettings, resume?: string) =>
      provider.openSession({
        cwd: o.cwd,
        parity: "isolated",
        mcpServers: specs,
        permissions: { decide: async (req) => ((await o.askPermission(req)).allow ? "allow" : "deny") },
        ...(st.model ? { model: st.model } : {}),
        ...(st.effort ? { effort: st.effort } : {}),
        ...(resume ? { resume } : {}),
      });
    let applied: ChatSettings = {};
    let wanted: ChatSettings = {};
    let models: EngineModel[] = [];
    let s = make(applied, o.resume);
    return {
      async *send(text, images) {
        if (images?.length) throw new Error(`${ENGINES[id]} 채팅에는 이미지를 붙일 수 없습니다`);
        try {
          // 세션 중 모델·강도 변경이 없어 다시 열고 resume으로 잇는다.
          if (!sameSettings(wanted, applied)) {
            const resume = s.id;
            await s.close();
            s = make(wanted, resume);
            applied = { ...wanted };
          }
          for await (const ev of s.send(text)) {
            if (ev.type === "text") yield { type: "text", text: ev.text };
            else if (ev.type === "tool_call" && ev.status !== "updated") {
              const output = toolOutput(ev.output);
              yield { type: "tool", id: ev.id, name: ev.name, status: ev.status, ...(ev.input !== undefined ? { input: ev.input } : {}), ...(output === undefined ? {} : { output }) };
            } else if (ev.type === "done") {
              if (ev.usage) {
                const model = models.find((m) => m.id === applied.model) ?? models.find((m) => m.is_default);
                // OpenAI 계열 input_tokens는 캐시 읽기분을 이미 포함한다.
                const tokens = ev.usage.input_tokens + ev.usage.output_tokens;
                yield { type: "context", tokens, ...(model?.context_window ? { window: model.context_window } : {}) };
              }
              // app-server는 지금 금액을 주지 않는다. 주면 그대로 싣는다.
              yield { type: "done", ...(s.id ? { sessionId: s.id } : {}), ...(ev.costUsd !== undefined ? { costUsd: ev.costUsd } : {}) };
            }
          }
        } catch (e) {
          yield toErrorEvent(e);
        }
      },
      sessionId: () => s.id,
      interrupt: () => s.interrupt(),
      close: () => s.close(),
      async options() {
        try {
          models = await provider.listModels();
        } catch {
          models = [];
        }
        return { models: codexModelOptions(models), permissionModes: [] };
      },
      configure(settings) {
        wanted = { ...settings };
      },
    };
  } catch (e) {
    const ev = toErrorEvent(e);
    return {
      async *send() {
        yield ev;
      },
      interrupt: async () => {},
      close: async () => {},
    };
  }
}
