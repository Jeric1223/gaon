// 서버 ↔ 웹 와이어 계약. 이후 Task가 케이스를 추가한다.
import type { PackConfirmation, SkillDraft } from "./maker";
import type { PackManifest } from "./pack";

/** 팩 변경 중 승인이 필요한 부분. 있는 키만 바뀌었다. */
/** 승인이 필요한 항목별 이전 값과 새 값(비밀값은 이름만 있다). widgets는 tool.read 위젯의 도구 목록이다. */
export type PackDiff = Partial<Record<"id" | "mcp" | "guard" | "secrets" | "widgets" | "records", { before: unknown; after: unknown }>>;

export interface HarnessInfo {
  id: string;
  label: string;
  installed: boolean;
  loginCommand: string;
  installHint: string;
}

/** 컴포저의 모델 선택지. efforts가 비면 추론 강도를 고를 수 없는 모델. */
export interface ModelOption {
  id: string;
  label: string;
  efforts: string[];
  defaultEffort?: string;
}
export type PermissionMode = "default" | "acceptEdits" | "plan" | "bypassPermissions";
/** 채팅의 세션 설정. 생략한 값은 하네스 기본값. 다음 턴부터 적용된다. */
export interface ChatSettings {
  model?: string;
  effort?: string;
  permissionMode?: PermissionMode;
}

/** 요금제 사용률(0~100)과 각 창의 리셋 시각(epoch ms). 모르는 값은 생략. */
export interface UsageLimits {
  fiveHour?: number;
  weekly?: number;
  /** 모델 한정 주간 창(요금제에 따라 "Opus" 등). */
  scoped?: { label: string; percent: number };
  resets?: { fiveHour?: number; weekly?: number; scoped?: number };
}

export type ChatEvent =
  | { type: "text"; text: string }
  /** id가 있으면 같은 id의 started와 completed/failed가 짝이다. 완료 이벤트의 name은 비어 있을 수 있다. */
  | { type: "tool"; id?: string; name: string; status: "started" | "completed" | "failed"; input?: unknown }
  /** 턴이 끝날 때 지금 대화가 차지한 토큰. window를 모르면 생략. */
  | { type: "context"; tokens: number; window?: number }
  /** sessionId: 다시 연결했을 때 이 대화를 이어 열 하네스 세션 id. */
  | { type: "done"; sessionId?: string }
  | { type: "error"; kind: "needs-login" | "not-installed" | "limit" | "refused" | "failed"; message: string };

/** 지난 대화 기록 한 줄. 사용자 글이거나 채팅 이벤트. */
export type TranscriptItem = { type: "user"; text: string } | ChatEvent;
/** 이어 열 수 있는 지난 세션. updatedAt은 epoch ms. */
export interface SessionSummary {
  id: string;
  title: string;
  updatedAt: number;
}

/** 컴포저 / 메뉴 항목. harness = Claude Code가 직접 처리, skill = .claude/skills, custom = .claude/commands. */
export interface CommandInfo {
  name: string;
  kind: "harness" | "skill" | "custom";
  description?: string;
}

/** 메시지에 붙인 이미지. data는 base64(데이터 URL 머리 없이). */
export interface ChatImage {
  data: string;
  mediaType: string;
}

/** diff 한 줄. 참고: ruri(MIT) shared/protocol.ts의 같은 이름 타입과 구조가 같다. */
export interface DiffLine {
  kind: "add" | "del" | "ctx";
  text: string;
}
/** 바뀐 줄과 앞뒤 문맥. oldStart/newStart는 1부터(git의 @@ 머리). */
export interface DiffHunk {
  oldStart: number;
  newStart: number;
  lines: DiffLine[];
}
export interface FileDiff {
  /** 저장소 루트 기준 경로. */
  path: string;
  added: number;
  removed: number;
  hunks: DiffHunk[];
  /** 새로 생긴 파일. */
  created?: boolean;
  /** 너무 길어 뒷부분을 잘랐다. */
  truncated?: boolean;
}
/** 워크스페이스가 속한 git 저장소의 상태. files의 xy는 git status --porcelain의 두 글자(예: " M", "??"). */
export interface GitStatus {
  branch: string;
  upstream?: string;
  ahead: number;
  behind: number;
  files: { path: string; xy: string }[];
  /** 파일이 너무 많아 목록을 잘랐다. */
  truncated?: boolean;
}

/** 파일 뷰어 내용. size는 파일 전체 바이트. 텍스트가 길면 앞부분만(truncated), 이미지는 base64. */
export type FileView =
  | { kind: "text"; text: string; size: number; truncated?: boolean }
  | { kind: "image"; mediaType: string; data: string; size: number }
  | { kind: "binary"; size: number };

export interface PackSummary {
  id: string;
  name: string;
  description: string;
}

