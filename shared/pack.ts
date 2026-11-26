// 팩 매니페스트 타입. 서버(zod 검증)와 웹이 공유한다.
export type ToolGrade = "read" | "prepare" | "commit";

export type CustomPermission = "workspace.read" | "skill.run" | "chat.open";

export type Widget =
  | { type: "markdown"; source: string }
  | { type: "table"; source: string; table?: string }
  | { type: "metric"; source: string; key: string }
  | { type: "chart"; source: string; x: string; y: string }
  | { type: "approvals" }
  | { type: "files"; dir: string }
  | { type: "chat" }
  | { type: "custom"; entry: string; permissions: CustomPermission[] };

export interface PackMcp {
  command: string;
  args: string[];
  env?: string[];
  tools: Record<string, ToolGrade>;
}

export interface PackManifest {
  id: string;
  name: string;
  description: string;
  theme?: { accent: string };
  onboarding: ("harness" | "workspace" | "secrets")[];
  secrets?: string[];
  /** 팩 디렉터리 기준 상대 경로. 새 워크스페이스 생성 시 복사된다. */
  templates?: string[];
  tabs: { id: string; title: string; widgets: Widget[] }[];
  summary: { label: string; source: string; key: string }[];
  mcp?: Record<string, PackMcp>;
  guard?: string;
}

export interface LoadedPack {
  manifest: PackManifest;
  dir: string;
}
