// 서버 ↔ 웹 와이어 계약. 이후 Task가 케이스를 추가한다.
import type { PackConfirmation, SkillDraft } from "./maker";
import type { PackManifest } from "./pack";
import type { DbKind } from "./sql";

/** 팩 변경 중 승인이 필요한 부분. 있는 키만 바뀌었다. */
/** 승인이 필요한 항목별 이전 값과 새 값(비밀값은 이름만 있다). widgets는 tool.read 위젯의 도구 목록이다. */
export type PackDiff = Partial<Record<"id" | "mcp" | "guard" | "secrets" | "network" | "widgets" | "records", { before: unknown; after: unknown }>>;

/** 이슈 칸반의 카드(gh issue list). 제목·라벨은 남이 쓴 글이라 글자로만 보인다. */
export interface IssueCard {
  number: number;
  title: string;
  state: "open" | "closed";
  labels: string[];
  assignees: string[];
  url: string;
}

export type BotPlatform = "telegram" | "slack" | "discord";
/** 봇 연결 상태. 토큰 자체는 싣지 않는다. */
export interface BotStatus {
  platform: BotPlatform;
  running: boolean;
  hasToken: boolean;
  channel?: string;
  allowUser?: string;
  error?: string;
}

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

/** 터미널 탭에서 돌릴 Claude Code. settings는 시작 옵션(--model 등)으로 넘긴다. */
export interface TermAgent {
  session?: string;
  settings?: ChatSettings;
  /** 채팅 탭을 터미널로 보는 경우. 서버가 그 채팅을 닫고 같은 폴더(worktree면 그 안)에서 띄운다. */
  chat?: { chatId: string; worktree?: string };
}

/** 요금제 사용률(0~100)과 각 창의 리셋 시각(epoch ms). 모르는 값은 생략. */
export interface UsageLimits {
  fiveHour?: number;
  weekly?: number;
  /** 모델 한정 주간 창(요금제에 따라 "Opus" 등). */
  scoped?: { label: string; percent: number };
  resets?: { fiveHour?: number; weekly?: number; scoped?: number };
}

/** iTerm2 기본 프로필에서 가져온 터미널 모양. theme 키는 xterm ITheme 이름(background, red, brightBlue …)을 그대로 쓴다. */
export interface TermProfile {
  fontFamily?: string;
  fontSize?: number;
  theme: Record<string, string>;
}

export type ChatEvent =
  | { type: "text"; text: string }
  /** 이번 턴에 보낸 내 메시지의 uuid. 파일을 이 메시지 전으로 되돌릴 때 쓴다(Claude). */
  | { type: "checkpoint"; uuid: string }
  /** id가 있으면 같은 id의 started와 completed/failed가 짝이다. 완료 이벤트의 name은 비어 있을 수 있다. */
  | { type: "tool"; id?: string; name: string; status: "started" | "completed" | "failed"; input?: unknown; /** 끝난 도구의 결과(앞부분). 서버가 기록에만 두고, 화면이 chat.tool로 물을 때만 보낸다. */ output?: string; /** DB 도구의 접속 이름·행 수·시간(맥 화면에만). */ db?: DbToolInfo }
  /** 서브에이전트(Task/Agent 도구) 안에서 부른 도구. parent는 그 Task 도구의 id. */
  | { type: "subtool"; parent: string; name: string; input?: unknown }
  /** 턴이 끝날 때 지금 대화가 차지한 토큰. window를 모르면 생략. */
  | { type: "context"; tokens: number; window?: number }
  /** sessionId: 다시 연결했을 때 이 대화를 이어 열 하네스 세션 id. */
  | { type: "done"; sessionId?: string; costUsd?: number }
  /** 실패한 턴. 턴이 끝까지 돌았으면 done처럼 sessionId·costUsd를 싣는다. done은 따로 오지 않는다. */
  | { type: "error"; kind: "needs-login" | "not-installed" | "limit" | "refused" | "failed"; message: string; sessionId?: string; costUsd?: number };

/** preview: 실행하면 바뀔 것(changed: 앞서 보여 준 뒤 달라져 실행하지 않았다). files는 작업 폴더 기준 경로. */
export type RewindView =
  | { state: "preview"; files: string[]; insertions: number; deletions: number; changed?: true; /** 이 폴더에 터미널이 열려 있다(그 안의 작업은 막지 못한다). */ terminal?: true }
  | {
      state: "done";
      /** 되돌리지 못하고 건너뛴 파일 수. */
      skipped: number;
      /** 건너뛴 파일(작업 폴더 기준 경로). 개수만 알 때는 없다. */
      files?: string[];
      /** 하나도 되돌리지 못했다. */
      none?: true;
      /** 되돌린 뒤 남은 파일이 있는지 확인하지 못했다. */
      unchecked?: true;
    }
  | { state: "error"; message: string };

/** 지난 대화 기록 한 줄. 사용자 글이거나 채팅 이벤트. */
export type BoardColumn = "todo" | "scheduled" | "running" | "waiting" | "review" | "done";
export interface BoardPr {
  number: number;
  url: string;
  /** 체크가 없으면 없다. */
  ci?: "pass" | "fail" | "pending";
}
/** 보드의 "할 일": 적어 두기만 하고 아직 시작하지 않은 글. 목록의 순서가 곧 우선순위다. */
export interface Todo {
  id: string;
  workspaceId: string;
  text: string;
  createdAt: number;
}
/** 작업 보드의 카드. 할 일 하나, 목표 하나, 또는 아직 하위 목표가 없는 분업 하나. */
export interface BoardCard {
  id: string;
  goalId?: string;
  column: BoardColumn;
  workspaceId: string;
  chatId?: string;
  project: string;
  title: string;
  /** 지금 하는 일이나 멈춘 이유. */
  doing?: string;
  costUsd: number;
  costUnknown?: true;
  createdAt: number;
  updatedAt: number;
  /** 프로젝트 폴더가 없어졌다. */
  missing?: true;
  pr?: BoardPr;
  /** 목표 카드의 상태. 끌어서 할 수 있는 동작을 정한다. */
  status?: GoalStatus;
  /** 할 일 카드. */
  todo?: true;
  /** 분업의 하위 작업. 따로 다시 시작하지 않는다. */
  squad?: true;
  /** 새 목표로 시작할 수 있는 카드(할 일, 실패·중단)의 전체 글. */
  text?: string;
  /** 검토 카드에서 여는 비교·합치기 창. */
  review?: { kind: "chief"; target: string } | { kind: "squad"; squadId: string; task: SquadTask };
}

/** 실행 기록의 한 단계. 시각(ms)은 기록에 있을 때만 있다. */
export interface RunStep {
  kind: "user" | "text" | "tool";
  text?: string;
  /** 이하 도구만. */
  id?: string;
  name?: string;
  input?: unknown;
  at?: number;
  end?: number;
  /** 결과가 있다. 없으면 도는 중이거나 결과가 남지 않았다. */
  done?: true;
  failed?: true;
  /** 호출 없이 결과만 있다. */
  orphan?: true;
  /** 승인·질문 대기를 안다(wait가 없으면 기다리지 않은 것). 없으면 도구 시간에 섞였을 수 있다. */
  waitKnown?: true;
  wait?: { at: number; end?: number };
  file?: string;
  added?: number;
  removed?: number;
}
/** 채팅이면 하나, 이어달리기면 회차마다 하나. missing은 기록 파일이 없는 것. */
export interface RunSection {
  label?: string;
  missing?: true;
  steps: RunStep[];
}

export type TranscriptItem = { type: "user"; text: string; uuid?: string; /** 같이 보낸 사진 수. */ imageCount?: number } | ChatEvent;
/** 이어 열 수 있는 지난 세션. updatedAt은 epoch ms. */
export interface SessionSummary {
  id: string;
  title: string;
  updatedAt: number;
}
/** 내용 검색 결과. snippet은 처음 맞은 곳 앞뒤 글. */
export interface SessionHit extends SessionSummary {
  snippet: string;
}

