// 사용자가 Claude Code에 직접 등록한 MCP 서버 중 설정에서 고른 것. 고른 이름만 저장하고, 서버 설정(주소·명령·환경 변수)은
// 그때그때 Claude의 설정 파일에서 읽는다. 설정에는 비밀값이 있을 수 있어 화면에는 이름만 보낸다.
import { readFileSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import type { McpServerConfig } from "@anthropic-ai/claude-agent-sdk";
import type { UserMcpServer } from "../shared/protocol";

const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const readJson = (file: string): unknown => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return undefined;
  }
};
/** `claude mcp add -s user`로 등록한 서버가 있는 파일. */
export const claudeConfigFile = (env: NodeJS.ProcessEnv = process.env) => path.join(env.CLAUDE_CONFIG_DIR || homedir(), ".claude.json");

export class UserMcpStore {
  constructor(private file: string, private claudeFile: string = claudeConfigFile()) {}

  private registered(): [string, McpServerConfig][] {
    const d = readJson(this.claudeFile);
    const servers = object(d) && object(d.mcpServers) ? d.mcpServers : {};
    return Object.entries(servers).filter((e): e is [string, McpServerConfig] => object(e[1]));
  }
  private chosen(): Set<string> {
    const d = readJson(this.file);
    return new Set(object(d) && Array.isArray(d.names) ? d.names.filter((n) => typeof n === "string") : []);
  }
  list(): UserMcpServer[] {
    const on = this.chosen();
    return this.registered().map(([name]) => ({ name, on: on.has(name) }));
  }
  /** 고른 서버의 설정. 없으면 빈 객체. */
  selected(): Record<string, McpServerConfig> {
    const on = this.chosen();
    return Object.fromEntries(this.registered().filter(([name]) => on.has(name)));
  }
  /** 등록돼 있는 이름만 저장한다. */
  async set(names: unknown): Promise<void> {
    if (!Array.isArray(names) || names.some((n) => typeof n !== "string")) throw new Error("MCP 서버 이름 목록이 아닙니다");
    const known = new Set(this.registered().map(([name]) => name));
    await mkdir(path.dirname(this.file), { recursive: true });
    await writeFile(`${this.file}.tmp`, JSON.stringify({ names: [...new Set(names as string[])].filter((n) => known.has(n)) }), { mode: 0o600 });
    await rename(`${this.file}.tmp`, this.file);
  }
}
