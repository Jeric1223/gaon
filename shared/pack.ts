// 팩 매니페스트 타입. 서버(zod 검증)와 웹이 공유한다.
export type ToolGrade = "read" | "prepare" | "commit";

export type CustomPermission = "workspace.read" | "tool.read" | "skill.run" | "chat.open";

export type Widget =
  | { type: "markdown"; source: string }
  | { type: "table"; source: string; table?: string }
  | { type: "metric"; source: string; key: string }
  | { type: "chart"; source: string; x: string; y: string }
  | { type: "approvals" }
  | { type: "files"; dir: string }
  | { type: "chat" }
  /** tools: tool.read로 부를 수 있는 도구 이름(팩 mcp에서 read 등급이어야 서버가 호출한다). */
  | { type: "custom"; entry: string; permissions: CustomPermission[]; tools?: string[] };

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
  records?: PackRecord[];
}

/** 정해진 주기로 read 도구를 불러 .gaon/records/<name>.csv에 한 줄씩 덧붙인다. */
export interface PackRecord {
  name: string;
  tool: string;
  args?: Record<string, unknown>;
  /** "5m"·"1h"·"1d"처럼 숫자+단위, 5분 이상 */
  every: string;
  /** every가 "1d"일 때만, 로컬 "HH:MM" */
  at?: string;
  /** 열 이름 → 결과 JSON의 점 경로 */
  pick: Record<string, string>;
}

export interface LoadedPack {
  manifest: PackManifest;
  dir: string;
}
