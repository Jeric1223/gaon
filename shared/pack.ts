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
  /** 앱 안 브라우저(Electron webview). url의 출처는 팩 network에 허용돼 있어야 한다. */
  | { type: "browser"; url: string }
  /** 워크스페이스 폴더에서 연 빈 셸을 count개(기본 1) 격자로 띄운다. 명령은 받지 않는다(사용자가 직접 친다). */
  | { type: "terminal"; count?: number }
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
  /** 비밀값 입력 화면의 안내. 키는 secrets의 이름. 승인 대상이 아니다. */
  secretHelp?: Record<string, { label: string; hint?: string; url?: string }>;
  /** 팩 디렉터리 기준 상대 경로. 새 워크스페이스 생성 시 복사된다. */
  templates?: string[];
  /** columns: 위젯을 나란히 놓을 열 수(기본 1, 세로로 쌓음). */
  tabs: { id: string; title: string; columns?: number; widgets: Widget[] }[];
  summary: { label: string; source: string; key: string }[];
  mcp?: Record<string, PackMcp>;
  guard?: string;
  /** 위젯 iframe이 닿을 수 있는 외부 서버. "any"는 https 전체, 배열은 https 출처 목록. 없으면 막힌다. 승인 대상이다. */
  network?: "any" | string[];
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

/** url이 https이고 출처가 network("any" 또는 https 출처 목록, `*.`는 하위 도메인만)에 허용되면 true. */
export function networkAllows(network: PackManifest["network"], url: string): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol !== "https:") return false;
  if (network === "any") return true;
  return (network ?? []).some((o) => {
    const host = new URL(o.replace("*.", "")).host;
    return o.includes("*.") ? u.host.endsWith(`.${host}`) : u.host === host;
  });
}