/** 웹에 보여 주는 승인 항목. 서버의 Approval과 구조가 같다. */
export interface ApprovalView {
  id: string;
  request: { tool: string; args: Record<string, unknown>; symbol?: string; amountKrw: number };
  preview: unknown;
  status: "pending" | "submitting" | "done" | "rejected" | "failed";
  reasons?: string[];
}

export type SourceData =
  | { kind: "md"; text: string }
  | { kind: "table"; rows: Record<string, string>[]; reason?: string }
  | { kind: "csv"; rows: Record<string, string>[] }
  | { kind: "json"; value: unknown };

export type ClientMsg =
  | { type: "ping" }
  | { type: "data.get"; source: string; workspaceId?: string }
  | { type: "files.list"; dir: string; workspaceId?: string }
  /** 폴더 선택창용. path 생략 = 홈. 워크스페이스와 무관한 절대 경로를 탐색한다. */
  | { type: "fs.list"; path?: string }
  /** entry는 워크스페이스에 붙은 팩 폴더(.gaon/pack) 기준. */
  | { type: "entry.get"; entry: string; workspaceId?: string }
  /** custom 위젯이 팩 MCP의 read 등급 도구를 조회한다. 서버가 등급과 위젯별 10초 간격을 검사한다. */
  | { type: "tool.read"; workspaceId: string; requestId: string; widget: string; name: string; args?: Record<string, unknown> }
  | { type: "approval.list" }
  | { type: "approval.open"; id: string }
  | { type: "approval.approve"; id: string; nonce: string }
  | { type: "approval.reject"; id: string }
  | { type: "skill.save"; draft: SkillDraft; workspaceId?: string }
  | { type: "pack.write"; draft: PackManifest; confirmed: PackConfirmation }
  /** 팩을 워크스페이스에 붙인다(.gaon/pack/에 사본). 그 워크스페이스의 열린 채팅은 닫힌다. */
  | { type: "pack.attach"; workspaceId: string; packId: string }
  /** 이름만 정한 빈 팩을 만들어 붙인다. 이후 채팅으로 .gaon/pack/을 고쳐 채운다. */
  | { type: "pack.create"; workspaceId: string; name: string }
  /** 보류 중인 팩 변경(pack.confirm)을 승인해 반영한다. 그 워크스페이스의 열린 채팅은 닫힌다. */
  /** fingerprint: 사용자가 확인 창에서 본 변경(pack.confirm)의 지문. 그 뒤에 또 바뀌었으면 거부한다. */
  | { type: "pack.trust"; workspaceId: string; fingerprint: string }
  /** dir 생략 = 기본 폴더(없으면 만든다). 앱을 켜자마자 폴더를 묻지 않고 시작하기 위한 것. */
  | { type: "workspace.open"; dir?: string }
  | { type: "workspace.create"; dir: string; packId: string }
  | { type: "workspace.close"; workspaceId: string }
  | { type: "secret.set"; name: string; value: string; workspaceId?: string }
  /** workspaceId 생략 = 마지막으로 연 워크스페이스, chatId 생략 = "main". */
  /** resume: 이어 열 지난 세션 id(history의 SessionSummary.id). */
  | { type: "chat.open"; harness: string; workspaceId?: string; chatId?: string; resume?: string }
  /** images: Claude 채팅만 받는다. */
  | { type: "chat.send"; text: string; images?: ChatImage[]; workspaceId?: string; chatId?: string }
  | { type: "chat.interrupt"; workspaceId?: string; chatId?: string }
  | { type: "chat.close"; workspaceId?: string; chatId?: string }
  /** settings는 원하는 전체 설정(부분 갱신 아님). */
  | { type: "chat.configure"; settings: ChatSettings; workspaceId?: string; chatId?: string }
  /** answers: AskUserQuestion 같은 질문 도구에 대한 답(질문 → 고른 라벨). */
  | { type: "permission.answer"; id: string; allow: boolean; answers?: Record<string, string> }
  /** termId는 웹이 정한다. 이미 떠 있는 셸이면 크기만 맞추고 지난 출력을 replay로 돌려준다. */
  | { type: "term.open"; termId: string; workspaceId: string; cols: number; rows: number }
  | { type: "term.input"; termId: string; data: string }
  | { type: "term.resize"; termId: string; cols: number; rows: number }
  | { type: "term.close"; termId: string }
  /** Claude 요금제 사용량 조회. 서버가 조회 간격을 제한하므로 자주 보내도 된다. */
  | { type: "usage.get" }
  /** 워크스페이스 폴더의 지난 Claude 세션 목록. */
  | { type: "history.list"; workspaceId: string }
  | { type: "commands.list"; workspaceId: string }
  | { type: "git.status"; workspaceId: string }
  /** path: 저장소 루트 기준(GitStatus.files의 path). */
  | { type: "git.diff"; workspaceId: string; path: string }
  /** 파일 탐색기. dir·path는 워크스페이스 기준("" = 루트, 폴더는 끝에 "/"). */
  | { type: "tree.list"; workspaceId: string; dir: string }
  | { type: "file.view"; workspaceId: string; path: string }
  /** ⌘P 빠른 열기용 전체 파일 목록. */
  | { type: "files.all"; workspaceId: string };

