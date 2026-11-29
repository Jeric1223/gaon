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
  /** 이어 열 세션 id. */
  resume?: string;
}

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
  interrupt(): Promise<void>;
  close(): Promise<void>;
  /** 거부된 세션처럼 고를 것이 없으면 없다. */
  options?(): Promise<ChatOptions>;
  /** 원하는 전체 설정. 응답 중에 바뀌어도 다음 send부터 적용한다. */
  configure?(settings: ChatSettings): void;
}

const GATEWAY = "gateway";

/** 첫 게이트웨이는 옛 이름("gateway")을 유지하고, 나머지는 자기 이름으로 붙인다. */
function gatewayList(o: OpenSessionOptions): Array<GatewayAccess & { name: string }> {
  return [...(o.gateway ? [{ name: GATEWAY, ...o.gateway }] : []), ...(o.gateways ?? [])];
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
  if (opts.harness === "claude") return openClaude(opts);
  if (opts.harness === "codex") return openCodex(opts);
  return refused(`지원하지 않는 하네스: ${opts.harness}`);
}

type Block = { type: string; text?: string; id?: string; name?: string; input?: unknown; tool_use_id?: string; is_error?: boolean };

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
      out.push({ type: "tool", id: b.tool_use_id, name: "", status: b.is_error ? "failed" : "completed" });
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

function openClaude(o: OpenSessionOptions): ChatSession {
  const make = (s: ChatSettings, resume?: string) =>
    new AgentSession({
      cwd: o.cwd,
      parity: "project",
      model: s.model,
      onPermission: async (req) => claudeDecision(req, await o.askPermission({ tool: req.toolName, input: req.input })),
      options: {
        mcpServers: Object.fromEntries(gatewayList(o).map((g) => [g.name, { type: "http" as const, url: g.url, headers: g.headers }])),
        strictMcpConfig: true,
        allowedTools: gatewayList(o).flatMap((g) => g.allowedTools.map((t) => `mcp__${g.name}__${t}`)),
        // 대화 중에 bypass로 바꿀 수 있으려면 시작할 때 허용해 둬야 한다. 시작 모드는 permissionMode가 정한다.
        allowDangerouslySkipPermissions: true,
        ...(s.permissionMode ? { permissionMode: s.permissionMode } : {}),
        ...(s.effort ? { effort: s.effort as "low" | "medium" | "high" | "xhigh" | "max" } : {}),
        ...(resume ? { resume } : {}),
      },
    });
  let applied: ChatSettings = {};
  let wanted: ChatSettings = {};
  let session = make(applied, o.resume);
  // AgentSession은 모든 턴의 메시지를 하나의 이터레이터로 내보낸다. 턴 경계는 result 메시지.
  let it = session[Symbol.asyncIterator]();

  const apply = async () => {
    if (sameSettings(wanted, applied)) return;
    // 추론 강도는 세션을 만들 때만 정할 수 있어 다시 만들고 resume으로 대화를 잇는다(ruri와 같은 방식).
    if (wanted.effort !== applied.effort || !session.sessionId || (applied.model && !wanted.model)) {
      const resume = session.sessionId;
      session.close();
      session = make(wanted, resume);
      it = session[Symbol.asyncIterator]();
    } else {
      if (wanted.model && wanted.model !== applied.model) await session.setModel(wanted.model);
      if (wanted.permissionMode !== applied.permissionMode) await session.setPermissionMode(wanted.permissionMode ?? "default");
    }
    applied = { ...wanted };
  };

  return {
    async *send(text, images) {
      try {
        await apply();
        session.send(text, images?.length ? { images } : undefined);
        let usage: Usage | undefined;
        for (;;) {
          const { value, done } = await it.next();
          if (done) return;
          const m = value as unknown as { type: string; parent_tool_use_id?: string | null; message?: { content?: unknown; usage?: Usage } };
          // 서브에이전트 응답은 주 대화의 컨텍스트가 아니다.
          if (m.type === "assistant" && !m.parent_tool_use_id && m.message?.usage) usage = m.message.usage;
          if (m.type === "result") {
            if (usage) yield { type: "context", tokens: contextTokens(usage), ...(session.contextWindow ? { window: session.contextWindow } : {}) };
            yield { type: "done", ...(session.sessionId ? { sessionId: session.sessionId } : {}) };
            return;
          }
          yield* claudeEvents(m);
        }
      } catch (e) {
        yield toErrorEvent(e);
      }
    },
    interrupt: () => session.interrupt(),
    close: async () => session.close(),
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

function openCodex(o: OpenSessionOptions): ChatSession {
  try {
    const provider = createProvider("codex");
    if (!isSessionProvider(provider)) return refused("codex가 세션을 지원하지 않습니다");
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
        if (images?.length) throw new Error("Codex 채팅에는 이미지를 붙일 수 없습니다");
        try {
          // codex는 세션 중 모델·강도 변경이 없어 다시 열고 resume으로 잇는다.
          if (!sameSettings(wanted, applied)) {
            const resume = s.id;
            await s.close();
            s = make(wanted, resume);
            applied = { ...wanted };
          }
          for await (const ev of s.send(text)) {
            if (ev.type === "text") yield { type: "text", text: ev.text };
            else if (ev.type === "tool_call" && ev.status !== "updated") {
              yield { type: "tool", id: ev.id, name: ev.name, status: ev.status, ...(ev.input !== undefined ? { input: ev.input } : {}) };
            } else if (ev.type === "done") {
              if (ev.usage) {
                const model = models.find((m) => m.id === applied.model) ?? models.find((m) => m.is_default);
                // OpenAI 계열 input_tokens는 캐시 읽기분을 이미 포함한다.
                const tokens = ev.usage.input_tokens + ev.usage.output_tokens;
                yield { type: "context", tokens, ...(model?.context_window ? { window: model.context_window } : {}) };
              }
              yield { type: "done", ...(s.id ? { sessionId: s.id } : {}) };
            }
          }
        } catch (e) {
          yield toErrorEvent(e);
        }
      },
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
