import type { CustomPermission } from "./pack";

/** custom 위젯(iframe) → 쉘. v1은 읽기 범위뿐이며 approve·commit 계열 method는 존재하지 않는다. */
export type BridgeRequest =
  | { id: string; method: "workspace.read"; path: string }
  | { id: string; method: "tool.read"; name: string; args?: Record<string, unknown> }
  | { id: string; method: "skill.run"; name: string }
  | { id: string; method: "chat.open" };

export type BridgeReply = { id: string; ok: true; result?: unknown } | { id: string; ok: false; error: string };

export const BRIDGE_METHODS: readonly CustomPermission[] = ["workspace.read", "tool.read", "skill.run", "chat.open"];