/** 컴포저 / 메뉴 항목. gaon = 화면이 직접 처리, harness = Claude Code가 직접 처리, skill = .claude/skills, custom = .claude/commands. */
export interface CommandInfo {
  name: string;
  kind: "gaon" | "harness" | "skill" | "custom";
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
/** 바뀐 이미지의 앞뒤(base64). 새 파일은 before가, 지운 파일은 after가 없다. */
export interface ImageDiff {
  mediaType: string;
  before?: string;
  after?: string;
}

/** PR의 리뷰 코멘트 하나(남이 쓴 글). id는 이번 응답 안의 번호. */
export interface PrComment {
  id: number;
  kind: "line" | "review" | "comment";
  author: string;
  path?: string;
  line?: number;
  body: string;
  /** 본문이 길어 잘랐다. */
  clipped?: true;
}

/** 새 worktree를 쓸 수 있게 하는 준비. files는 워크스페이스 폴더 기준 상대 경로. */
/** 직접 고른 가지에서 준비를 실행하기 전에 보여 주는 내용. 승인은 이 내용에만 유효하다. */
export interface SetupAsk extends WorktreeSetup {
  id: string;
  branch: string;
  commit: string;
}
export interface WorktreeSetup {
  command: string;
  files: string[];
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
  /** 워크스페이스가 저장소의 하위 폴더일 때 그 위치("sub/"). files의 경로에서 이것을 떼면 워크스페이스 기준 경로. */
  prefix?: string;
}

/** 파일 뷰어 내용. size는 파일 전체 바이트. 텍스트가 길면 앞부분만(truncated), 이미지는 base64. readOnly는 저장할 수 없는 이유. */
export type FileView =
  | { kind: "text"; text: string; size: number; truncated?: boolean; readOnly?: string }
  | { kind: "image"; mediaType: string; data: string; size: number }
  /** PDF 원본(base64). 화면이 내장 PDF 뷰어로 그린다. */
  | { kind: "pdf"; data: string; size: number }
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

/** 맥 설정에 보이는 연결된 폰. 기기 키는 싣지 않는다. */
export interface PhoneDevice {
  id: string;
  name: string;
  terminal: boolean;
  /** 바뀐 파일과 diff를 볼 수 있는지. 없으면 꺼짐. */
  changes?: true;
  /** 권한 모드를 바꾸고 목표를 시작할 수 있는지. 없으면 꺼짐. */
  control?: true;
  /** 지금 소켓이 열려 있는지. */
  online: boolean;
}
export interface PhonePaired {
  pairId: string;
  name: string;
}

/** 폰이 받는 채팅 하나의 지금 상태. items = 지난 대화(사용자 글과 채팅 이벤트), pending = 답을 기다리는 권한 요청. */
export interface PhoneChat {
  chatId: string;
  /** 맥에서 붙인 이름, 없으면 첫 메시지의 첫 줄. 아직 말한 게 없으면 생략. */
  title?: string;
  /** 마지막으로 글이 오간 시각(epoch ms). 이어 연 지난 대화처럼 모르면 생략. */
  updatedAt?: number;
  /** 이 채팅의 에이전트와, 고른 모델·추론 강도(고르지 않았으면 생략). */
  harness?: string;
  model?: string;
  permissionMode?: PermissionMode;
  effort?: string;
  /** worktree에서 돈다. 바뀐 파일이 워크스페이스 폴더가 아니라 따로 있다. */
  worktree?: true;
  busy: boolean;
  items: TranscriptItem[];
  pending: { id: string; tool: string; server?: string; input?: unknown }[];
}
/** 폰이 새 채팅에서 고를 에이전트. models는 그 에이전트의 채팅을 한 번 연 뒤에 안다. */
export interface PhoneAgent {
  id: string;
  label: string;
  installed: boolean;
  models: ModelOption[];
  /** 고를 수 있는 권한 모드. 비었거나 없으면 고를 수 없거나 아직 모른다. */
  permissionModes?: PermissionMode[];
}
export interface PhoneWorkspace {
  workspaceId: string;
  name: string;
  /** 폴더 없는 일반 채팅(Claude만 쓴다). */
  plain?: true;
  chats: PhoneChat[];
}

/** 비서 대화의 한 줄. tool은 읽은 것, notice는 가온이 알리는 말, draft는 목표 초안 카드(drafts[draftId]). */
export type ChiefReportKind = "waiting" | "done" | "failed" | "paused";
export interface ChiefItem {
  type: "user" | "assistant" | "tool" | "notice" | "draft" | "report" | "reply" | "control";
  text: string;
  draftId?: string;
  /** report: 목표 소식의 번호. "#번호 답"으로 답한다. */
  report?: number;
  /** report: 무슨 소식인지(알림 제목). 예전에 저장한 소식에는 없다. */
  kind?: ChiefReportKind;
  replyId?: string;
  controlId?: string;
}
/** 초안 카드에서 사용자가 고치고 "시작"으로 보내는 내용. 서버는 받은 그대로 실행한다. */
export interface GoalDraftContent {
  projectId: string;
  text: string;
  verify?: string;
  maxUsd?: number;
  maxSteps: number;
  autonomy: "ask-user" | "auto";
  /** 프로젝트 폴더가 아니라 새 git worktree에서 한다. 사용자가 카드에서만 고른다. */
  worktree?: true;
}
export interface ChiefDraft extends Omit<GoalDraftContent, "projectId"> {
  id: string;
  /** 없으면 어느 프로젝트인지 분명하지 않아 사용자가 골라야 한다. */
  projectId?: string;
  /** starting은 시작하는 중이거나, 시작하다 앱이 꺼진 것. 어느 쪽이든 다시 시작하지 않는다. */
  status: "open" | "starting" | "started" | "cancelled";
  error?: string;
  /** 같은 폴더에서 도는 목표가 있어 시작하지 못했다. worktree에서는 할 수 있다. */
  folderBusy?: true;
  goalId?: string;
  goalStatus?: GoalStatus;
  /** 목표가 멈춘 이유(바꾸는 곳 포함). */
  goalReason?: string;
}
/** 목표 소식. open이면 지금 "#번호"로 답할 수 있다. */
export interface ChiefReport {
  goalId: string;
  open: boolean;
}
/** 번호 없이 한 말을 어느 목표에 전할지 비서가 고른 것. 사용자가 "보내기"를 눌러야 전달된다. */
export interface ChiefReply {
  id: string;
  report: number;
  goalId: string;
  /** 사용자의 말 그대로. */
  text: string;
  /** 받는 목표(프로젝트와 목표 글). */
  target: string;
  status: "open" | "sent";
  /** 아직 그 질문에 답할 수 있다. */
  open?: boolean;
}
export type GoalAction = "pause" | "resume" | "stop";
/** 비서 모델이 고른 일시정지·재개·중단. 사용자가 눌러야 실행된다. */
export interface ChiefControl {
  id: string;
  goalId: string;
  action: GoalAction;
  target: string;
  status: "open" | "done";
  error?: string;
  /** 지금 이 동작을 할 수 있다. */
  open?: boolean;
}
export const CHIEF_MODELS = ["sonnet", "opus", "haiku"] as const;
export type ChiefModel = (typeof CHIEF_MODELS)[number];
export const CHIEF_TEXT_MAX = 8000;
export interface ChiefState {
  items: ChiefItem[];
  busy: boolean;
  model: ChiefModel;
  reports: Record<string, ChiefReport>;
  /** 아직 읽지 않은 목표 소식 수. 없으면 0. 읽은 자리는 서버가 갖고 있어 모든 창이 같다. */
  unread?: number;
  replies: Record<string, ChiefReply>;
  controls: Record<string, ChiefControl>;
  drafts: Record<string, ChiefDraft>;
  /** 끝난 worktree 목표(goalId): 비교하고 합칠 수 있다. merged는 합친 기록. 하나도 없으면 없다. */
  compares?: Record<string, { target: string; status: GoalStatus; merged?: Merged }>;
  /** 초안 카드에서 고를 수 있는 프로젝트. */
  projects: { id: string; name: string; path: string }[];
}

export interface BundleItem {
  id: string;
  kind: "screen" | "skill" | "script" | "doc";
  name: string;
  /** 지금 붙어 있는 팩의 이름 */
  pack: string;
}

export interface BundlePreview {
  network?: "any" | string[];
  /** 실행될 MCP 명령줄 */
  commands: string[];
  commitTools: string[];
  scripts: string[];
  notices: string[];
  fingerprint: string;
}

export interface UsageTokens {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}
export interface UsageRow {
  name: string;
  costUsd: number;
  tokens: UsageTokens;
}
/** 고른 기간의 사용량. 비용은 Claude Code가 기록에 적은 계산값이다. */
export interface UsageStats {
  days: number;
  costUsd: number;
  tokens: UsageTokens;
  sessions: number;
  /** 비용을 다 알 수 없는 세션 수. */
  unknown: number;
  /** 기간의 날짜마다 하나. name은 YYYY-MM-DD. */
  daily: UsageRow[];
  /** name은 프로젝트 폴더. */
  projects: UsageRow[];
  models: UsageRow[];
  /** 비용이 큰 목표. 목표 기록에 적힌 비용이다. */
  goals: { id: string; title: string; project: string; costUsd: number }[];
}

export type ClientMsg =
  | { type: "ping" }
  /** 폰 연결용 일회용 링크를 만든다(서버가 폰 접속 포트를 연다). terminal이면 이 링크로 붙는 폰이 셸을 쓸 수 있다. 응답은 phone.pair. */
  | { type: "phone.pair"; terminal?: boolean }
  /** 맥에서 붙인 채팅 이름(빈 글이면 지움). 폰 목록에 같은 이름을 보이려고 알린다. */
  | { type: "chat.title"; workspaceId: string; chatId: string; title: string }
  /** 연결된 폰 목록을 보고, 이후의 변화(연결·접속·해제)를 받는다. 응답은 phone.devices. */
  | { type: "phone.list" }
  /** 폰 연결을 해제한다. 기기 키를 지우고 열려 있는 소켓도 바로 끊는다. */
  | { type: "phone.revoke"; id: string }
  /** 연결된 폰의 "변경 보기 허용"을 켜거나 끈다(맥에서만). 응답은 phone.devices. */
  | { type: "phone.changes"; id: string; allow: boolean }
  /** 연결된 폰의 "원격 제어 허용"(권한 모드 바꾸기, 목표 시작)을 켜거나 끈다(맥에서만). 응답은 phone.devices. */
  | { type: "phone.control"; id: string; allow: boolean }
  /** 폰의 변경 보기(읽기 전용). 허용한 폰만 보낼 수 있다. 응답은 changes. */
  | { type: "changes.list"; workspaceId: string; /** worktree에서 도는 채팅이면 그 채팅의 폴더를 본다. 폴더는 맥이 정한다. */ chatId?: string }
  /** path는 방금 받은 목록에 있는 것만. 응답은 changes.diff. */
  | { type: "changes.diff"; workspaceId: string; path: string; chatId?: string }
  | { type: "data.get"; source: string; workspaceId?: string }
  | { type: "files.list"; dir: string; workspaceId?: string }
  /** 폴더 선택창용. path 생략 = 홈. 워크스페이스와 무관한 절대 경로를 탐색한다. */
  | { type: "fs.list"; path?: string }
  /** entry는 워크스페이스에 붙은 팩 폴더(.gaon/packs/<packId>) 기준. packId를 생략하면 팩이 하나일 때만 통한다. */
  | { type: "entry.get"; entry: string; workspaceId?: string; packId?: string }
  /** custom 위젯이 팩 MCP의 read 등급 도구를 조회한다. 서버가 등급과 위젯별 10초 간격을 검사한다. */
  | { type: "tool.read"; workspaceId: string; packId?: string; requestId: string; widget: string; name: string; args?: Record<string, unknown> }
  | { type: "approval.list" }
  | { type: "approval.open"; id: string }
  | { type: "approval.approve"; id: string; nonce: string }
  | { type: "approval.reject"; id: string }
  /** scope "shared"면 모든 곳에서 쓰는 스킬로 저장한다. */
  | { type: "skill.save"; draft: SkillDraft; workspaceId?: string; scope?: "shared" }
  /** 설정 > 스킬: 모든 곳의 스킬과 이 워크스페이스의 스킬. 응답은 skills.scopes. */
  | { type: "skill.scopes"; workspaceId?: string }
  /** 스킬을 모든 곳(shared)이나 이 워크스페이스(project)로 옮긴다. 응답은 skills.scopes. */
  | { type: "skill.move"; workspaceId: string; name: string; to: "shared" | "project"; links?: string[] }
  /** 링크에서 복사해 올린 스킬을 원본 내용으로 다시 가져온다. 응답은 skills.scopes. */
  | { type: "skill.refresh"; workspaceId?: string; name: string; links?: string[] }
  /** 디스크에 있는 스킬의 지금 내용을 예약 실행해도 된다고 승인한다fingerprint는 사용자가 본 내용의 skillFingerprint이며 디스크 내용과 다르면 거부한다(앱에서 저장한 스킬은 저장할 때 이미 승인된다). */
  | { type: "skill.approve"; name: string; fingerprint: string; workspaceId?: string }
  | { type: "pack.write"; draft: PackManifest; confirmed: PackConfirmation }
  /** 팩을 워크스페이스에 붙인다(.gaon/packs/<id>/에 사본). 한 워크스페이스에 여러 팩을 붙일 수 있다. 그 워크스페이스의 열린 채팅은 닫힌다. */
  | { type: "pack.attach"; workspaceId: string; packId: string }
  /** 이름만 정한 빈 팩을 만들어 붙인다. 이후 채팅으로 .gaon/packs/<id>/를 고쳐 채운다. */
  | { type: "pack.create"; workspaceId: string; name: string }
  /** 팩을 이 워크스페이스에서 뗀다(.gaon/packs/<id>/ 삭제). 내 팩 목록에 저장한 사본은 그대로라 다시 붙일 수 있다. 그 워크스페이스의 열린 채팅은 닫힌다. */
  | { type: "pack.detach"; workspaceId: string; packId: string }
  /** 고르지 않고 남은 도구의 팩 고르기 창을 다시 연다. */
  | { type: "tool.choose.open"; workspaceId: string; draftId: string }
  /** tool.choose에 답해 도구를 넣을 팩을 고른다. */
  | { type: "tool.place"; workspaceId: string; draftId: string; packId: string }
  /** 이 워크스페이스에서 승인된 팩을 내 팩으로 저장한다. 저장 뒤 다른 폴더의 "팩 붙이기" 목록에 나온다. */
  | { type: "pack.share"; workspaceId: string; packId?: string }
  /** 붙은 팩들에서 골라 묶을 수 있는 것. bundle.items로 답한다. */
  | { type: "bundle.list"; workspaceId: string }
  /** 저장하기 전에 보일 것. bundle.preview로 답한다. */
  | { type: "bundle.preview"; workspaceId: string; name: string; items: string[] }
  /** 미리 본 그대로(fingerprint)이고 commit 도구와 명령을 모두 확인했을 때만 새 내 팩으로 저장한다. */
  | { type: "bundle.save"; workspaceId: string; name: string; items: string[]; confirmed: PackConfirmation; fingerprint: string }
  /** 보류 중인 팩 변경(pack.confirm)을 승인해 반영한다. 그 워크스페이스의 열린 채팅은 닫힌다. */
  /** fingerprint: 사용자가 확인 창에서 본 변경(pack.confirm)의 지문. 그 뒤에 또 바뀌었으면 거부한다. */
  | { type: "pack.trust"; workspaceId: string; packId?: string; fingerprint: string }
  /** dir 생략 = 기본 폴더(없으면 만든다). 앱을 켜자마자 폴더를 묻지 않고 시작하기 위한 것. */
  | { type: "workspace.open"; dir?: string; chat?: true }
  | { type: "workspace.create"; dir: string; packId: string }
  | { type: "workspace.close"; workspaceId: string }
  | { type: "secret.set"; name: string; value: string; workspaceId?: string; packId?: string }
  /** workspaceId 생략 = 마지막으로 연 워크스페이스, chatId 생략 = "main". */
  /** resume: 이어 열 지난 세션 id(history의 SessionSummary.id). */
  /** worktree: 이 이름의 git worktree(가지 gaon/<이름>)를 만들거나 다시 써서 그 안에서 채팅한다. 영소문자·숫자·하이픈. */
  /** fork: resume 세션을 그대로 잇지 않고 갈라 새 세션으로 연다(Claude만). */
  /** branch: worktree를 새 가지 대신 이 가지(로컬 또는 "origin/이름")로 만든다. worktree와 같이 준다. */
  | { type: "chat.open"; harness: string; workspaceId?: string; chatId?: string; resume?: string; worktree?: string; fork?: true; branch?: string; /** 새 worktree 가지를 갈라 낼 기준 가지. 없으면 지금 폴더의 HEAD. worktree와 같이, branch 없이 준다. */ base?: string; /** 새 worktree의 화면 이름. */ label?: string; /** 터미널로 보던 세션을 채팅으로 연다. 이 터미널이 완전히 끝난 뒤에 연다. */ fromTerm?: string; /** 여는 채팅의 모델·추론 강도(폰). 맥 화면은 연 뒤에 chat.configure로 알린다. */ settings?: { model?: string; effort?: string } }
  /** images: Claude 채팅만 받는다. */
  | { type: "chat.send"; text: string; images?: ChatImage[]; workspaceId?: string; chatId?: string; /** 폰이 붙인 번호. 같은 번호는 한 번만 채팅에 넣는다. */ sendId?: string }
  | { type: "chat.interrupt"; workspaceId?: string; chatId?: string }
  /** 파일을 그 메시지 전으로 되돌린다. apply가 없으면 바뀔 내용만 본다. apply는 같은 메시지를 미리 본 뒤에만 실행한다. */
  | { type: "chat.rewind"; workspaceId: string; chatId: string; uuid: string; apply?: true }
  | { type: "chat.close"; workspaceId?: string; chatId?: string }
  /** settings는 원하는 전체 설정(부분 갱신 아님). */
  | { type: "chat.configure"; settings: ChatSettings; workspaceId?: string; chatId?: string }
  /** 작업 보드의 모든 카드. 응답은 board(물은 창에만). */
  | { type: "board.read" }
  /** 보드의 할 일. 맥에서만 쓴다. move는 before 앞으로(없으면 맨 뒤로) 옮긴다. */
  | { type: "todo.add"; workspaceId: string; text: string }
  | { type: "todo.remove"; id: string }
  | { type: "todo.move"; id: string; before?: string }
  /** 실행 기록. goalId가 이어달리기 목표면 회차마다 보낸다. 응답은 runlog(물은 창에만). */
  | { type: "runlog.read"; workspaceId: string; chatId: string; goalId?: string }
  /** 실행 기록에서 고른 단계의 결과. run은 이어달리기 회차. */
  | { type: "runlog.result"; workspaceId: string; chatId: string; id: string; goalId?: string; run?: number }
  /** 도구 줄을 눌러 입력과 결과를 본다. goalId·run은 맥이 이어달리기 단계 대화의 도구를 물을 때. */
  | { type: "chat.tool"; workspaceId: string; chatId: string; id: string; goalId?: string; run?: number }
  /** answers: AskUserQuestion 같은 질문 도구에 대한 답(질문 → 고른 라벨). */
  | { type: "permission.answer"; id: string; allow: boolean; answers?: Record<string, string> }
  /** termId는 웹이 정한다. 이미 떠 있는 셸이면 크기만 맞추고 지난 출력을 replay로 돌려준다. */
  /** agent를 주면 셸 대신 Claude Code를 그 폴더에서 띄운다. session(UUID)이 있으면 그 세션 기록이 있을 때 이어 열고, 없으면 그 id로 새로 시작한다. */
  | { type: "term.open"; termId: string; workspaceId: string; cols: number; rows: number; agent?: TermAgent; /** 원격 터미널: ~/.ssh/config의 Host 이름. */ ssh?: string }
  /** 원격 터미널을 열 수 있는 ~/.ssh/config Host 목록. 응답은 ssh.hosts. */
  | { type: "ssh.hosts" }
  /** 내 개인 MCP 서버 목록과 켜고 끄기(names가 켤 것 전부). 응답은 mcp.user. */
  | { type: "mcp.user.get" }
  | { type: "mcp.user.set"; names: string[] }
  /** 봇(Slack·Discord·Telegram) 연결. 토큰은 비밀 저장소에만 둔다. 응답은 모두 bots. */
  | { type: "bot.status" }
  | { type: "bot.token"; platform: BotPlatform; value: string }
  | { type: "bot.start"; platform: BotPlatform; channel: string; allowUser: string }
  | { type: "bot.stop"; platform: BotPlatform }
  | { type: "term.input"; termId: string; data: string }
  | { type: "term.resize"; termId: string; cols: number; rows: number }
  | { type: "term.close"; termId: string }
  | { type: "term.profile.get" }
  /** Claude 요금제 사용량 조회. 서버가 조회 간격을 제한하므로 자주 보내도 된다. */
  | { type: "usage.get" }
  /** 사용량 분석. 기록을 읽어 usage.stats로 진행과 결과를 보낸다. stop은 읽기를 멈춘다. */
  | { type: "usage.stats"; days: 7 | 30 | 90 }
  | { type: "usage.stats.stop" }
  /** 앱 전체 CPU·메모리(상태 표시줄). 응답은 stats. */
  | { type: "stats.get" }
  | { type: "account.list" }
  /** 계정 폴더를 만들고 목록에 올린다. 로그인은 사용자가 터미널에서 한다. */
  | { type: "account.add"; name: string }
  /** name null = 기본 계정. 새 채팅부터 적용된다. */
  | { type: "account.use"; name: string | null }
  /** 목록에서만 뺀다. */
  | { type: "account.remove"; name: string }
  /** 워크스페이스 폴더의 지난 Claude 세션 목록. */
  | { type: "history.list"; workspaceId: string }
  /** todoId: 보드의 할 일에서 시작하면 그 항목. 시작에 성공하면 지운다. */
  | ({ type: "goal.start"; workspaceId: string; chatId: string; todoId?: string } & GoalStart)
  /** 비서 대화를 보고, 이후의 변화를 받는다. 응답은 chief.state. */
  | { type: "chief.open" }
  /** 이 번호의 소식까지 읽었다. */
  | { type: "chief.seen"; report: number }
  | { type: "chief.send"; text: string }
  | { type: "chief.stop" }
  | { type: "chief.model"; model: ChiefModel }
  /** 카드의 "시작". 완료 검사 명령이 있으면 chief.draft.confirm으로 되묻고, 그 token을 같은 내용과 함께 다시 보내야 시작한다. */
  | { type: "chief.draft.start"; draftId: string; content: GoalDraftContent; token?: string }
  | { type: "chief.draft.cancel"; draftId: string }
  | { type: "chief.reply.send"; replyId: string }
  | { type: "chief.control.send"; controlId: string }
  /** 그 목표의 채팅을 이 창에 연다. */
  | { type: "chief.goal.chat"; goalId: string }
  /** 끝난 worktree 목표의 변경을 비교한다. 응답은 chief.compare(누른 창에만). */
  | { type: "chief.compare"; goalId: string }
  /** 본 것(seen)과 지금이 같을 때만 현재 가지에 합친다. 사용자가 비교 창에서 눌러야만 온다. */
  | { type: "chief.merge"; goalId: string; seen: SquadSeen }
  | { type: "limits.get" }
  | ({ type: "limits.set" } & GoalLimitSettings)
  | { type: "project.list" }
  | { type: "project.describe"; id: string; description: string }
  | { type: "project.remove"; id: string }
  | { type: "goal.pause"; goalId: string }
  | { type: "goal.resume"; goalId: string }
  | { type: "goal.stop"; goalId: string }
  /** rule: "다음에도 이렇게"를 골라 고친 규칙 글. 맥 화면만 보낸다. */
  | { type: "goal.reply"; goalId: string; text: string; rule?: string }
  | { type: "goal.rule"; goalId: string; offerId: string; accept: boolean }
  | { type: "rules.list" }
  | { type: "rules.set"; id: string; enabled: boolean }
  | { type: "rules.delete"; id: string }
  /** 끝나지 않은 목표에 일을 덧붙인다. 멈추지 않는다. */
  | { type: "goal.add"; goalId: string; text: string }
  | { type: "goal.list"; workspaceId: string }
  /** 이어달리기의 한 회차(runs의 위치) 대화를 읽는다. 응답은 relay.log. */
  | { type: "relay.read"; workspaceId: string; goalId: string; run: number }
  /** 목표 글을 AI가 다듬는다(시작하지는 않는다). id는 늦게 온 답을 가르는 표시. */
  | { type: "goal.refine"; workspaceId: string; id: string; text: string }
  /** 목표를 하위 작업으로 나눈다(플래너 모델 1회). 승인 전에는 아무것도 실행하지 않는다. */
  | { type: "squad.plan"; workspaceId: string; text: string; maxUsd?: number }
  /** 사용자가 고친 하위 작업 목록으로 실행을 시작한다. */
  /** maxUsd: 승인 화면에서 고친 전체 비용 상한. 안 보내면 그대로, null이면 상한 없음. */
  | ({ type: "squad.approve"; squadId: string; tasks: { name: string; text: string }[]; maxUsd?: number | null } & SquadOptions)
  /** 끝난 분업의 하위 작업 변경을 본다. 아무것도 바꾸지 않는다. */
  | { type: "squad.compare"; squadId: string; taskId: string }
  /** 본 것(seen)과 지금이 같을 때만 현재 가지에 합친다. */
  | { type: "squad.merge"; squadId: string; taskId: string; seen: SquadSeen }
  | { type: "squad.pause"; squadId: string }
  | { type: "squad.resume"; squadId: string }
  | { type: "squad.stop"; squadId: string }
  | { type: "squad.list"; workspaceId: string }
  | { type: "history.search"; workspaceId: string; query: string }
  | { type: "commands.list"; workspaceId: string }
  | { type: "git.status"; workspaceId: string }
  /** 워크스페이스 폴더에서 열린 포트를 읽는다. 응답은 ports. */
  | { type: "ports.list"; workspaceId: string }
  /** path: 저장소 루트 기준(GitStatus.files의 path). */
  | { type: "git.diff"; workspaceId: string; path: string }
  /** 바뀐 파일 전부의 diff(한 화면 diff 탭). */
  | { type: "git.diffAll"; workspaceId: string }
  /** paths(저장소 루트 기준)를 올리거나(stage) 내린다. 끝나면 git 상태를 다시 보낸다. */
  | { type: "git.stage"; workspaceId: string; paths: string[]; stage: boolean }
  /** 올린 변경을 커밋한다. 응답은 git.commit, 이어서 git 상태. */
  | { type: "git.commit"; workspaceId: string; message: string }
  /** 올린 변경으로 AI 커밋 메시지를 만든다. */
  | { type: "git.suggest"; workspaceId: string }
  /**
   * 지금 가지를 같은 이름의 원격 가지로 올린다(강제 없음). branch는 화면이 본 가지로, 다르면 거부한다.
   * main·master는 확인 창에 보인 이름을 confirmMain에 담아야 한다. 응답은 git.push, 이어서 git 상태.
   */
  | { type: "git.push"; workspaceId: string; branch: string; confirmMain?: string }
  /** PR 제목·본문 초안을 만든다(쓰지 않는다). 응답은 git.prDraft. */
  | { type: "git.prDraft"; workspaceId: string }
  /** 사용자가 고친 제목·본문으로 PR을 만든다. branch·base는 화면이 본 값으로, 다르면 거부한다. 응답은 git.prCreate, 이어서 git.pr. */
  | { type: "git.prCreate"; workspaceId: string; branch: string; base: string; title: string; body: string; draft?: true }
  /** 실패한 CI 체크의 로그 끝부분을 읽는다. 응답은 git.ciLog. */
  | { type: "git.ciLog"; workspaceId: string }
  /** 현재 가지 PR의 리뷰 코멘트를 읽는다. 응답은 git.prComments. */
  | { type: "git.prComments"; workspaceId: string }
  /** 작업 파일의 덩어리 하나를 HEAD 내용으로 되돌린다. rev는 git.diff가 준 값. 응답은 git.discard, 이어서 git 상태. */
  | { type: "git.discard"; workspaceId: string; path: string; hunk: number; rev: string }
  /** 현재 가지의 PR. 응답은 git.pr. */
  | { type: "git.pr"; workspaceId: string }
  /** 목표로 옮길 이슈를 읽는다. 응답은 git.issue. */
  | { type: "git.issue"; workspaceId: string; number: number }
  /** 이슈 칸반용 목록(읽기만). 응답은 git.issues. */
  | { type: "git.issues"; workspaceId: string }
  /** 이 폴더의 worktree 준비 설정 읽기·저장. 저장은 그 명령의 실행을 승인하는 것이다. 응답은 worktree.setup. */
  /** 준비에 실패한 worktree 채팅을 같은 조건으로 다시 연다. */
  | { type: "chat.setup.retry"; workspaceId: string; chatId: string }
  /** 직접 고른 가지에서 준비를 실행할지의 답. id는 화면에 보인 물음(SetupAsk)의 것. */
  | { type: "chat.setup.answer"; workspaceId: string; chatId: string; id: string; allow: boolean }
  | { type: "worktree.setup.get"; workspaceId: string }
  | ({ type: "worktree.setup.save"; workspaceId: string } & WorktreeSetup)
  /** 가온이 만든 worktree 목록. 응답은 worktrees. */
  | { type: "worktree.list"; workspaceId: string }
  /** worktree로 꺼낼 수 있는 가지 목록. 응답은 branches. */
  | { type: "branch.list"; workspaceId: string }
  /** worktree 폴더를 지운다(가지는 남긴다). 커밋 안 한 변경이 있거나 채팅이 열려 있으면 거부한다. */
  /** close: 그 worktree의 열린 탭. 지울 수 있을 때만 서버가 닫고 지운다. 답(worktrees)에 removed나 failed가 온다. */
  | { type: "worktree.remove"; workspaceId: string; name: string; close?: { chats: string[]; terms: string[] } }
  /** 가온 worktree의 화면 이름을 바꾼다(가지·폴더는 그대로). 빈 label이면 가지 이름. 응답은 worktrees. */
  | { type: "worktree.rename"; workspaceId: string; name: string; label: string }
  /**
   * 파일 탐색기. dir·path는 워크스페이스 기준("" = 루트, 폴더는 끝에 "/").
   * worktree를 주면 그 가온 worktree 안의 같은 자리를 본다(응답에도 같은 worktree가 실린다).
   */
  | { type: "tree.list"; workspaceId: string; dir: string; worktree?: string }
  | { type: "file.view"; workspaceId: string; path: string; worktree?: string }
  /** 워크스페이스 폴더에 빈 .md를 만든다. 이미 있으면 그대로 둔다. */
  | { type: "file.create"; workspaceId: string; path: string }
  /** base: 편집을 시작할 때의 내용. 디스크가 그사이 바뀌었으면 저장하지 않는다. force면 그래도 덮어쓴다(사용자가 충돌을 보고 고름). */
  | { type: "file.save"; workspaceId: string; path: string; text: string; base: string; force?: true; worktree?: string }
  /** ⌘P 빠른 열기용 전체 파일 목록. */
  | { type: "files.all"; workspaceId: string; worktree?: string }
  | DbClientMsg;

/** 저장한 DB 접속의 설정. 비밀번호는 여기 넣지 않는다(비밀 저장소에만 둔다). mysql은 MariaDB도 뜻한다. */
export interface DbConfig {
  name: string;
  kind: DbKind;
  host: string;
  port: number;
  user: string;
  /** MySQL은 비워 둘 수 있다. */
  database: string;
  /** require는 암호화만 하고 서버가 진짜인지는 보지 않는다. verify는 인증서와 호스트 이름을 확인한다. */
  ssl: "off" | "require" | "verify";
  /** verify에서 믿을 CA 인증서 파일의 전체 경로. 없으면 기본 인증 기관. */
  caFile?: string;
  readOnly: boolean;
}
export interface DbConnection extends DbConfig {
  id: string;
  hasPassword: boolean;
}
/** DB가 준 글자 그대로. NULL은 null. */
export type DbCell = string | null;
/** 스키마·테이블·컬럼 하나. type·nullable·pk는 컬럼에만. */
export interface DbTreeItem {
  name: string;
  view?: true;
  type?: string;
  nullable?: true;
  pk?: true;
}
/** 채팅의 DB 도구 줄에 보일 것. */
export interface DbToolInfo {
  connId: string;
  name: string;
  rows?: number;
  ms?: number;
  cut?: boolean;
}
export type DbAiMode = "write" | "edit" | "fix";
export const DB_AI_MAX = { ask: 2000, sql: 20_000, error: 4000 } as const;
/** 데이터베이스 탭. tabId·runId·requestId는 웹이 정한다. 폰·봇에서는 쓸 수 없다. */
export type DbClientMsg =
  | { type: "db.list" }
  /** id가 없으면 새 접속. password가 비면 저장된 것을 그대로 둔다. 응답은 db.form. */
  | { type: "db.save"; requestId: string; id?: string; config: DbConfig; password: string }
  /** 저장하지 않고 붙어 본다. password가 비고 id가 있으면 저장된 비밀번호를 쓴다. 응답은 db.form. */
  | { type: "db.test"; requestId: string; id?: string; config: DbConfig; password: string }
  | { type: "db.delete"; id: string }
  /** schema가 없으면 스키마, table이 없으면 테이블, 둘 다 있으면 컬럼 목록. */
  | { type: "db.tree"; connId: string; schema?: string; table?: string }
  /** 문장 하나를 실행한다. confirmed: 위험한 쿼리를 사용자가 확인했다(또는 확인을 꺼 두었다). */
  | { type: "db.run"; tabId: string; runId: string; connId: string; sql: string; confirmed?: boolean }
  /** 멈춰 둔 결과를 이어 받는다. 다시 실행하지 않는다. */
  | { type: "db.more"; tabId: string; runId: string; count: number }
  | { type: "db.cancel"; tabId: string; runId: string }
  /** 탭을 닫았다. 도는 쿼리를 중단하고 DB 연결을 닫는다. */
  | { type: "db.close"; tabId: string }
  /** ⌘I: AI에게 SQL을 쓰게 한다. 탭마다 하나이고 새 요청은 앞의 것을 멈춘다. sql은 선택한 글(edit)이나 실패한 문장(fix). */
  | { type: "db.ai.ask"; tabId: string; requestId: string; connId: string; mode: DbAiMode; ask: string; sql?: string; error?: string }
  | { type: "db.ai.stop"; tabId: string }
  /** 이 프로젝트의 채팅 AI에게 조회를 허용한 접속. 답은 db.access. */
  | { type: "db.access.get"; workspaceId: string }
  | { type: "db.access.set"; workspaceId: string; connId: string; allow: boolean };
export type DbServerMsg =
  | { type: "db.list"; list: DbConnection[]; error?: string }
  /** db.save·db.test의 답. saved는 저장한 접속 id, version은 붙어 본 서버의 버전. */
  | { type: "db.form"; requestId: string; saved?: string; version?: string; error?: string }
  | { type: "db.tree"; connId: string; schema?: string; table?: string; items?: DbTreeItem[]; error?: string }
  /** columns가 null이면 결과 표가 없는 문장. cancelMissed: 취소를 보냈지만 DB가 완료로 답했다. hiddenSets: 보여 주지 않은 결과 표 수. */
  | { type: "db.result"; tabId: string; runId: string; columns: string[] | null; rows: DbCell[][]; more: boolean; ms: number; affected?: number; hiddenSets?: number; cancelMissed?: true }
  /** stopped: 남은 행이 있었지만 더 받을 수 없다(시간이 지났거나 다른 쿼리를 돌렸다). */
  | { type: "db.rows"; tabId: string; runId: string; rows: DbCell[][]; more: boolean; stopped?: true }
  /** lost: 도는 중에 연결이 끊겼다. 실행됐을 수도 있다. */
  | { type: "db.error"; tabId: string; runId: string; message: string; cancelled?: true; lost?: true }
  /** 쉬는 중에 DB 연결이 끊겼다. 다음 실행 때 다시 접속한다. */
  | { type: "db.lost"; tabId: string }
  | { type: "db.notice"; tabId: string; message: string }
  /** AI 답의 조각. 지난 requestId의 것은 버린다. */
  | { type: "db.ai.text"; tabId: string; requestId: string; delta: string }
  /** sql이 있으면 넣을 수 있는 답, 없으면 설명. partial: 구조가 커서 일부만 보냈다. */
  | { type: "db.ai.done"; tabId: string; requestId: string; sql?: string; explain?: string; partial?: true }
  | { type: "db.ai.error"; tabId: string; requestId: string; message: string }
  | { type: "db.access"; workspaceId: string; connIds: string[] }
  /** 메시지 자체가 잘못됐다. */
  | { type: "error"; message: string };

export type ServerMsg =
  | DbServerMsg
  | { type: "hello"; version: 1 }
  /** phone.pair 응답. link는 폰 앱에 붙여 넣거나 QR로 보여 줄 주소, expiresAt은 epoch ms, pairId는 이 링크로 붙은 폰을 알아보는 값(비밀이 아니다). */
  | { type: "phone.pair"; link: string; expiresAt: number; pairId?: string }
  /** 연결된 폰 목록. paired는 방금 링크를 쓴 폰이 있을 때만(어느 링크인지는 pairId). */
  | { type: "phone.devices"; list: PhoneDevice[]; paired?: PhonePaired }
  /** 폰의 changes.list 응답(허용한 폰에만). 워크스페이스 폴더 안에서 바뀐 파일만 담는다. repo가 false면 git 저장소가 아니다. */
  | { type: "changes"; workspaceId: string; chatId?: string; repo: boolean; branch: string; files: GitStatus["files"]; truncated?: true }
  /** 폰의 changes.diff 응답(허용한 폰에만). diff가 null이면 글로 보여 줄 변경이 없다(바이너리 등). */
  | { type: "changes.diff"; workspaceId: string; chatId?: string; path: string; diff: FileDiff | null; error?: string }
  /** 채팅에 사용자 글이 들어왔다. from = "phone"이면 폰에서 보낸 것(이 화면은 모르는 글). */
  | { type: "chat.user"; workspaceId: string; chatId: string; text: string; from?: "phone"; /** 폰에서 보낸 사진(맥 화면에만). 폰에는 장수만 간다. */ images?: ChatImage[]; imageCount?: number; /** 폰이 붙인 번호. 그 폰은 이것으로 보낸 메시지가 들어갔는지 안다. */ sendId?: string }
  | { type: "board"; cards: BoardCard[] }
  | { type: "runlog"; workspaceId: string; chatId: string; sections: RunSection[] }
  /** name이 없으면 호출 기록이 없어 결과를 보이지 않는다. */
  | { type: "runlog.result"; workspaceId: string; chatId: string; id: string; run?: number; name?: string; output?: string; hidden?: true }
  /** 물은 화면(맥 창 또는 폰)에만. 도구 하나의 입력과 결과. hidden이면 팩·DB 데이터라 결과를 싣지 않는다. name이 없으면 기록에 없는 도구. */
  | { type: "chat.tool"; workspaceId: string; chatId: string; id: string; goalId?: string; run?: number; name?: string; input?: unknown; output?: string; hidden?: true }
  /** 폰이 채팅의 에이전트나 모델을 정했다. 맥 화면과 다른 폰이 따라간다. */
  | { type: "chat.settings"; workspaceId: string; chatId: string; harness: string; settings: ChatSettings }
  | { type: "packs"; list: PackSummary[] }
  | { type: "harnesses"; list: HarnessInfo[] }
  /**
   * 워크스페이스에 붙은 팩. 열거나 붙였을 때, 팩 파일이 바뀌어 반영했을 때 보낸다.
   * error = pack.json을 읽지 못함(manifest는 이전 정상본). reset = 서버가 그 워크스페이스의 채팅을 닫았음.
   * opened = 폴더를 여는 중에 처음 읽은 팩(채팅은 이 뒤에 열린다).
   */
  | { type: "pack"; workspaceId: string; packId?: string; manifest: PackManifest | null; error?: string; reset?: true; opened?: true; /** 서버가 채팅을 닫지 않았다 */ keepChats?: true }
  /** pack.detach로 팩을 뗐다. 서버가 그 워크스페이스의 채팅을 닫았다. */
  | { type: "pack.detached"; workspaceId: string; packId: string; keepChats?: true }
  /** 폴더를 열며 붙은 팩을 모두 보냈다. */
  | { type: "workspace.loaded"; workspaceId: string }
  /** 만든 도구를 팩에 넣었다(tabId: 옆 칸에 열 탭). skills: 열린 채팅이 아직 모르는 새 스킬(codex면 Codex 채팅이 열려 있음). */
  | { type: "tool.added"; workspaceId: string; packId: string; tabId?: string; skills?: string[]; codex?: true; worktree?: true }
  /** 직접 만든 팩이 둘 이상이라 도구를 넣을 곳을 묻는다. tool.place로 답한다. */
  | { type: "bundle.items"; workspaceId: string; items: BundleItem[] }
  /** 묶을 수 없으면 error에 이유가 온다. */
  | { type: "bundle.preview"; workspaceId: string; preview?: BundlePreview; error?: string }
  | { type: "bundle.saved"; workspaceId: string; name: string }
  | { type: "tool.choose"; workspaceId: string; draftId: string; title: string; packs: { id: string; name: string }[] }
  /** 팩을 고르지 않아 남아 있는 도구 전체. */
  | { type: "tool.pending"; workspaceId: string; items: { id: string; title: string }[] }
  /** 팩을 붙일 때 이미 있어 덮어쓰지 않은 파일과 스킬 폴더(프로젝트 폴더 기준). */
  | { type: "pack.skipped"; workspaceId: string; packId: string; files: string[] }
  /** 승인이 필요한 팩 변경을 보류했다. diff = 이전 승인본과 다른 부분. */
  | { type: "pack.confirm"; workspaceId: string; packId?: string; fingerprint: string; diff: PackDiff; /** 처음 더하는 팩이면 그 이름 */ fresh?: string }
  /** workspaceId는 서버가 정한 식별자(열린 폴더의 실경로). 이후 메시지가 이 값을 돌려준다. */
  | { type: "workspace.ready"; dir: string; workspaceId: string; chat?: true }
  | { type: "workspace.closed"; workspaceId: string }
  /** 저장된 비밀 이름 목록. 값은 절대 보내지 않는다. */
  | { type: "secrets"; workspaceId: string; packId?: string; names: string[] }
  /** data null = 파일 없음, error = 읽기 실패(워크스페이스 밖 등) */
  | { type: "data.result"; source: string; data: SourceData | null; error?: string }
  /** custom 위젯 entry HTML(팩 폴더 안). error가 있으면 html 없음 */
  | { type: "entry.result"; workspaceId: string; packId?: string; entry: string; html?: string; error?: string }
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
  | { type: "skills.scopes"; shared: ScopedSkill[]; project: ScopedSkill[] }
  /** 링크가 든 스킬이라 원본 경로를 확인받아야 한다. 확인하면 같은 요청을 links와 함께 다시 보낸다. */
  | { type: "skill.links"; name: string; action: "move" | "refresh"; links: string[] }
  | { type: "pack.written"; id: string }
  /** worktree: worktree에서 연 채팅이면 그 폴더와 가지. */
  /** fresh: 이어 열려던 터미널 세션에 대화가 없어 새 세션으로 열었다(가지고 있던 세션 id는 버린다). */
  | { type: "chat.ready"; workspaceId: string; chatId: string; worktree?: { cwd: string; branch: string }; fresh?: true; /** 직접 고른 가지의 worktree다. 화면은 기본값의 전체 허용을 켜지 않는다. */ untrusted?: true; /** 이 채팅에 끝나지 않은 목표가 있다. 화면은 되살린 채팅에 기본값을 넣지 않는다. */ hasGoal?: true; /** 비서가 돌리는 채팅에 붙었다. busy면 응답 중. */ hosted?: true; busy?: true; /** 이 채팅의 AI는 허용한 DB를 조회할 수 있다. */ db?: true }
  | { type: "chat.event"; workspaceId: string; chatId: string; event: ChatEvent }
  /** chat.rewind 결과. */
  | { type: "chat.rewind"; workspaceId: string; chatId: string; uuid: string; result: RewindView }
  /** chat.ready 뒤에 보낸다. permissionModes가 비면 권한 모드를 고를 수 없는 하네스. */
  | { type: "chat.options"; workspaceId: string; chatId: string; models: ModelOption[]; permissionModes: PermissionMode[] }
  | { type: "goal.update"; goal: Goal }
  /** 단계 채팅의 새 항목. 탭이 생기지 않게 chat.event와 따로 보낸다. chatId는 원래 채팅. */
  | { type: "relay.item"; workspaceId: string; chatId: string; goalId: string; run: number; item: TranscriptItem }
  | { type: "relay.log"; workspaceId: string; goalId: string; run: number; items?: TranscriptItem[]; error?: string }
  | ({ type: "limits"; spentUsd?: number; /** 도는 목표가 잡아 둔 금액을 뺀 오늘의 남은 금액. */ leftUsd?: number; error?: string } & GoalLimitSettings)
  | { type: "rules"; rules: GoalRule[]; error?: string }
  | ({ type: "chief.state" } & ChiefState)
  | { type: "chief.compare"; goalId: string; view?: SquadCompare; error?: string; notice?: string }
  | { type: "chief.chat"; workspaceId: string; chatId: string }
  | { type: "chief.draft.confirm"; draftId: string; token: string; content: GoalDraftContent; project: { name: string; path: string } }
  | { type: "projects"; list: Project[] }
  | { type: "goal.list"; workspaceId: string; goals: Goal[] }
  /** goal.refine 결과: text나 error 중 하나. relayHint는 이어달리기를 권하는지와 이유. */
  | { type: "goal.refine"; workspaceId: string; id: string; text?: string; error?: string; relayHint?: RelayHint }
  | { type: "squad.compare"; workspaceId: string; squadId: string; taskId: string; view?: SquadCompare; error?: string; notice?: string }
  | { type: "squad.update"; squad: Squad }
  | { type: "squad.list"; workspaceId: string; squads: Squad[] }
  | ({ type: "accounts" } & Accounts)
  /** stage: 이어달리기 단계가 물었으면 그 단계 이름. */
  | { type: "permission.request"; workspaceId: string; chatId: string; id: string; tool: string; server?: string; input?: unknown; stage?: string; /** 목표의 비서가 답하지 않고 사람에게 넘긴 이유. */ why?: string }
  /** 권한 요청이 끝났다(맥이나 폰에서 답했거나, 채팅이 닫혔거나, 목표가 멈췄다). 다른 화면에 남은 카드를 치운다. */
  | { type: "permission.done"; workspaceId: string; chatId: string; id: string }
  /** 폰에만 알린다: 채팅 이름이 바뀌었다 / 채팅이 닫혔다. */
  | { type: "chat.title"; workspaceId: string; chatId: string; title?: string }
  | { type: "chat.closed"; workspaceId: string; chatId: string }
  /** replay = 다시 붙은 화면에 보내는 지난 출력 전체(화면을 비우고 그린다). */
  | { type: "term.data"; termId: string; data: string; replay?: true }
  /** 셸이 스스로 끝났다(exit, ^D). code: 종료 코드(신호로 끝났으면 없음). */
  | { type: "term.exit"; termId: string; code?: number }
  /** term.profile.get 응답. iTerm 설정을 읽지 못하면 null(앱 기본 모양을 쓴다). */
  | { type: "term.profile"; profile: TermProfile | null }
  /** usage.get 응답. 로그인 전·API 키 사용이라 조회할 수 없으면 보내지 않는다. */
  | { type: "usage"; claude: UsageLimits }
  | { type: "usage.stats"; days: number; progress?: { done: number; total: number }; stats?: UsageStats; error?: string }
  /** cpu: 앱 프로세스 트리의 CPU 합(%, 코어 하나 = 100). memMb: 메모리(RSS) 합. */
  | { type: "stats"; cpu: number; memMb: number }
  | { type: "history"; workspaceId: string; sessions: SessionSummary[] }
  /** query: 어느 검색의 답인지(입력이 바뀌는 동안 늦게 온 답을 버리려고). */
  | { type: "history.search"; workspaceId: string; query: string; hits: SessionHit[] }
  /** resume으로 연 채팅의 지난 대화. chat.ready 전에 보낸다. */
  | { type: "chat.transcript"; workspaceId: string; chatId: string; items: TranscriptItem[] }
  | { type: "commands"; workspaceId: string; list: CommandInfo[] }
  /** status null = git 저장소가 아니다. */
  | { type: "git"; workspaceId: string; status: GitStatus | null }
  | { type: "ports"; workspaceId: string; ports: number[] }
  /** diff null = 바뀐 게 없거나 바이너리. */
  | { type: "git.diff"; workspaceId: string; path: string; diff: FileDiff | null; image?: ImageDiff; discard?: { rev: string; kind: "hunk" | "newFile" | "deleted"; staged?: number[] } | { reason: string } }
  | { type: "git.diffAll"; workspaceId: string; diffs: FileDiff[]; truncated?: true }
  /** pr null = PR이 없거나 gh를 쓸 수 없음. */
  /** checks: CI 체크(GitHub Actions 등). url은 https일 때만. */
  | { type: "git.pr"; workspaceId: string; pr: { number: number; title: string; url: string; state: string; checks: { name: string; state: "pass" | "fail" | "pending" | "skip"; url?: string }[] } | null; help?: string }
  | { type: "git.issue"; workspaceId: string; number: number; issue: { number: number; title: string; body: string; url: string } | null }
  /** null이면 못 읽었다(gh 없음·로그인 전·GitHub 저장소 아님). */
  | { type: "git.issues"; workspaceId: string; issues: IssueCard[] | null }
  | { type: "ssh.hosts"; hosts: string[] }
  | { type: "mcp.user"; servers: UserMcpServer[] }
  | { type: "bots"; list: BotStatus[] }
  /** worktree 채팅을 열기 전 준비의 진행. done이면 곧 chat.ready가 온다. skipped는 직접 고른 가지라 아무것도 하지 않은 것. */
  | { type: "chat.setup"; workspaceId: string; chatId: string; worktree: string; state: "ask" | "running" | "failed" | "skipped" | "done"; message?: string; output?: string; ask?: SetupAsk }
  | { type: "worktree.setup"; workspaceId: string; setup: WorktreeSetup; saved?: true; error?: string }
  | { type: "worktrees"; workspaceId: string; list: { name: string; branch: string; path: string; dirty: boolean; label?: string; untrusted?: true }[]; error?: string; removed?: string; failed?: string }
  /** checkedOut: 이미 어느 worktree에 체크아웃돼 새로 꺼낼 수 없다. remote면 name이 "origin/이름". */
  | { type: "branches"; workspaceId: string; list: { name: string; remote: boolean; checkedOut: boolean }[] }
  /** git.push 결과. branch는 요청한 가지, done과 error 중 하나. */
  | { type: "git.push"; workspaceId: string; branch: string; done?: { remote: string; upstreamSet?: true; upstream?: string }; error?: string }
  | { type: "git.prDraft"; workspaceId: string; draft?: { branch: string; base: string; title: string; body: string; ai: boolean }; error?: string }
  | { type: "git.prCreate"; workspaceId: string; url?: string; error?: string }
  | { type: "git.ciLog"; workspaceId: string; result?: { number: number; checks: { name: string; url?: string; log?: string; note?: string }[]; more: string[] }; error?: string }
  | { type: "git.prComments"; workspaceId: string; result?: { number: number; comments: PrComment[]; more?: true }; error?: string }
  | { type: "git.discard"; workspaceId: string; path: string; error?: string }
  /** git.commit 결과. error가 없으면 커밋됐다. */
  | { type: "git.commit"; workspaceId: string; error?: string }
  /** git.suggest 결과: message나 error 중 하나. */
  | { type: "git.suggest"; workspaceId: string; message?: string; error?: string }
  /** names: 폴더(끝에 "/") 먼저. error가 있으면 names는 []. */
  | { type: "tree"; workspaceId: string; dir: string; names: string[]; error?: string; worktree?: string }
  /** error가 있으면 view 없음. */
  | { type: "file.view"; workspaceId: string; path: string; view?: FileView; error?: string; worktree?: string }
  /** error가 없으면 path 파일이 있다. existed면 새로 만들지 않았다. */
  | { type: "file.create"; workspaceId: string; path: string; existed?: true; error?: string }
  /** 성공하면 저장한 뒤의 내용(view), 실패하면 error. */
  | { type: "file.save"; workspaceId: string; path: string; view?: FileView; error?: string; worktree?: string }
  /** truncated: 파일이 많아 앞부분만(얕은 폴더 먼저). */
  | { type: "files.all"; workspaceId: string; paths: string[]; truncated?: true; worktree?: string }
  | { type: "error"; message: string };

/** 동시에 도는 목표 수와 하루 비용의 상한. */
export interface GoalLimitSettings {
  maxConcurrent: number;
  dailyUsd: number;
}

/** 서버가 연 적 있는 폴더. */
export interface Project {
  id: string;
  name: string;
  path: string;
  /** 한 줄. 저장소에서 읽은 것일 수 있어 지시가 아니라 자료다. */
  description: string;
  lastUsedAt: number;
}

export type GoalStatus = "scheduled" | "running" | "deciding" | "waiting-user" | "paused" | "done" | "stopped" | "failed";

export interface RelayHint {
  relay: boolean;
  reason: string;
}

/** 이어달리기의 한 단계. 시작할 때의 작업 모드 값을 복사해 둔다. */
export interface RelayStage {
  name: string;
  model: string;
  effort?: string;
}
/** 단계를 한 번 돌린 것(새 세션 하나). */
export interface RelayRun {
  /** stages의 위치. */
  stage: number;
  /** 그 단계의 몇 번째 회차인지(1부터). */
  round: number;
  /** running은 지금 회차다. 목표가 멈췄는지는 목표의 status를 본다. */
  status: "running" | "done" | "failed";
  /** 받은 바통. 첫 단계에는 없다. */
  baton?: string;
  sessionId?: string;
  steps: number;
  costUsd: number;
  /** 지금 하는 일 한 줄. */
  line?: string;
}
export interface RelayState {
  stages: RelayStage[];
  /** 모든 단계의 권한 모드(시작할 때 원래 채팅의 값). */
  permissionMode: PermissionMode;
  /** 지금 단계의 stages 위치. */
  current: number;
  /** 앞 단계로 되돌아간 횟수. */
  backs: number;
  runs: RelayRun[];
}

/** 규칙을 거는 요청의 종류. Bash면 command, 파일 수정 도구면 dir(프로젝트 안의 폴더, 맨 위는 "."). */
export interface RuleSubject {
  tool: string;
  command?: string;
  dir?: string;
}

/** 사용자가 확인해 저장한 규칙. project = 워크스페이스의 실제 경로. */
export type GoalRule = { id: string; project: string; enabled: boolean; createdAt: number } & (
  | ({ type: "permission"; allow: boolean } & RuleSubject)
  | { type: "answer"; text: string }
);

/** 같은 답이 이어져 "늘 허용(거부)할까요?"를 묻는 제안. */
export type RuleOffer = RuleSubject & { id: string; allow: boolean };

export interface Goal {
  id: string;
  workspaceId: string;
  chatId: string;
  /** 작업 채팅이 도는 폴더(worktree면 그 경로). */
  cwd: string;
  text: string;
  /** 도는 중에 사용자가 덧붙인 일. 원래 목표와 함께 모두 이뤄야 끝난다. */
  added?: string[];
  /** ask-user(B): 권한은 사람에게. auto(A): 비서가 권한까지 답한다. */
  autonomy: "ask-user" | "auto";
  /** 비서 모델. */
  model: string;
  step: number;
  maxSteps: number;
  costUsd: number;
  /** 금액을 알 수 없는 실행이 있었다(Codex 등). costUsd는 아는 금액만 더한 것이다. */
  costUnknown?: boolean;
  maxUsd?: number;
  /** 비서가 done을 골라도 이 명령이 통과해야 끝난다. */
  verify?: string;
  /** 작업이 cwd가 아닌 같은 저장소의 worktree에서 이뤄졌다. 완료 검사와 변경 요약은 여기서 본다. */
  workDir?: string;
  /** 직전 완료 검사에서 실패한 테스트 줄. 앞 단계를 다녀와도 같으면 멈춘다. */
  lastFailed?: string;
  /** 예약 시작 시각(epoch ms). 그때까지 status는 scheduled. 앱이 꺼져 있으면 시작하지 않는다. */
  startAt?: number;
  /** 매일 같은 시각에 다시 예약한다. 완료했을 때만 이어진다. */
  repeat?: "daily";
  /** 예약 시각이 아직 오지 않아 한 번도 돌지 않았다. */
  waiting?: boolean;
  status: GoalStatus;
  /** 폰·봇에서 온 말이 섞였다. 이 목표의 턴은 DB를 조회하지 않는다. 서버만 정한다. */
  phone?: true;
  /** 사용량 한도로 멈춘 목표를 자동으로 재개하는 시각(epoch ms). */
  resumeAt?: number;
  pauseReason?: string;
  /** 비서가 ask_user로 물은 질문. */
  question?: string;
  /** 작업 채팅이 믿지 않는 worktree에서 돈다. 규칙을 만들지도 쓰지도 않는다. */
  untrusted?: true;
  /** 아직 답하지 않은 규칙 제안. */
  offers?: RuleOffer[];
  /** 규칙 파일을 읽지 못했다. 이 동안은 규칙 없이 사람에게 묻는다. */
  ruleError?: string;
  /** 있으면 이어달리기 목표다. */
  relay?: RelayState;
  log: { at: number; step: number; action: string; note: string }[];
  createdAt: number;
  updatedAt: number;
}

export type SquadStatus = "planning" | "awaiting-approval" | "running" | "judging" | "paused" | "done" | "partial" | "stopped" | "failed";

/** 분업 목표의 하위 작업. 시작하면 worktree 채팅 하나와 Goal 하나가 생긴다. */
export interface SquadTask {
  id: string;
  /** worktree 이름(가지 gaon/<name>)이자 채팅 이름. */
  name: string;
  text: string;
  chatId?: string;
  goalId?: string;
  /** paused도 슬롯을 차지한다. done·failed·stopped만 슬롯을 비운다. */
  status: "queued" | "running" | "paused" | "done" | "failed" | "stopped";
  /** 시작·재개하지 못한 이유. */
  error?: string;
  /** 현재 가지에 합친 기록. tree가 지금 하위 작업의 트리와 같으면 다시 합치지 않는다. */
  merged?: Merged;
}

/** 현재 가지(into)에 합친 기록. tree는 합친 내용. */
export interface Merged {
  into: string;
  commit: string;
  tree: string;
}
/** 목표 하나를 하위 작업 여러 개로 나눠 동시에(최대 3개) 돌린다. */
/** 합치기 전에 확인 창에 보인 것. */
export interface SquadSeen {
  /** 받을 현재 가지와 그 HEAD. */
  into: string;
  head: string;
  /** 하위 가지의 커밋과, 커밋 안 한 변경까지 담은 트리. */
  tip: string;
  tree: string;
}
export interface SquadFile {
  status: "A" | "M" | "D" | "R" | "C" | "T";
  path: string;
  from?: string;
  binary?: boolean;
  /** 아직 하위 가지에 커밋하지 않았다. */
  uncommitted?: boolean;
  /** git 무시 규칙에 걸리는 파일인데 담겨 있다. */
  ignored?: boolean;
}
export interface SquadCompare extends SquadSeen {
  branch: string;
  files: SquadFile[];
  diffs: FileDiff[];
  truncated?: boolean;
  conflicts: string[];
}
/** 분업을 시작할 때 정해 모든 하위 목표에 적용하는 값. */
export interface SquadOptions {
  autonomy?: "ask-user" | "auto";
  verify?: string;
}
export interface Squad extends SquadOptions {
  /** 사용량 한도가 풀려 종합 판단을 자동으로 다시 하는 시각(epoch ms). */
  resumeAt?: number;
  id: string;
  workspaceId: string;
  text: string;
  tasks: SquadTask[];
  /** 서버가 정한 동시 실행 상한(3 이하). */
  maxParallel: number;
  /** 하위 작업 전체 상한. 하위 작업 수로 나눠 각 Goal.maxUsd에 넣는다. */
  maxUsd?: number;
  /** 플래너·종합 판단 비용만. 하위 작업 비용은 각 Goal.costUsd에 있다. */
  costUsd: number;
  status: SquadStatus;
  pauseReason?: string;
  /** 종합 판단의 요약. */
  verdict?: string;
  createdAt: number;
  updatedAt: number;
}

export interface GoalStart {
  /** 단계마다 새 채팅이 이어받는다. permissionMode는 서버가 원래 채팅의 값으로 정한다. */
  relay?: { stages: RelayStage[]; permissionMode?: PermissionMode };
  text: string;
  autonomy?: Goal["autonomy"];
  maxSteps?: number;
  maxUsd?: number;
  model?: string;
  verify?: string;
  /** 이 시각(epoch ms)에 시작한다. 7일 이내. */
  startAt?: number;
  /** 매일 같은 시각에 다시 예약한다. 완료했을 때만 이어진다. */
  repeat?: "daily";
}

export interface Accounts {
  /** null = 기본 Claude 계정. */
  active: string | null;
  list: { name: string; dir: string }[];
}

/** 사용자가 Claude Code에 등록한 MCP 서버. 설정(주소·명령·환경 변수)은 보내지 않는다. */
export type UserMcpServer = { name: string; on: boolean };

export type ScopedSkill = { name: string; description: string; linked?: boolean; changed?: boolean };
