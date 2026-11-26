import type { CustomPermission } from "../../../shared/pack";
import { BRIDGE_METHODS, type BridgeReply } from "../../../shared/bridge";

export interface BridgeHost {
  read(path: string): Promise<unknown>;
  tool(name: string, args: Record<string, unknown>): Promise<unknown>;
  runSkill(name: string): Promise<void>;
  openChat(): void;
}

const fail = (id: string, error: string): BridgeReply => ({ id, ok: false, error });

// 서버(Workspace)도 경로를 막지만, iframe이 보낸 입력은 쉘 경계에서 한 번 더 거른다.
const unsafePath = (p: string) => p === "" || p.startsWith("/") || p.includes("\\") || p.split("/").includes("..");

/** tools: 위젯이 매니페스트에 선언한 도구 이름. 등급(read만 허용)은 서버가 다시 검사한다. */
export function createBridgeHandler(grants: CustomPermission[], host: BridgeHost, tools: string[] = []): (msg: unknown) => Promise<BridgeReply> {
  return async (msg) => {
    if (typeof msg !== "object" || msg === null || Array.isArray(msg)) return fail("", "malformed message");
    const m = msg as Record<string, unknown>;
    if (typeof m.id !== "string" || typeof m.method !== "string") return fail(typeof m.id === "string" ? m.id : "", "malformed message");
    const { id, method } = m;
    if (!(BRIDGE_METHODS as readonly string[]).includes(method)) return fail(id, "unknown method");
    if (!grants.includes(method as CustomPermission)) return fail(id, `permission denied: ${method}`);
    try {
      switch (method) {
        case "workspace.read":
          if (typeof m.path !== "string") return fail(id, "malformed message");
          if (unsafePath(m.path)) return fail(id, "path outside workspace");
          return { id, ok: true, result: await host.read(m.path) };
        case "tool.read": {
          if (typeof m.name !== "string") return fail(id, "malformed message");
          if (!tools.includes(m.name)) return fail(id, `permission denied: ${m.name}`);
          const args = typeof m.args === "object" && m.args !== null && !Array.isArray(m.args) ? (m.args as Record<string, unknown>) : {};
          return { id, ok: true, result: await host.tool(m.name, args) };
        }
        case "skill.run":
          if (typeof m.name !== "string") return fail(id, "malformed message");
          await host.runSkill(m.name);
          return { id, ok: true };
        default:
          host.openChat();
          return { id, ok: true };
      }
    } catch (e) {
      return fail(id, e instanceof Error ? e.message : String(e));
    }
  };
}
