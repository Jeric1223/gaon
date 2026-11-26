import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema, type CallToolResult, type Tool } from "@modelcontextprotocol/sdk/types.js";
import type { PackManifest, ToolGrade } from "../../shared/pack";
import type { ApprovalQueue } from "../approvals/queue";
import type { CommitRequest, Read } from "../guards";
import { connectUpstream, type SecretStore, type Upstream } from "./upstream";

export type { SecretStore } from "./upstream";

export interface GatewayInfo {
  url: string;
  headers: Record<string, string>;
  allowedTools: string[];
  commitExec: (req: CommitRequest) => Promise<unknown>;
  /** read 등급 도구만 서버가 직접 호출한다(결과는 JSON). 가드의 금액 환산·제출 전 재조회용. */
  read: Read;
  close(): Promise<void>;
}

interface Opts {
  mcp: NonNullable<PackManifest["mcp"]>;
  secrets: SecretStore;
  queue: ApprovalQueue;
  /** 업스트림 프로세스에 추가로 넘길 환경변수(테스트용). */
  env?: Record<string, string>;
  /** prepare 호출 → 승인 요청 변환. 기본값은 금액을 알 수 없어 NaN(가드가 거부, fail closed). */
  toRequest?: (tool: string, args: Record<string, unknown>, preview: unknown, read: Read) => CommitRequest | Promise<CommitRequest>;
}

interface Entry {
  upstream: Upstream;
  grade: ToolGrade;
  tool: Tool;
}

const err = (message: string): CallToolResult => ({ isError: true, content: [{ type: "text", text: message }] });
const textOf = (r: CallToolResult): string => r.content.map((c) => (c.type === "text" ? c.text : "")).join("");

function bearerOk(req: IncomingMessage, token: string): boolean {
  const given = Buffer.from(req.headers.authorization ?? "");
  const want = Buffer.from(`Bearer ${token}`);
  return given.length === want.length && timingSafeEqual(given, want);
}

export async function startGateway(opts: Opts): Promise<GatewayInfo> {
  const upstreams: Upstream[] = [];
  const entries = new Map<string, Entry>();
  /** 업스트림별 commit 도구 이름(선언 기준) */
  const commitTool = new Map<Upstream, string>();

  for (const spec of Object.values(opts.mcp)) {
    const upstream = await connectUpstream(spec, opts.secrets, opts.env);
    upstreams.push(upstream);
    for (const [name, grade] of Object.entries(spec.tools)) if (grade === "commit") commitTool.set(upstream, name);
    // 선언된 등급이 있는 도구만 등록한다. 무등급 도구는 존재하지 않는 것으로 취급.
    for (const tool of upstream.tools) {
      const grade = spec.tools[tool.name];
      if (grade) entries.set(tool.name, { upstream, grade, tool });
    }
  }

  const exposed = [...entries.values()].filter((e) => e.grade !== "commit");
  const allowedTools = exposed.map((e) => e.tool.name);

  const read: Read = async (name, args) => {
    const entry = entries.get(name);
    if (!entry || entry.grade !== "read") throw new Error(`read 등급 도구가 아닙니다: ${name}`);
    const r = await entry.upstream.callTool(name, args);
    if (r.isError) throw new Error(`read 실패(${name}): ${textOf(r)}`);
    return JSON.parse(textOf(r));
  };

  async function toRequest(tool: string, args: Record<string, unknown>, preview: unknown): Promise<CommitRequest> {
    if (opts.toRequest) return opts.toRequest(tool, args, preview, read);
    return { tool, args, symbol: typeof args.symbol === "string" ? args.symbol : undefined, amountKrw: NaN };
  }

  async function handleCall(name: string, args: Record<string, unknown>): Promise<CallToolResult> {
    const entry = entries.get(name);
    if (!entry || entry.grade === "commit") return err(`허용되지 않은 도구: ${name}`);
    if (entry.grade === "read") return entry.upstream.callTool(name, args);
    // prepare: 미리보기만 받아 승인 큐에 올린다. 업스트림 토큰은 에이전트에 전달하지 않는다.
    const prepared = await entry.upstream.callTool(name, args);
    if (prepared.isError) return prepared;
    let preview: unknown = textOf(prepared);
    try {
      preview = JSON.parse(textOf(prepared));
    } catch {
      // 텍스트 그대로 둔다
    }
    const approval = opts.queue.add(await toRequest(name, args, preview), preview);
    return { content: [{ type: "text", text: `승인 대기열에 등록됨 (id: ${approval.id}). 사용자가 앱에서 승인하기 전에는 주문되지 않습니다.` }] };
  }

  async function commitExec(req: CommitRequest): Promise<unknown> {
    const entry = entries.get(req.tool);
    if (!entry || entry.grade !== "prepare") throw new Error(`prepare 등급 도구가 아닙니다: ${req.tool}`);
    const submit = commitTool.get(entry.upstream);
    if (!submit) throw new Error("이 업스트림에는 commit 도구가 선언되지 않았습니다");
    // 업스트림 토큰은 프로세스 메모리에 60초만 있으므로, 제출 직전에 같은 프로세스에서 다시 prepare한다.
    const prepared = await entry.upstream.callTool(req.tool, req.args);
    if (prepared.isError) throw new Error(`prepare 실패: ${textOf(prepared)}`);
    let token: unknown;
    try {
      token = (JSON.parse(textOf(prepared)) as { confirmationToken?: unknown }).confirmationToken;
    } catch {
      token = undefined;
    }
    if (typeof token !== "string") throw new Error("prepare 응답에서 confirmationToken을 찾지 못했습니다");
    const submitted = await entry.upstream.callTool(submit, { confirmationToken: token, userConfirmed: true });
    if (submitted.isError) throw new Error(`submit 실패: ${textOf(submitted)}`);
    return submitted.content;
  }

  const token = randomBytes(32).toString("hex");

  function buildServer(): Server {
    const s = new Server({ name: "gateway", version: "0.1.0" }, { capabilities: { tools: {} } });
    s.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: exposed.map((e) => e.tool) }));
    s.setRequestHandler(CallToolRequestSchema, async (r) => handleCall(r.params.name, (r.params.arguments ?? {}) as Record<string, unknown>));
    return s;
  }

  const http = createServer(async (req, res) => {
    if (!bearerOk(req, token)) return void res.writeHead(401).end();
    if (req.url !== "/mcp" || req.method !== "POST") return void res.writeHead(405).end();
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    let body: unknown;
    try {
      body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      return void res.writeHead(400).end();
    }
    // 요청마다 독립된 stateless 서버/트랜스포트
    const server = buildServer();
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on("close", () => void transport.close().then(() => server.close()));
    await server.connect(transport);
    await transport.handleRequest(req, res, body);
  });
  await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
  const port = (http.address() as AddressInfo).port;

  return {
    url: `http://127.0.0.1:${port}/mcp`,
    headers: { Authorization: `Bearer ${token}` },
    allowedTools,
    commitExec,
    read,
    close: async () => {
      await new Promise<void>((resolve) => {
        http.close(() => resolve());
        http.closeAllConnections();
      });
      await Promise.all(upstreams.map((u) => u.close()));
    },
  };
}
