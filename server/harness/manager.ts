import {
  AgentSession,
  AuthRequiredError,
  ProviderNotInstalledError,
  UsageLimitError,
  createProvider,
  detectProviders,
  isSessionProvider,
} from "@justin06lee/yagami";
import type { McpServerSpec } from "@justin06lee/yagami";
import type { PackManifest } from "../../shared/pack";
import type { ChatEvent, HarnessInfo } from "../../shared/protocol";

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
  /** 에이전트가 쓰기 도구·셸 등을 호출할 때 사용자에게 물어 허용 여부를 돌려준다. */
  askPermission: (req: { tool: string; server?: string; input?: unknown }) => Promise<boolean>;
}

export interface ChatSession {
  send(text: string): AsyncGenerator<ChatEvent, void, undefined>;
  interrupt(): Promise<void>;
  close(): Promise<void>;
}

const GATEWAY = "gateway";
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

function openClaude(o: OpenSessionOptions): ChatSession {
  const session = new AgentSession({
    cwd: o.cwd,
    parity: "project",
    onPermission: async (req) =>
      (await o.askPermission({ tool: req.toolName, input: req.input }))
        ? { behavior: "allow" }
        : { behavior: "deny", message: "사용자가 거부했습니다" },
    options: {
      mcpServers: o.gateway ? { [GATEWAY]: { type: "http", url: o.gateway.url, headers: o.gateway.headers } } : {},
      strictMcpConfig: true,
      allowedTools: (o.gateway?.allowedTools ?? []).map((t) => `mcp__${GATEWAY}__${t}`),
    },
  });
  // AgentSession은 모든 턴의 메시지를 하나의 이터레이터로 내보낸다. 턴 경계는 result 메시지.
  const it = session[Symbol.asyncIterator]();
  return {
    async *send(text) {
      try {
        session.send(text);
        for (;;) {
          const { value, done } = await it.next();
          if (done) return;
          const m = value as unknown as { type: string; message?: { content?: unknown } };
          if (m.type === "assistant" && Array.isArray(m.message?.content)) {
            for (const b of m.message.content as { type: string; text?: string; name?: string }[]) {
              if (b.type === "text" && b.text) yield { type: "text", text: b.text };
              if (b.type === "tool_use" && b.name) yield { type: "tool", name: b.name, status: "started" };
            }
          } else if (m.type === "result") {
            yield { type: "done" };
            return;
          }
        }
      } catch (e) {
        yield toErrorEvent(e);
      }
    },
    interrupt: () => session.interrupt(),
    close: async () => session.close(),
  };
}

function openCodex(o: OpenSessionOptions): ChatSession {
  try {
    const provider = createProvider("codex");
    if (!isSessionProvider(provider)) return refused("codex가 세션을 지원하지 않습니다");
    const spec: McpServerSpec | undefined = o.gateway && {
      url: o.gateway.url,
      headers: o.gateway.headers,
      allowedTools: o.gateway.allowedTools,
    };
    // isolated: 사용자의 기존 MCP 서버(토스 직접 등록 포함)를 이 스레드에서 끈다.
    const s = provider.openSession({
      cwd: o.cwd,
      parity: "isolated",
      mcpServers: spec ? { [GATEWAY]: spec } : {},
      permissions: { decide: async (req) => ((await o.askPermission(req)) ? "allow" : "deny") },
    });
    return {
      async *send(text) {
        try {
          for await (const ev of s.send(text)) {
            if (ev.type === "text") yield { type: "text", text: ev.text };
            else if (ev.type === "tool_call" && ev.status !== "updated") {
              yield { type: "tool", name: ev.name, status: ev.status };
            } else if (ev.type === "done") yield { type: "done" };
          }
        } catch (e) {
          yield toErrorEvent(e);
        }
      },
      interrupt: () => s.interrupt(),
      close: () => s.close(),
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
