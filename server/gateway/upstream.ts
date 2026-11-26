import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { getDefaultEnvironment, StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { CallToolResult, Tool } from "@modelcontextprotocol/sdk/types.js";
import type { PackMcp } from "../../shared/pack";

export interface SecretStore {
  get(name: string): Promise<string | undefined>;
  set(name: string, v: string): Promise<void>;
}

export interface Upstream {
  tools: Tool[];
  callTool(name: string, args: Record<string, unknown>): Promise<CallToolResult>;
  close(): Promise<void>;
}

/** 팩이 선언한 stdio MCP를 띄운다. 비밀은 환경변수로만 자식 프로세스에 전달한다. */
export async function connectUpstream(spec: PackMcp, secrets: SecretStore, extraEnv: Record<string, string> = {}): Promise<Upstream> {
  const env: Record<string, string> = { ...getDefaultEnvironment(), ...extraEnv };
  for (const name of spec.env ?? []) {
    const v = await secrets.get(name);
    if (v !== undefined) env[name] = v;
  }
  const client = new Client({ name: "gateway", version: "0.1.0" });
  await client.connect(new StdioClientTransport({ command: spec.command, args: spec.args, env }));
  const { tools } = await client.listTools();
  return {
    tools,
    callTool: async (name, args) => (await client.callTool({ name, arguments: args })) as CallToolResult,
    close: () => client.close(),
  };
}