export type ServerMsg =
  | { type: "hello"; version: 1 }
  | { type: "packs"; list: PackSummary[] }
  | { type: "harnesses"; list: HarnessInfo[] }
  /**
   * 워크스페이스에 붙은 팩. 열거나 붙였을 때, 팩 파일이 바뀌어 반영했을 때 보낸다.
   * error = pack.json을 읽지 못함(manifest는 이전 정상본). reset = 서버가 그 워크스페이스의 채팅을 닫았음.
   */
  | { type: "pack"; workspaceId: string; manifest: PackManifest | null; error?: string; reset?: true }
  /** 승인이 필요한 팩 변경을 보류했다. diff = 이전 승인본과 다른 부분. */
  | { type: "pack.confirm"; workspaceId: string; fingerprint: string; diff: PackDiff }
  /** workspaceId는 서버가 정한 식별자(열린 폴더의 실경로). 이후 메시지가 이 값을 돌려준다. */
  | { type: "workspace.ready"; dir: string; workspaceId: string }
  | { type: "workspace.closed"; workspaceId: string }
  /** 저장된 비밀 이름 목록. 값은 절대 보내지 않는다. */
  | { type: "secrets"; workspaceId: string; names: string[] }
  /** data null = 파일 없음, error = 읽기 실패(워크스페이스 밖 등) */
  | { type: "data.result"; source: string; data: SourceData | null; error?: string }
  /** custom 위젯 entry HTML(팩 폴더 안). error가 있으면 html 없음 */
  | { type: "entry.result"; workspaceId: string; entry: string; html?: string; error?: string }
  | { type: "tool.result"; requestId: string; result?: unknown; error?: string }
  | { type: "approval.list"; items: ApprovalView[] }
  /** 상태가 바뀌거나 새로 생긴 승인 항목 하나 */
  | { type: "approval.update"; approval: ApprovalView }
  /** 대화상자를 열 때마다 새 nonce. approve에 그대로 돌려줘야 한다 */
  | { type: "approval.opened"; id: string; nonce: string; approval: ApprovalView; weekSpentKrw: number }
  | { type: "files.result"; dir: string; names: string[]; error?: string }
  /** 폴더 선택창 결과. entries는 하위 폴더만. */
  | { type: "fs.result"; path: string; parent: string | null; entries: { name: string; kind: "dir" }[]; error?: string }
  /** 에이전트 응답에서 뽑은 제안. 사용자가 수락하면 마법사가 이 값으로 채워진다 */
  | { type: "maker.suggest"; skill?: SkillDraft; pack?: PackManifest }
  | { type: "skill.saved"; name: string }
  | { type: "pack.written"; id: string }
  | { type: "chat.ready"; workspaceId: string; chatId: string }
  | { type: "chat.event"; workspaceId: string; chatId: string; event: ChatEvent }
  /** chat.ready 뒤에 보낸다. permissionModes가 비면 권한 모드를 고를 수 없는 하네스. */
  | { type: "chat.options"; workspaceId: string; chatId: string; models: ModelOption[]; permissionModes: PermissionMode[] }
  | { type: "permission.request"; workspaceId: string; chatId: string; id: string; tool: string; server?: string; input?: unknown }
  /** replay = 다시 붙은 화면에 보내는 지난 출력 전체(화면을 비우고 그린다). */
  | { type: "term.data"; termId: string; data: string; replay?: true }
  /** 셸이 스스로 끝났다(exit, ^D). */
  | { type: "term.exit"; termId: string }
  /** usage.get 응답. 로그인 전·API 키 사용이라 조회할 수 없으면 보내지 않는다. */
  | { type: "usage"; claude: UsageLimits }
  | { type: "history"; workspaceId: string; sessions: SessionSummary[] }
  /** resume으로 연 채팅의 지난 대화. chat.ready 전에 보낸다. */
  | { type: "chat.transcript"; workspaceId: string; chatId: string; items: TranscriptItem[] }
  | { type: "commands"; workspaceId: string; list: CommandInfo[] }
  /** status null = git 저장소가 아니다. */
  | { type: "git"; workspaceId: string; status: GitStatus | null }
  /** diff null = 바뀐 게 없거나 바이너리. */
  | { type: "git.diff"; workspaceId: string; path: string; diff: FileDiff | null }
  /** names: 폴더(끝에 "/") 먼저. error가 있으면 names는 []. */
  | { type: "tree"; workspaceId: string; dir: string; names: string[]; error?: string }
  /** error가 있으면 view 없음. */
  | { type: "file.view"; workspaceId: string; path: string; view?: FileView; error?: string }
  /** truncated: 파일이 많아 앞부분만(얕은 폴더 먼저). */
  | { type: "files.all"; workspaceId: string; paths: string[]; truncated?: true }
  | { type: "error"; message: string };
