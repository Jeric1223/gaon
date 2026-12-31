import { useZoom, zoomKey } from "./zoom";
import { composeCiFix, composeReviewComments } from "./untrusted";
import { create } from "zustand";
import { localUrl, ownPorts } from "./localUrl";
import { type SavedChat, type SavedChats, loadLayout, pickLayout, restoreMsgs, savedChat } from "./layoutSave";
import type { PackConfirmation, SkillDraft } from "../../shared/maker";
import type { PackManifest } from "../../shared/pack";
import type { BundleItem, BundlePreview, TranscriptItem, GoalRule, ChiefModel, ChiefState, GoalDraftContent, GoalLimitSettings, Project, ApprovalView, ChatImage, CommandInfo, ChatEvent, ChatSettings, BoardCard, ClientMsg, FileDiff, FileView, ImageDiff, GitStatus, HarnessInfo, ModelOption, PackDiff, PackSummary, PermissionMode, RelayHint, RunSection, ServerMsg, SetupAsk, SquadCompare, SquadSeen, SquadOptions, SessionHit, SessionSummary, SourceData, UsageLimits, Goal, GoalStart, Accounts, Squad, IssueCard, BotPlatform, BotStatus, PhoneDevice, RewindView, UserMcpServer, ScopedSkill, DbToolInfo } from "../../shared/protocol";
import { composeReview, type DiffComment } from "./review";
import { quoteTerminal } from "./quote";
import { chiefNotification, lastReport, newReports } from "./chiefNotice";
import { goalAlert, goalMoving } from "../../shared/goalNotice";
import { askNotificationPermission, goalNotificationFor, notificationFor, showNotification, windowFocused } from "./notify";
import { type PaneLayout, type PaneTab, tabKey } from "./panes/model";
import { usePanes } from "./panes/store";
import { worktreeTabs } from "./worktreeRemove";
import { bindTerminalSocket, routeTerminal, useTerminals } from "./terminal/store";
import { bindDbSocket, dbConnected, routeDb, useDb } from "./db/store";
import { bypassByDefault, defaultSettings } from "./chatDefaults";
import { useDismissed } from "./dismissed";
import { connectSocket } from "./ws";
import { isOutsideSession, rememberOutside } from "./outsideSessions";
import type { Attachment } from "./attach";

export type NoticeKind = "needs-login" | "not-installed" | "limit" | "refused" | "failed";
/** 비교 창 하나의 상태. busy는 답을 기다리는 중. */
export interface CompareState {
  view?: SquadCompare;
  error?: string;
  notice?: string;
  busy?: boolean;
}
export interface Permission {
  id: string;
  tool: string;
  server?: string;
  input?: unknown;
  /** 이어달리기의 단계가 물었으면 그 단계 이름. */
  stage?: string;
  /** 화면이 받은 순서(시각, ms). "답할 것"이 오래된 순으로 세운다. */
  at: number;
  /** 목표의 비서가 답하지 않고 넘긴 이유. */
  why?: string;
}
export interface ChatMessage {
  role: "user" | "assistant" | "tool";
  text: string;
  /** role이 user일 때 붙인 이미지. */
  images?: ChatImage[];
  /** 이하 role이 tool일 때만. */
  status?: "running" | "done" | "failed";
  toolId?: string;
  input?: unknown;
  /** DB 도구의 접속 이름·행 수·시간. */
  db?: DbToolInfo;
  /** 펼쳐서 물어본 결과. missing은 서버 기록에서 밀려난 것. */
  result?: { output?: string; hidden?: true; missing?: true };
  /** 서브에이전트 도구일 때 그 안에서 부른 도구 수와 마지막 호출. */
  sub?: { count: number; last: { name: string; input?: unknown } };
  /** role이 user일 때, 파일을 이 메시지 전으로 되돌리는 데 쓰는 id. 없으면 되돌릴 기준이 없다. */
  uuid?: string;
  /** 보낸(답이 시작된) 시각(ms). 이번 실행에 생긴 메시지만 있고, 지난 기록에서 불러온 메시지에는 없다. */
  at?: number;
}

export interface QueuedMsg {
  text: string;
  images?: ChatImage[];
}

/** 사용자 메시지(+이미지). 이미지가 없으면 키를 두지 않는다. */
const userMsg = (text: string, images?: ChatImage[]): ChatMessage => ({ role: "user", text, ...(images?.length ? { images } : {}), at: Date.now() });

/** 채팅 하나의 화면 상태. 워크스페이스·채팅 id 쌍(chatKey)마다 따로 가진다. */
export interface ChatState {
  requested: boolean;
  /** 이번 실행에서 이 채팅 턴들에 든 비용(USD) 합. */
  cost?: number;
  /** 하네스 세션 id. 연결이 끊겼다 붙으면 이 값으로 이어 연다. */
  sessionId?: string;
  /** 사용자가 붙인 채팅 이름. 없으면 첫 메시지로 제목을 만든다. */
  title?: string;
  /** 연결이 끊겨 서버 쪽 세션이 사라졌다. 워크스페이스가 다시 열리면 이어 연다. */
  stale?: true;
  ready: boolean;
  /** worktree 준비(chat.setup)의 진행·실패·건너뜀. */
  setup?: { state: "ask" | "running" | "failed" | "skipped"; worktree: string; message?: string; output?: string; ask?: SetupAsk };
  streaming: boolean;
  messages: ChatMessage[];
  pendingPermissions: Permission[];
  notice: { kind: NoticeKind; message: string } | null;
  /** 서버가 알려 준 선택지. 오기 전이거나 거부된 채팅이면 null. */
  options: { models: ModelOption[]; permissionModes: PermissionMode[] } | null;
  settings: ChatSettings;
  /** 마지막 턴 기준 컨텍스트 사용량 */
  context: { tokens: number; window?: number } | null;
  /** 응답 중에 입력한 메시지. 응답이 끝나면(done) 하나씩 보낸다. */
  queue: QueuedMsg[];
  /** "바로 보내기"로 중단을 보내고 끝나기를 기다리는 중. 그동안 또 중단을 보내면 새로 보낸 턴이 멈출 수 있다. */
  sendingNow?: true;
  /** 안 보고 있을 때 응답이 끝났다. 그 채팅을 열면 지운다. */
  unread: boolean;
  /** 이 채팅의 하네스(claude·codex·gemini). 없으면 앱에서 고른 기본 하네스. */
  harness?: string;
  /** 서버가 이 채팅의 AI에게 DB 도구를 실었다. #으로 테이블을 고를 수 있다. */
  db?: true;
  /** 비서가 시작해 서버의 호스트가 돌리는 채팅. */
  hosted?: true;
  /** 이 채팅의 세션을 채팅 대신 Claude 터미널로 보고 있다. id는 서버 터미널 id, 세션은 sessionId. 그동안 서버에는 채팅이 없다. */
  term?: { id: string };
  /** 설정을 직접 골랐거나 저장돼 있었다. 빈 설정이어도 저장해 다시 켤 때 기본값을 덮어 넣지 않는다. */
  chosen?: true;
  /** 설정이 기본값에서 왔다. 믿지 않는 worktree로 열리면 전체 허용을 거둔다. */
  defaulted?: true;
  /** 설정도 대화도 없이 되살린 채팅. 서버가 열면 지금의 기본값을 넣는다. */
  blank?: true;
  /** 세션 id를 받기 전에 끊긴 대화가 있었다. 빈 채팅으로 치지 않는다. */
  talked?: true;
  /** 직접 고른 가지라 전체 허용 기본값을 넣지 않았다. */
  withheld?: true;
  /** 업무 앱 화면에서 가져온 글로 연 채팅. 다시 켜도 전체 허용 기본값을 넣지 않는다. */
  outside?: true;
  /** git worktree에서 도는 채팅. name은 재연결 때 같은 worktree로 다시 열려고 기억하고, branch는 chat.ready가 알려 준다. */
  worktree?: { name: string; branch?: string; cwd?: string };
}
/** 열린 워크스페이스. id는 서버가 정한 workspaceId(폴더 실경로). */
export interface WorkspaceView {
  id: string;
  dir: string;
  /** 이 워크스페이스에서 열린 채팅 id(탭 순서) */
  chats: string[];
  activeChat: string;
  /** 일반 채팅(대화 전용) 워크스페이스. */
  chat?: boolean;
}

export const DEFAULT_CHAT = "main";
const EMPTY_CHAT: ChatState = { requested: false, ready: false, streaming: false, messages: [], pendingPermissions: [], notice: null, options: null, settings: {}, context: null, queue: [], unread: false };
/** 비서 화면이나 작업 보드가 작업 화면을 덮고 있다. */
export const covered = (s: Pick<State, "chiefOpen" | "boardOpen">) => s.chiefOpen || s.boardOpen;
export const chatKey = (workspaceId: string, chatId: string) => `${workspaceId}\n${chatId}`;
export const relayKey = (goalId: string, run: number) => `${goalId}:${run}`;

/** 기록 한 항목을 채팅 상태에 쌓는다. */
const replay = (c: ChatState, it: TranscriptItem): ChatState =>
  it.type === "user" ? { ...c, messages: [...c.messages, { role: "user", text: it.text, ...(it.uuid ? { uuid: it.uuid } : {}) }] } : onChatEvent(c, it);
export const entryKey = (workspaceId: string, entry: string, packId = "") => `${workspaceId}\n${packId}\n${entry}`;

export interface DataEntry {
  data: SourceData | null;
  error?: string;
}

/** 열려 있는 되돌리기 창. result가 없으면 서버를 기다리는 중. */
export interface RewindDialogState {
  workspaceId: string;
  chatId: string;
  uuid: string;
  applying?: true;
  result?: RewindView;
}

export interface State {
  rewind: RewindDialogState | null;
  /** 읽은 실행 기록(chatKey)과 고른 단계의 결과(chatKey\n회차\n도구 id). */
  runLogs: Record<string, RunSection[]>;
  runResults: Record<string, { output?: string; hidden?: true; missing?: true }>;
  /** 읽은 단계 대화(relayKey). 읽기 전용이라 메시지와 알림만 쓴다. */
  relayLogs: Record<string, ChatState>;
  /** 채팅 자리에 보고 있는 단계(키는 chatKey). */
  relayView: Record<string, { goalId: string; run: number }>;
  /** 설정 > 비서에서 보는 규칙. 열기 전에는 null. */
  goalRules: { rules: GoalRule[]; error?: string } | null;
  /** 에이전트가 낸 스킬·팩 제안. 사용자가 수락하거나 버릴 때까지 보관한다. */
  suggestion: { skill?: SkillDraft; pack?: PackManifest } | null;
  /** 마지막 저장 결과 안내 문구 */
  saved: string | null;
  /** 팩을 붙일 때 이미 있어 덮어쓰지 않은 것. 닫기 전까지 보인다. */
  packSkipped: { workspaceId: string; packId: string; files: string[] } | null;
  /** 폴더를 열며 팩을 다 받은 워크스페이스. 그전에는 저장해 둔 팩 탭을 지우지 않는다. */
  packsLoaded: Record<string, true>;
  /** 방금 만든 도구의 탭. 팩이 반영되면 채팅 옆 칸에 열고 지운다. */
  openTool: { workspaceId: string; packId: string; tabId: string } | null;
  /** 열린 채팅이 아직 모르는 새 스킬. */
  toolSkills: { skills: string[]; codex: boolean; worktree?: true } | null;
  /** 도구를 넣을 팩을 고르는 중. */
  toolChoice: { workspaceId: string; draftId: string; title: string; packs: { id: string; name: string }[] } | null;
  /** 팩을 고르지 않아 남은 도구. 팩 메뉴에서 다시 고른다. */
  pendingTools: Record<string, { id: string; title: string }[]>;
  /** 열려 있는 '묶어서 저장' 창. preview가 있으면 확인 단계, saved가 있으면 끝. */
  bundle: { workspaceId: string; items?: BundleItem[]; preview?: BundlePreview; error?: string; saved?: string; busy?: boolean } | null;
  approvals: ApprovalView[];
  /** 열린 승인 대화상자. nonce는 열 때마다 서버가 새로 발급한다. */
  dialog: { id: string; nonce: string; weekSpentKrw: number } | null;
  /** 폰 연결용 일회용 링크(서버가 발급). 폰 설정을 떠나면 null. paired는 이 링크로 연결된 폰의 이름. */
  phonePair: { link: string; expiresAt: number; pairId?: string; paired?: string } | null;
  /** 연결된 폰. 받기 전에는 null. */
  phones: PhoneDevice[] | null;
  /** entryKey(워크스페이스, entry) → 위젯 HTML */
  entries: Record<string, { html?: string; error?: string }>;
  /** 알림 등 화면 밖에서 채팅이나 비서를 열 때마다 1 는다. 설정 화면을 닫고 채팅 탭을 앞으로 가져온다. */
  revealed: number;
  /** chatKey → 그 채팅의 가장 최근 목표. */
  goals: Record<string, Goal>;
  /** 답을 기다리는 목표(goalId)의 질문과 처음 본 순서. */
  goalAsked: Record<string, { question: string; at: number }>;
  /** 워크스페이스별 목표 전체(지난 것 포함). */
  goalHistory: Record<string, Goal[]>;
  /** 워크스페이스별 분업(지난 것 포함). */
  squads: Record<string, Squad[]>;
  /** 열어 본 분업 하위 작업의 비교(열쇠 = 분업 id/작업 id). busy면 답을 기다리는 중. */
  squadCompare: Record<string, CompareState>;
  /** 비서의 끝난 worktree 목표(goalId)의 비교. */
  chiefCompare: Record<string, CompareState>;
  accounts?: Accounts;
  /** 워크스페이스별 지난 세션 목록(history.list 응답). */
  history: Record<string, SessionSummary[]>;
  /** 워크스페이스별 현재 가지의 PR(git.pr 응답). */
  gitPr: Record<string, Extract<ServerMsg, { type: "git.pr" }>["pr"]>;
  /** PR을 못 읽은 까닭이 원격·gh일 때의 할 일. */
  gitPrHelp: Record<string, string>;
  /** 워크스페이스별 worktree로 꺼낼 수 있는 가지(branches 응답). */
  branches: Record<string, Extract<ServerMsg, { type: "branches" }>["list"]>;
  /** 워크스페이스별 마지막으로 읽은 이슈(git.issue 응답). issue가 null이면 못 읽었다. */
  /** 워크스페이스 폴더에서 열린 포트(ports 응답). */
  ports: Record<string, number[]>;
  gitIssue: Record<string, { number: number; issue: Extract<ServerMsg, { type: "git.issue" }>["issue"] }>;
  /** 워크스페이스별 이슈 칸반 목록(git.issues 응답). null이면 못 읽었다. */
  gitIssues: Record<string, IssueCard[] | null>;
  /** 워크스페이스별 마지막 목표 다듬기 결과. */
  goalRefined: Record<string, { id: string; text?: string; error?: string; relayHint?: RelayHint }>;
  /** 원격 터미널을 열 수 있는 ~/.ssh/config Host. 받기 전에는 null. */
  sshHosts: string[] | null;
  /** 개인 MCP 서버. 아직 못 받았으면 null. */
  userMcp: UserMcpServer[] | null;
  /** 설정 > 스킬의 목록. 아직 못 받았으면 null. */
  skillScopes: { shared: ScopedSkill[]; project: ScopedSkill[] } | null;
  /** 원본 경로 확인을 기다리는 링크 스킬. */
  skillLinks: { name: string; action: "move" | "refresh"; links: string[] } | null;
  /** 봇 연결 상태(bots 응답). 받기 전에는 null. */
  bots: BotStatus[] | null;
  /** 워크스페이스별 worktree 준비 설정(worktree.setup 응답). */
  worktreeSetup: Record<string, Omit<Extract<ServerMsg, { type: "worktree.setup" }>, "type" | "workspaceId">>;
  /** 워크스페이스별 가온 worktree 목록(worktrees 응답). error는 마지막 삭제가 거부된 이유. */
  worktrees: Record<string, { list: Extract<ServerMsg, { type: "worktrees" }>["list"]; error?: string; failed?: string }>;
  /** 워크스페이스별 지난 세션 내용 검색. hits가 없으면 찾는 중. */
  historySearch: Record<string, { query: string; hits?: SessionHit[] }>;
  /** 워크스페이스별 컴포저 / 메뉴 항목. */
  commands: Record<string, CommandInfo[]>;
  /** 워크스페이스별 git 상태. null = 저장소 아님, 키 없음 = 아직 모름. */
  git: Record<string, GitStatus | null>;
  /** 워크스페이스별 Git 패널에서 열어 본 파일 diff. diff null = 바뀐 게 없거나 바이너리. */
  gitDiff: Record<string, { path: string; diff: FileDiff | null; image?: ImageDiff; discard?: Extract<ServerMsg, { type: "git.diff" }>["discard"] }>;
  /** 워크스페이스별 마지막 덩어리 버리기가 거부된 이유. */
  discardError: Record<string, { path: string; error: string }>;
  /** 한 화면 diff 탭에 보일 바뀐 파일 전부의 diff. */
  allDiffs: Record<string, { diffs: FileDiff[]; truncated?: true }>;
  /** 워크스페이스별 Git 패널 커밋 칸: 쓰는 중인 메시지, 기다리는 요청, 마지막 실패 이유. */
  commitBox: Record<string, { draft: string; busy?: "commit" | "suggest"; error?: string }>;
  /** 워크스페이스별 PR 만들기 창. url이 있으면 만든 뒤. */
  prBox: Record<string, { loading?: true; form?: { branch: string; base: string; title: string; body: string; ai: boolean }; draft?: boolean; creating?: true; error?: string; url?: string }>;
  /** 워크스페이스별 "채팅에서 고치기". chatId는 누를 때 보던 채팅. filled면 입력창에 넣었다. */
  ciBox: Record<string, { chatId: string; busy?: true; error?: string; filled?: true }>;
  /** 워크스페이스별 리뷰 코멘트 고르기 창. chatId는 창을 연 때 보던 채팅. */
  reviewBox: Record<string, ReviewBox>;
  /** 워크스페이스별 마지막 push. 그 가지를 보고 있을 때만 보여 준다. */
  pushBox: Record<string, { branch: string; busy?: true; done?: Extract<ServerMsg, { type: "git.push" }>["done"]; error?: string }>;
  /** 워크스페이스별, 아직 채팅에 넣지 않은 diff 줄 코멘트. */
  diffComments: Record<string, DiffComment[]>;
  /*
   * 파일 상태 네 가지(tree·openFiles·drafts·allFiles)는 fileRootKey(워크스페이스, worktree)로 나눠 둔다.
   * worktree 안의 같은 경로는 원래 폴더의 파일과 다른 파일이다.
   */
  /** 파일 탐색기 폴더 목록(키: 폴더 경로, "" = 루트). */
  tree: Record<string, Record<string, { names: string[]; error?: string }>>;
  /** 경로 → 파일 탭 내용. 탭마다 따로 받는다. */
  openFiles: Record<string, Record<string, FileState>>;
  /** 파일별 저장하지 않은 편집. base = 편집을 시작할 때의 내용. 화면을 옮겨도 남고 앱을 끄면 사라진다. */
  drafts: Record<string, Record<string, { base: string; text: string }>>;
  /** ⌘P 빠른 열기 파일 목록. */
  allFiles: Record<string, { paths: string[]; truncated?: true }>;
  /**
   * 워크스페이스별로 사용자가 파일 탐색기에서 직접 고른 곳(worktree 이름, "" = 원래 폴더). 채팅을 바꾸면 지운다.
   * 실제로 보는 곳은 fileRootOf: 고른 곳이 없으면 보고 있는 채팅의 worktree.
   */
  fileRoot: Record<string, string>;
  /** 컴포저에 넣을 글. n이 바뀔 때마다 Chat이 한 번 받아 간다. */
  /** key의 채팅만 받는다. 칸을 나눠 채팅이 여럿 떠 있어도 하나에만 들어간다. */
  composerFill: { text: string; n: number; key: string } | null;
  /** 대상 채팅(chatKey)이 정해진 입력창 채우기. 그 채팅의 컴포저만 가져간다. */
  composerFor: Record<string, string>;
  /** 채팅별로 목표 상자를 열어 채울 글(업무 앱에서 "목표로 맡기기"). 시작은 사용자가 누른다. */
  goalFor: Record<string, string>;
  /** 대상 채팅의 컴포저에 붙일 이미지(고른 요소의 화면). */
  composerImages: Record<string, Attachment[]>;
  files: Record<string, { names: string[]; error?: string }>;
  /** 폴더 선택창(브라우저) 현재 목록. null이면 닫힘. */
  browse: { path: string; parent: string | null; entries: { name: string; kind: "dir" }[]; error?: string } | null;
  /** source → 마지막 data.get 결과. 키가 없으면 로딩 중. */
  data: Record<string, DataEntry>;
  connected: boolean;
  packs: PackSummary[];
  harnesses: HarnessInfo[];
  harness: string | null;
  /** 워크스페이스별로 고른 팩 탭(어느 팩의 탭인지 포함). 없으면 채팅 탭을 보여 준다. */
  packTab: Record<string, { packId: string; tabId: string }>;
  /** 팩 만들기 직후, 채팅이 열리면 자동으로 보낼 첫 문장. 워크스페이스별. */
  firstMessage: Record<string, string>;
  /** 워크스페이스별로 붙은 팩들(붙인 순서). 빈 배열 = 확인했더니 없음. error는 pack.json을 못 읽은 경우. */
  wsPacks: Record<string, WsPack[]>;
  /** 워크스페이스별로 승인을 기다리는 팩 변경(서버의 pack.confirm). 키 = 팩 id. */
  packConfirm: Record<string, Record<string, { fingerprint: string; diff: PackDiff; fresh?: string }>>;
  workspaceDir: string | null;
  /** 워크스페이스별·팩별로 저장된 비밀 이름(값은 받지 않는다). */
  secretNames: Record<string, Record<string, string[]>>;
  workspaces: WorkspaceView[];
  activeWorkspace: string | null;
  chats: Record<string, ChatState>;
  /** 채팅과 무관한 서버 오류(폴더 열기 실패 등) */
  notice: { kind: NoticeKind; message: string } | null;
  /** 마지막으로 받은 Claude 요금제 사용량과 받은 시각(ms). 조회할 수 없으면 null. */
  usage: { claude: UsageLimits; at: number } | null;
  /** 사용량 분석의 진행과 결과. 창을 닫으면 비운다. */
  usageStats: Extract<ServerMsg, { type: "usage.stats" }> | null;
  limits: Extract<ServerMsg, { type: "limits" }> | null;
  /** 마지막 file.create의 답. */
  fileCreate: Extract<ServerMsg, { type: "file.create" }> | null;
  /** 앱 안에서 연 설정 화면의 자리. main.tsx가 받아 열고 비운다. */
  settingsRequest: "chief" | "agent" | null;
  /** 총괄 비서 대화(서버가 주인)와 그 화면을 보고 있는지, 쓰던 글. */
  chief: ChiefState | null;
  chiefOpen: boolean;
  /** 작업 보드가 열려 있다. 비서 화면과 함께 열리지 않는다. */
  boardOpen: boolean;
  /** 마지막으로 받은 보드. 끊기면 비운다. */
  board: BoardCard[] | null;
  /** 비서 화면이 실제로 그려져 있다(설정 화면이 덮으면 false). */
  chiefShown: boolean;
  chiefDraft: string;
  /** 초안 → 시작하기 전에 서버가 되물은 것(완료 검사 명령 확인). */
  chiefConfirm: Record<string, Extract<ServerMsg, { type: "chief.draft.confirm" }>>;
  projects: Project[] | null;
  /** 앱 전체 CPU(%)·메모리(MB). 상태 표시줄이 주기적으로 묻는다. */
  stats: { cpu: number; memMb: number } | null;
}

/** 워크스페이스에 붙은 팩 하나. */
export interface WsPack {
  id: string;
  manifest: PackManifest;
  error?: string;
}
const NO_PACKS: WsPack[] = [];
// useStore 셀렉터가 렌더마다 새 배열을 돌려주면 무한 렌더가 되므로 빈 값은 하나를 공유한다.
const NO_NAMES: string[] = [];

export const activeWorkspaceView = (s: State): WorkspaceView | undefined => s.workspaces.find((w) => w.id === s.activeWorkspace);
/** 활성 워크스페이스에 붙은 팩 매니페스트. */
/** 활성 워크스페이스에 붙은 팩들. */
export const activePacks = (s: State): WsPack[] => (s.activeWorkspace ? s.wsPacks[s.activeWorkspace] ?? NO_PACKS : NO_PACKS);
/** 활성 워크스페이스에서 저장된 비밀 이름. */
export const secretsOf = (s: State, packId: string): string[] => (s.activeWorkspace ? s.secretNames[s.activeWorkspace]?.[packId] ?? NO_NAMES : NO_NAMES);
/** 지금 고른 팩 탭과 그 팩. 고른 탭이 없거나 사라졌으면 null. */
export const activeTab = (s: State): { pack: WsPack; tab: PackManifest["tabs"][number] } | null => {
  const sel = s.activeWorkspace ? s.packTab[s.activeWorkspace] : undefined;
  const pack = activePacks(s).find((p) => p.id === sel?.packId);
  const tab = pack?.manifest.tabs.find((t) => t.id === sel?.tabId);
  return pack && tab ? { pack, tab } : null;
};
/** 지금 보여 줄 승인 요청 하나(여러 팩이 기다리면 먼저 온 것). */
export const activeConfirm = (s: State): { packId: string; fingerprint: string; diff: PackDiff; fresh?: string } | null => {
  const e = Object.entries((s.activeWorkspace && s.packConfirm[s.activeWorkspace]) || {})[0];
  return e ? { packId: e[0], ...e[1] } : null;
};
/** 채팅 하나의 상태(chatId를 안 주면 활성 채팅). 아직 열지 않았으면 빈 상태. */
export const selectChat = (s: State, chatId?: string): ChatState => {
  const w = activeWorkspaceView(s);
  return (w && s.chats[chatKey(w.id, chatId ?? w.activeChat)]) || EMPTY_CHAT;
};

/** 지금 화면에 보이는 채팅인지(활성 워크스페이스의 활성 탭). */
export const isVisibleChat = (s: State, workspaceId: string, chatId: string) => {
  const w = activeWorkspaceView(s);
  return w?.id === workspaceId && w.activeChat === chatId;
};

export type ChatStatus = "waiting" | "working" | "unread" | "done" | "idle";
const STATUS_ORDER: ChatStatus[] = ["waiting", "working", "unread", "done", "idle"];

/** 탭·사이드바의 상태 점. 급한 것부터: 승인 대기 > 응답 중 > 안 읽은 완료 > 완료 > 빈 채팅. */
export function chatStatus(c: ChatState | undefined): ChatStatus {
  if (!c) return "idle";
  if (c.pendingPermissions.length > 0) return "waiting";
  if (c.streaming) return "working";
  if (c.unread) return "unread";
  return c.messages.length > 0 ? "done" : "idle";
}

/** 워크스페이스의 채팅 중 가장 급한 상태. */
export function workspaceStatus(s: State, w: WorkspaceView): ChatStatus {
  const all = w.chats.map((id) => STATUS_ORDER.indexOf(chatStatus(s.chats[chatKey(w.id, id)])));
  return STATUS_ORDER[Math.min(STATUS_ORDER.length - 1, ...all)]!;
}

/** 활성 워크스페이스의 활성 채팅에서 읽지 않음 표시를 지운다. */
function markSeen(s: State): State {
  const w = activeWorkspaceView(s);
  const key = w && chatKey(w.id, w.activeChat);
  const c = key ? s.chats[key] : undefined;
  return key && c?.unread ? { ...s, chats: { ...s.chats, [key]: { ...c, unread: false } } } : s;
}

/** 서버가 보내지 않고 웹이 스스로 상태에 반영하는 사건. */
export type LocalMsg =
  | { type: "local.connected"; connected: boolean }
  | { type: "local.permission.answered"; id: string }
  | { type: "local.notice.dismiss"; chatId?: string }
  | { type: "local.chief"; open: boolean }
  | { type: "local.usageStats.clear" }
  | { type: "local.board"; open: boolean }
  | { type: "local.chiefShown"; shown: boolean }
  | { type: "local.revealed" }
  | { type: "local.chiefDraft"; text: string }
  /** 되돌리기 창. blocked면 서버에 묻지 않고 이유만 보인다. */
  | { type: "local.rewind.open"; workspaceId: string; chatId: string; uuid: string; blocked?: string }
  | { type: "local.rewind.apply" }
  | { type: "local.rewind.close" }
  | { type: "local.relay.view"; key: string; view: { goalId: string; run: number } | null }
  | { type: "local.harness"; id: string }
  | { type: "local.pack.confirm.dismiss"; workspaceId: string; packId: string }
  | { type: "local.user"; text: string; images?: ChatImage[]; chatId?: string }
  | { type: "local.chatRequested"; settings?: ChatSettings }
  | { type: "local.git.draft"; workspaceId: string; draft: string }
  | { type: "local.git.busy"; workspaceId: string; busy: "commit" | "suggest" }
  | { type: "local.workspace.select"; id: string }
  | { type: "local.chat.new"; workspaceId: string; chatId: string; worktree?: string; sessionId?: string; harness?: string; settings?: ChatSettings; defaulted?: true; withheld?: true; outside?: true }
  /** 채팅을 터미널로 보거나(term) 채팅으로 되돌린다(null). 실제 전환은 term.open·chat.open이 한다. */
  | { type: "local.chat.term"; workspaceId: string; chatId: string; term: { id: string; session: string } | null }
  /** 지난 실행에서 열어 두었던 채팅 탭을 되살린다. */
  | ({ type: "local.chats.restore"; workspaceId: string } & SavedChats)
  | { type: "local.chat.select"; workspaceId: string; chatId: string }
  | { type: "local.chat.rename"; workspaceId: string; chatId: string; title: string }
  | { type: "local.packTab"; workspaceId: string; tab: { packId: string; tabId: string } | null }
  | { type: "local.first"; workspaceId: string; text: string | null }
  | { type: "local.chat.closed"; workspaceId: string; chatId: string }
  | { type: "local.chief.compare"; goalId: string; keep?: boolean }
  | { type: "local.squad.compare"; squadId: string; taskId: string; keep?: boolean }
  | { type: "local.chat.configure"; workspaceId: string; chatId: string; settings: ChatSettings }
  | { type: "local.queue.add"; workspaceId: string; chatId: string; text: string; images?: ChatImage[] }
  | { type: "local.queue.remove"; workspaceId: string; chatId: string; index: number }
  /** 대기열 맨 앞을 사용자 메시지로 옮긴다. 실제 전송은 스토어 액션이 한다. */
  | { type: "local.queue.send"; workspaceId: string; chatId: string }
  | { type: "local.queue.now"; workspaceId: string; chatId: string; index: number }
  | { type: "local.approval.close" }
  | { type: "local.suggestion.dismiss" }
  | { type: "local.packSkipped.dismiss" }
  | { type: "local.tool.opened" }
  | { type: "local.tool.skills.dismiss" }
  | { type: "local.tool.choice.done" }
  | { type: "local.bundle.open"; workspaceId: string }
  | { type: "local.bundle.wait" }
  | { type: "local.bundle.back" }
  | { type: "local.bundle.close" }
  | { type: "local.browse.clear" }
  | { type: "local.phonePair.clear" }
  | { type: "local.comment.add"; workspaceId: string; comment: DiffComment }
  | { type: "local.comment.remove"; workspaceId: string; id: string }
  /** 코멘트를 묶어 컴포저에 채우고 목록을 비운다. 보내는 건 사용자가 한다. */
  | { type: "local.comment.toChat"; workspaceId: string }
  | { type: "local.composerFill.taken" }
  | { type: "local.composerFor"; key: string; text: string }
  | { type: "local.composerFor.taken"; key: string }
  | { type: "local.goalFor"; key: string; text: string }
  | { type: "local.goalFor.taken"; key: string }
  | { type: "local.composerImage"; key: string; image: Attachment }
  | { type: "local.composerImages.taken"; key: string }
  | { type: "local.setup.open"; workspaceId: string }
  | { type: "local.discard"; workspaceId: string }
  | { type: "local.review.open"; workspaceId: string; chatId: string }
  | { type: "local.review.close"; workspaceId: string }
  | { type: "local.review.pick"; workspaceId: string; id: number }
  | { type: "local.review.fill"; workspaceId: string }
  | { type: "local.git.push"; workspaceId: string; branch: string }
  | { type: "local.pr.open"; workspaceId: string }
  | { type: "local.pr.edit"; workspaceId: string; title?: string; body?: string; draft?: boolean }
  | { type: "local.pr.creating"; workspaceId: string }
  | { type: "local.pr.close"; workspaceId: string }
  | { type: "local.ci.request"; workspaceId: string; chatId: string }
  | { type: "local.composerFill"; text: string }
  /** path null = 뷰어 닫기. */
  | { type: "local.file.close"; workspaceId: string; path: string; worktree?: string }
  | { type: "local.file.draft"; workspaceId: string; path: string; draft: { base: string; text: string } | null; worktree?: string }
  | { type: "local.file.saving"; workspaceId: string; path: string; worktree?: string }
  | { type: "local.fileRoot"; workspaceId: string; worktree?: string }
  | { type: "local.history.search"; workspaceId: string; query: string };

/**
 * 이 메시지로 알릴 상태가 된 목표와 그 전 모습. s는 메시지를 반영하기 전이다.
 * goal.list는 이 화면이 알던 목표만 본다: 연결이 끊긴 사이 바뀐 것은 알리고, 앱을 켤 때 읽은 지난 목표는 알리지 않는다(폰 푸시도 goal.update만 알린다).
 */
function goalChanges(s: State, m: Extract<ServerMsg, { type: "goal.update" | "goal.list" }>): { goal: Goal; before?: Goal }[] {
  return (m.type === "goal.update" ? [m.goal] : m.goals).flatMap((goal) => {
    const before = s.goalHistory[goal.workspaceId]?.find((x) => x.id === goal.id);
    return (before || m.type === "goal.update") && goalAlert(before, goal) ? [{ goal, before }] : [];
  });
}

let lastArrival = 0;
/** 받은 순서대로 늘 커지는 시각. 같은 ms에 온 것도 뒤에 붙는다. */
const arrival = () => (lastArrival = Math.max(Date.now(), lastArrival + 1));

/** 질문이 그대로면 처음 본 순서를 지키고, 새 질문이면 끝에 붙인다. */
function withAsked(asked: State["goalAsked"], list: Goal[]): State["goalAsked"] {
  const next = { ...asked };
  for (const g of list) {
    if (g.status !== "waiting-user" || !g.question) delete next[g.id];
    else if (next[g.id]?.question !== g.question) next[g.id] = { question: g.question, at: arrival() };
  }
  return next;
}

/** 채팅마다 가장 나중에 만든 목표만 둔다. 늦게 온 옛 목표의 알림이 새 목표를 덮지 않는다. */
function withGoals(s: State, list: Goal[]): State {
  const goals = { ...s.goals };
  for (const g of list) {
    const key = chatKey(g.workspaceId, g.chatId);
    const now = goals[key];
    if (!now || now.id === g.id || now.createdAt <= g.createdAt) goals[key] = g;
  }
  const goalHistory = { ...s.goalHistory };
  for (const g of list) {
    const before = goalHistory[g.workspaceId] ?? [];
    goalHistory[g.workspaceId] = before.some((x) => x.id === g.id) ? before.map((x) => (x.id === g.id ? g : x)) : [...before, g];
  }
  return { ...s, goals, goalHistory, goalAsked: withAsked(s.goalAsked, list) };
}

export const initialState = (): State => ({
  revealed: 0,
  rewind: null,
  relayLogs: {},
  runLogs: {},
  runResults: {},
  relayView: {},
  goalRules: null,
  goals: {},
  goalAsked: {},
  goalHistory: {},
  squads: {},
  squadCompare: {},
  chiefCompare: {},
  connected: false,
  packs: [],
  harnesses: [],
  harness: null,
  wsPacks: {},
  packConfirm: {},
  packTab: {},
  firstMessage: {},
  workspaceDir: null,
  secretNames: {},
  workspaces: [],
  chief: null,
  chiefOpen: false,
  boardOpen: false,
  board: null,
  chiefShown: false,
  chiefDraft: "",
  chiefConfirm: {},
  activeWorkspace: null,
  chats: {},
  notice: null,
  usage: null,
  usageStats: null,
  limits: null,
  settingsRequest: null,
  fileCreate: null,
  projects: null,
  stats: null,
  history: {},
  worktrees: {},
  worktreeSetup: {},
  gitPr: {},
  gitPrHelp: {},
  branches: {},
  gitIssue: {},
  gitIssues: {},
  goalRefined: {},
  sshHosts: null,
  userMcp: null,
  skillScopes: null,
  skillLinks: null,
  bots: null,
  ports: {},
  historySearch: {},
  commands: {},
  git: {},
  gitDiff: {},
  discardError: {},
  allDiffs: {},
  commitBox: {},
  pushBox: {},
  prBox: {},
  ciBox: {},
  reviewBox: {},
  diffComments: {},
  tree: {},
  openFiles: {},
  drafts: {},
  allFiles: {},
  fileRoot: {},
  composerFill: null,
  composerFor: {},
  goalFor: {},
  composerImages: {},
  data: {},
  files: {},
  browse: null,
  entries: {},
  approvals: [],
  dialog: null,
  phonePair: null,
  phones: null,
  suggestion: null,
  saved: null,
  packSkipped: null,
  packsLoaded: {},
  openTool: null,
  toolSkills: null,
  toolChoice: null,
  pendingTools: {},
  bundle: null,
});

/** 채팅 상태를 갱신한다. 없으면 만들고, 워크스페이스가 있으면 탭 목록에도 등록한다. */
function withChat(s: State, workspaceId: string, chatId: string, f: (c: ChatState) => ChatState): State {
  const key = chatKey(workspaceId, chatId);
  const workspaces = s.workspaces.map((w) => (w.id === workspaceId && !w.chats.includes(chatId) ? { ...w, chats: [...w.chats, chatId] } : w));
  return { ...s, workspaces, chats: { ...s.chats, [key]: f(s.chats[key] ?? EMPTY_CHAT) } };
}

/** 화면이 만드는 채팅 id. 그 밖(폰·예약·비서·분업)이 연 채팅에는 전체 허용을 넣지 않는다. */
const OWN_CHAT = /^(main|c\d+)$/;

/** 대화도 저장한 설정도 없이 되살리는 내 채팅. */
const blankChat = (c: SavedChat) => !c.settings && !c.sessionId && !c.talked && !c.term && OWN_CHAT.test(c.id);

/**
 * 서버가 연 채팅의 설정. 빈 채로 되살린 채팅에는 지금의 기본값을 넣는다.
 * 직접 고른 가지의 worktree(서버가 알려 주거나, worktree인데 알 수 없는 경우)에는 기본값의 전체 허용을 켜지 않는다.
 */
function openedSettings(c: ChatState, m: Extract<ServerMsg, { type: "chat.ready" }>, harness: string | null): Partial<ChatState> {
  const untrusted = !!m.untrusted || !!c.outside || (!!c.worktree && !m.worktree);
  if (c.blank) {
    if (m.hosted || m.hasGoal || c.messages.length || !harness) return {};
    const settings = defaultSettings(harness, { untrusted });
    return { ...(settings ? { settings, defaulted: true } : {}), ...(untrusted && bypassByDefault(harness) ? { withheld: true } : {}) };
  }
  if (!untrusted || !c.defaulted || c.settings.permissionMode !== "bypassPermissions") return {};
  const { permissionMode: _, ...settings } = c.settings;
  return { settings, withheld: true };
}

/** 채팅을 갈라 새 탭으로 여는 메시지. 세션 id가 있는 Claude 채팅만(같은 worktree에서 연다). 못 가르면 null. */
export function forkOpen(s: State, workspaceId: string, chatId: string, newChatId: string): Extract<ClientMsg, { type: "chat.open" }> | null {
  const c = s.chats[chatKey(workspaceId, chatId)];
  if (!c?.sessionId || (c.harness ?? s.harness) !== "claude") return null;
  return { type: "chat.open", harness: "claude", workspaceId, chatId: newChatId, resume: c.sessionId, fork: true, ...(c.worktree ? { worktree: c.worktree.name } : {}) };
}

/** 다시 열린 워크스페이스에서 연결이 끊겼던 채팅을 이어 여는 메시지. */
export function reopenChats(s: State, workspaceId: string, harness: string): Extract<ClientMsg, { type: "chat.open" }>[] {
  const w = s.workspaces.find((x) => x.id === workspaceId);
  if (!w) return [];
  return w.chats.flatMap((chatId) => {
    const c = s.chats[chatKey(workspaceId, chatId)];
    // 터미널로 보던 채팅은 터미널 화면이 같은 세션으로 다시 띄운다.
    return c?.stale && !c.term ? [{ type: "chat.open" as const, harness: c.harness ?? harness, workspaceId, chatId, ...(c.sessionId ? { resume: c.sessionId } : {}), ...(c.worktree ? { worktree: c.worktree.name } : {}) }] : [];
  });
}

/** at: 지금 막 온 이벤트면 받은 시각. 지난 기록을 다시 쌓을 때는 없다. */
function onChatEvent(c: ChatState, e: ChatEvent, at?: number): ChatState {
  if (e.type === "text") {
    const last = c.messages.at(-1);
    const messages: ChatMessage[] =
      last?.role === "assistant"
        ? [...c.messages.slice(0, -1), { ...last, text: last.text + e.text }]
        : [...c.messages, { role: "assistant", text: e.text, ...(at ? { at } : {}) }];
    return { ...c, messages };
  }
  if (e.type === "tool") {
    if (e.status === "started") {
      const msg: ChatMessage = { role: "tool", text: e.name, status: "running" };
      if (e.id) msg.toolId = e.id;
      if (e.input !== undefined) msg.input = e.input;
      return { ...c, messages: [...c.messages, msg] };
    }
    // id가 없으면 이름으로 맞추고, 같은 이름이 겹치면 먼저 시작한 것부터 끝난다.
    const i = c.messages.findIndex((x) => x.role === "tool" && x.status === "running" && (e.id ? x.toolId === e.id : x.text === e.name));
    if (i < 0) return c;
    const messages = c.messages.slice();
    messages[i] = { ...messages[i]!, status: e.status === "completed" ? "done" : "failed", ...(e.db ? { db: e.db } : {}) };
    return { ...c, messages };
  }
  if (e.type === "subtool") {
    const i = c.messages.findIndex((x) => x.role === "tool" && x.toolId === e.parent);
    if (i < 0) return c;
    const messages = c.messages.slice();
    const m = messages[i]!;
    messages[i] = { ...m, sub: { count: (m.sub?.count ?? 0) + 1, last: e.input === undefined ? { name: e.name } : { name: e.name, input: e.input } } };
    return { ...c, messages };
  }
  // 이번 턴에 보낸 글(마지막 내 메시지)에 되돌리기 기준을 붙인다.
  if (e.type === "checkpoint") {
    let i = c.messages.length - 1;
    while (i >= 0 && c.messages[i]!.role !== "user") i--;
    if (i < 0 || c.messages[i]!.uuid) return c;
    const messages = c.messages.slice();
    messages[i] = { ...messages[i]!, uuid: e.uuid };
    return { ...c, messages };
  }
  if (e.type === "context") return { ...c, context: e.window ? { tokens: e.tokens, window: e.window } : { tokens: e.tokens } };
  const cost = e.costUsd ? { cost: (c.cost ?? 0) + e.costUsd } : {};
  c = { ...c, sendingNow: undefined };
  if (e.type === "done") return { ...c, streaming: false, ...cost, ...(e.sessionId ? { sessionId: e.sessionId } : {}) };
  return { ...c, streaming: false, ...cost, notice: { kind: e.kind, message: e.message }, ...(e.sessionId ? { sessionId: e.sessionId } : {}) };
}

/** 그 워크스페이스에서 지금 보는 채팅의 키. */
function activeKey(s: State, workspaceId: string | null): string {
  const w = s.workspaces.find((x) => x.id === workspaceId);
  return w ? chatKey(w.id, w.activeChat) : "";
}

/** key의 컴포저에 채운다. 다른 채팅 몫이 아직 남아 있으면 덮지 않고 그 채팅의 대기 글로 옮긴다. */
function fill(s: State, key: string, text: string): Pick<State, "composerFill" | "composerFor"> {
  const prev = s.composerFill;
  const composerFor = prev && prev.key !== key ? { ...s.composerFor, [prev.key]: s.composerFor[prev.key] ? `${s.composerFor[prev.key]}\n\n${prev.text}` : prev.text } : s.composerFor;
  return { composerFill: { text, n: (prev?.n ?? 0) + 1, key }, composerFor };
}

const omit = <T,>(r: Record<string, T>, k: string): Record<string, T> => {
  const { [k]: _, ...rest } = r;
  return rest;
};

/** 활성 워크스페이스가 바뀌면 팩 화면용 캐시(데이터·파일·승인)는 새 워크스페이스 기준으로 다시 받는다. */
/** 한 팩의 승인 요청만 지운다. 남은 게 없으면 워크스페이스 키도 지운다. */
function withoutConfirm(all: State["packConfirm"], workspaceId: string, packId: string): State["packConfirm"] {
  const rest = Object.fromEntries(Object.entries(all[workspaceId] ?? {}).filter(([k]) => k !== packId));
  return Object.keys(rest).length ? { ...all, [workspaceId]: rest } : omit(all, workspaceId);
}

const resetWorkspaceViews: Pick<State, "data" | "files" | "approvals" | "dialog"> = { data: {}, files: {}, approvals: [], dialog: null };

// 편집기(textarea)는 CRLF를 LF로 바꿔 돌려주므로, 내용이 같은지는 LF로 맞춰 본다.
const sameText = (disk: string, text: string) => disk.replace(/\r\n/g, "\n") === text;

/** 초안을 두거나(draft) 지운다(null, 또는 base와 내용이 같을 때). */
/** 파일 탐색기·⌘P가 지금 보는 worktree(없으면 원래 폴더): 직접 고른 곳, 없으면 보고 있는 채팅의 worktree. */
export function fileRootOf(s: State, workspaceId: string): string | undefined {
  const picked = s.fileRoot[workspaceId];
  if (picked !== undefined) return picked || undefined;
  const w = s.workspaces.find((x) => x.id === workspaceId);
  return w ? s.chats[chatKey(workspaceId, w.activeChat)]?.worktree?.name : undefined;
}

/** 파일 상태 맵의 키. worktree 안의 파일은 원래 폴더의 같은 경로와 따로 둔다. */
export const fileRootKey = (workspaceId: string, worktree?: string) => (worktree ? `${workspaceId}\u0000${worktree}` : workspaceId);

export type FileState = { view?: FileView; error?: string; saving?: true; saveError?: string };

/** 한 파일 탭의 상태를 고친다. fn이 null을 돌려주면 지운다. */
function withFile(s: State, workspaceId: string, path: string, fn: (f: FileState | undefined) => FileState | null): State {
  const { [path]: cur, ...rest } = s.openFiles[workspaceId] ?? {};
  const next = fn(cur);
  return { ...s, openFiles: { ...s.openFiles, [workspaceId]: next ? { ...rest, [path]: next } : rest } };
}

/**
 * 응답이 끝난 뒤 다시 읽을 파일: 어느 칸에든 열려 있는 파일 탭 전부.
 * 초안이 있는 파일도 읽는다. 초안은 따로 남고, 디스크가 바뀌었는지(충돌) 알 수 있다.
 */
export function openFilePaths(layout: PaneLayout | undefined): { path: string; worktree?: string }[] {
  const seen = new Map<string, { path: string; worktree?: string }>();
  for (const p of Object.values(layout?.panes ?? {})) for (const t of p.tabs) if (t.kind === "file") seen.set(tabKey(t), t.worktree ? { path: t.path, worktree: t.worktree } : { path: t.path });
  return [...seen.values()];
}

/** 열린 파일 탭을 디스크에서 다시 읽는 요청. 초안(drafts)은 건드리지 않는다. */
/** push를 막는 뒤처짐. upstream이 같은 이름일 때만 센다(origin/main을 따라가는 작업 가지는 push가 막히지 않는다). */
export const pushBehind = (g: { branch: string; upstream?: string; behind?: number }) => (g.upstream?.slice(g.upstream.indexOf("/") + 1) === g.branch ? (g.behind ?? 0) : 0);

export function reloadFileMsgs(workspaceId: string, layout: PaneLayout | undefined): ClientMsg[] {
  return openFilePaths(layout).map((f) => ({ type: "file.view" as const, workspaceId, ...f }));
}

/** 되돌리기가 파일을 바꾼 뒤 다시 읽을 것. 상위·하위 폴더를 따로 연 워크스페이스도 바뀌었을 수 있어 열린 곳 모두. */
export function rewindRefreshMsgs(s: State, layouts: Record<string, PaneLayout | undefined>): ClientMsg[] {
  return s.workspaces.flatMap((w) => [{ type: "git.status" as const, workspaceId: w.id }, ...reloadFileMsgs(w.id, layouts[w.id])]);
}

function withDraft(s: State, workspaceId: string, path: string, draft: { base: string; text: string } | null): State {
  const { [path]: _, ...rest } = s.drafts[workspaceId] ?? {};
  return { ...s, drafts: { ...s.drafts, [workspaceId]: draft && !sameText(draft.base, draft.text) ? { ...rest, [path]: draft } : rest } };
}

export type ReviewBox = { chatId: string; loading?: true; error?: string; result?: NonNullable<Extract<ServerMsg, { type: "git.prComments" }>["result"]>; picked: number[] };

export function reduce(s: State, m: ServerMsg | LocalMsg): State {
  switch (m.type) {
    case "local.file.saving":
      return withFile(s, fileRootKey(m.workspaceId, m.worktree), m.path, (f) => {
        const { saveError: _, ...rest } = f ?? {};
        return { ...rest, saving: true };
      });
    case "file.save": {
      // 저장된 초안은 지운다. 기다리며 더 쓴 내용은 저장된 내용을 base로 남긴다.
      const key = fileRootKey(m.workspaceId, m.worktree);
      const draft = s.drafts[key]?.[m.path];
      if (!m.error && draft) s = withDraft(s, key, m.path, m.view?.kind === "text" && !m.view.truncated ? { base: m.view.text, text: draft.text } : null);
      return withFile(s, key, m.path, (f) => {
        const { saving: _, ...rest } = f ?? {};
        return m.error ? { ...rest, saveError: m.error } : { view: m.view };
      });
    }
    case "local.file.close":
      return withFile(s, fileRootKey(m.workspaceId, m.worktree), m.path, () => null);
    case "local.file.draft":
      return withDraft(s, fileRootKey(m.workspaceId, m.worktree), m.path, m.draft);
    case "local.fileRoot":
      return { ...s, fileRoot: { ...s.fileRoot, [m.workspaceId]: m.worktree ?? "" } };
    case "local.comment.add":
      return { ...s, diffComments: { ...s.diffComments, [m.workspaceId]: [...(s.diffComments[m.workspaceId] ?? []), m.comment] } };
    case "local.comment.remove":
      return { ...s, diffComments: { ...s.diffComments, [m.workspaceId]: (s.diffComments[m.workspaceId] ?? []).filter((c) => c.id !== m.id) } };
    case "local.comment.toChat": {
      const text = composeReview(s.diffComments[m.workspaceId] ?? []);
      if (!text) return s;
      return { ...s, diffComments: { ...s.diffComments, [m.workspaceId]: [] }, ...fill(s, activeKey(s, m.workspaceId), text) };
    }
    case "local.composerFill":
      return { ...s, ...fill(s, activeKey(s, s.activeWorkspace), m.text) };
    case "local.composerFill.taken":
      return { ...s, composerFill: null };
    case "local.composerFor":
      return { ...s, composerFor: { ...s.composerFor, [m.key]: s.composerFor[m.key] ? `${s.composerFor[m.key]}\n\n${m.text}` : m.text } };
    case "local.composerImage":
      return { ...s, composerImages: { ...s.composerImages, [m.key]: [...(s.composerImages[m.key] ?? []), m.image] } };
    case "local.composerImages.taken": {
      const { [m.key]: _, ...composerImages } = s.composerImages;
      return { ...s, composerImages };
    }
    case "local.goalFor":
      return { ...s, goalFor: { ...s.goalFor, [m.key]: m.text } };
    case "local.goalFor.taken":
      return { ...s, goalFor: omit(s.goalFor, m.key) };
    case "local.composerFor.taken": {
      const { [m.key]: _, ...composerFor } = s.composerFor;
      return { ...s, composerFor };
    }
    case "local.connected": {
      if (m.connected) return { ...s, connected: true };
      // 서버는 연결마다 세션을 따로 쥐어서, 끊기면 진행 중인 응답과 승인 요청이 모두 사라진다.
      const chats = Object.fromEntries(
        Object.entries(s.chats).map(([k, c]) => [k, c.ready || c.requested ? { ...c, ready: false, streaming: false, sendingNow: undefined, pendingPermissions: [], setup: undefined, stale: true as const } : c]),
      );
      // 끊긴 연결에서 보낸 push의 답은 오지 않는다.
      return { ...s, connected: false, chats, chief: s.chief && { ...s.chief, busy: false }, rewind: null, pushBox: {}, prBox: {}, ciBox: {}, reviewBox: {}, worktreeSetup: {}, squadCompare: {}, chiefCompare: {}, relayLogs: {}, relayView: {}, runLogs: {}, runResults: {}, board: null };
    }
    case "local.rewind.open":
      return { ...s, rewind: { workspaceId: m.workspaceId, chatId: m.chatId, uuid: m.uuid, ...(m.blocked ? { result: { state: "error" as const, message: m.blocked } } : {}) } };
    case "local.rewind.apply":
      return s.rewind?.result?.state === "preview" ? { ...s, rewind: { ...s.rewind, applying: true } } : s;
    case "local.rewind.close":
      return { ...s, rewind: null };
    case "chat.rewind": {
      // 닫았거나 다른 메시지를 연 뒤에 온 답은 버린다.
      const r = s.rewind;
      if (!r || r.workspaceId !== m.workspaceId || r.chatId !== m.chatId || r.uuid !== m.uuid) return s;
      return { ...s, rewind: { workspaceId: r.workspaceId, chatId: r.chatId, uuid: r.uuid, result: m.result } };
    }
    case "local.harness":
      return { ...s, harness: m.id };
    case "local.pack.confirm.dismiss":
      return { ...s, packConfirm: withoutConfirm(s.packConfirm, m.workspaceId, m.packId) };
    case "pack.confirm":
      return { ...s, packConfirm: { ...s.packConfirm, [m.workspaceId]: { ...s.packConfirm[m.workspaceId], [m.packId ?? ""]: { fingerprint: m.fingerprint, diff: m.diff, ...(m.fresh ? { fresh: m.fresh } : {}) } } } };
    case "local.chatRequested": {
      const w = activeWorkspaceView(s);
      return w ? withChat(s, w.id, w.activeChat, (c) => ({ ...c, requested: true, ...(m.settings && !Object.values(c.settings).some(Boolean) ? { settings: m.settings, defaulted: true as const } : {}) })) : s;
    }
    case "local.user": {
      const w = activeWorkspaceView(s);
      if (!w) return s;
      return withChat({ ...s, notice: null }, w.id, m.chatId ?? w.activeChat, (c) => ({ ...c, streaming: true, notice: null, messages: [...c.messages, userMsg(m.text, m.images)] }));
    }
    case "local.notice.dismiss": {
      // 화면은 채팅의 안내가 없으면 앱 전체 안내를 보이므로 둘 다 지운다.
      const w = activeWorkspaceView(s);
      return w ? withChat({ ...s, notice: null }, w.id, m.chatId ?? w.activeChat, (c) => ({ ...c, notice: null })) : { ...s, notice: null };
    }
    case "permission.done":
    case "local.permission.answered": {
      const chats: Record<string, ChatState> = {};
      for (const [k, c] of Object.entries(s.chats)) chats[k] = { ...c, pendingPermissions: c.pendingPermissions.filter((p) => p.id !== m.id) };
      return { ...s, chats };
    }
    case "local.workspace.select": {
      const w = s.workspaces.find((x) => x.id === m.id);
      return w ? markSeen({ ...s, ...resetWorkspaceViews, activeWorkspace: w.id, workspaceDir: w.dir }) : s;
    }
    case "local.first":
      return { ...s, firstMessage: m.text === null ? omit(s.firstMessage, m.workspaceId) : { ...s.firstMessage, [m.workspaceId]: m.text } };
    case "local.packTab":
      return { ...s, packTab: m.tab === null ? omit(s.packTab, m.workspaceId) : { ...s.packTab, [m.workspaceId]: m.tab } };
    case "local.chat.new": {
      const s2 = withChat(s, m.workspaceId, m.chatId, (c) => ({ ...c, requested: true, ...(m.worktree ? { worktree: { name: m.worktree } } : {}), ...(m.sessionId ? { sessionId: m.sessionId } : {}), ...(m.harness ? { harness: m.harness } : {}), ...(m.settings ? { settings: m.settings, ...(m.defaulted ? { defaulted: true as const } : {}) } : {}), ...(m.withheld ? { withheld: true as const } : {}), ...(m.outside ? { outside: true as const } : {}) }));
      return { ...s2, fileRoot: omit(s.fileRoot, m.workspaceId), packTab: omit(s.packTab, m.workspaceId), workspaces: s2.workspaces.map((w) => (w.id === m.workspaceId ? { ...w, activeChat: m.chatId } : w)) };
    }
    case "local.chats.restore": {
      // 끊겼다 붙은 채팅과 같은 모양(requested·stale)으로 두면 reopenChats가 sessionId로 이어 열고 서버가 지난 대화를 보낸다.
      const s2 = m.list.reduce(
        (acc, c) => withChat(acc, m.workspaceId, c.id, (x) => ({ ...x, requested: true, stale: true as const, ...(c.sessionId ? { sessionId: c.sessionId } : {}), ...(c.worktree ? { worktree: { name: c.worktree } } : {}), ...(c.settings ? { settings: c.settings, chosen: true as const } : {}), ...(c.talked ? { talked: true as const } : {}), ...(c.withheld ? { withheld: true as const } : {}), ...(c.outside ? { outside: true as const } : {}), ...(blankChat(c) ? { blank: true as const } : {}), ...(c.title ? { title: c.title } : {}), ...(c.harness ? { harness: c.harness } : {}), ...(c.term && c.sessionId ? { term: { id: c.term } } : {}) })),
        s,
      );
      return { ...s2, workspaces: s2.workspaces.map((w) => (w.id === m.workspaceId && w.chats.includes(m.active) ? { ...w, activeChat: m.active } : w)) };
    }
    case "local.chat.select":
      // 채팅을 바꾸면 파일 탐색기도 그 채팅이 일하는 곳을 따라간다(직접 고른 곳은 지운다).
      return markSeen({ ...s, fileRoot: omit(s.fileRoot, m.workspaceId), packTab: omit(s.packTab, m.workspaceId), workspaces: s.workspaces.map((w) => (w.id === m.workspaceId && w.chats.includes(m.chatId) ? { ...w, activeChat: m.chatId } : w)) });
    case "local.revealed":
      return { ...s, revealed: s.revealed + 1 };
    case "local.chat.term":
      return withChat(s, m.workspaceId, m.chatId, ({ term: _term, ...c }) => ({
        ...c, requested: true, ready: false, streaming: false, pendingPermissions: [], notice: null,
        ...(m.term ? { sessionId: m.term.session, term: { id: m.term.id } } : {}),
      }));
    case "local.chat.rename":
      return withChat(s, m.workspaceId, m.chatId, (c) => ({ ...c, title: m.title.trim() || undefined }));
    case "local.chat.configure":
      // 권한을 직접 고르면 안내를 걷는다.
      return withChat(s, m.workspaceId, m.chatId, ({ blank: _, defaulted: _d, withheld, ...c }) => ({ ...c, settings: m.settings, chosen: true, ...(withheld && !m.settings.permissionMode ? { withheld } : {}) }));
    case "local.queue.add":
      return withChat(s, m.workspaceId, m.chatId, (c) => ({ ...c, queue: [...c.queue, { text: m.text, ...(m.images?.length ? { images: m.images } : {}) }] }));
    case "local.queue.remove":
      return withChat(s, m.workspaceId, m.chatId, (c) => ({ ...c, queue: c.queue.filter((_, i) => i !== m.index) }));
    case "local.queue.now":
      return withChat(s, m.workspaceId, m.chatId, (c) => {
        const picked = c.queue[m.index];
        if (!picked) return c;
        return { ...c, queue: [picked, ...c.queue.filter((_, i) => i !== m.index)], ...(c.streaming ? { sendingNow: true as const } : {}) };
      });
    case "local.queue.send":
      return withChat(s, m.workspaceId, m.chatId, (c) =>
        c.queue.length ? { ...c, streaming: true, queue: c.queue.slice(1), messages: [...c.messages, userMsg(c.queue[0]!.text, c.queue[0]!.images)] } : c,
      );
    case "chat.options":
      return withChat(s, m.workspaceId, m.chatId, (c) => ({ ...c, options: { models: m.models, permissionModes: m.permissionModes } }));
    case "local.chat.closed": {
      const { [chatKey(m.workspaceId, m.chatId)]: _gone, ...chats } = s.chats;
      const workspaces = s.workspaces.map((w) => {
        if (w.id !== m.workspaceId) return w;
        const left = w.chats.filter((c) => c !== m.chatId);
        return { ...w, chats: left, activeChat: w.activeChat === m.chatId ? (left.at(-1) ?? DEFAULT_CHAT) : w.activeChat };
      });
      return { ...s, chats, workspaces };
    }
    case "hello":
      return s;
    case "packs":
      return { ...s, packs: m.list };
    case "harnesses":
      // 고른 게 없으면 설치된 첫 CLI로 바로 시작한다(ruri처럼).
      return { ...s, harnesses: m.list, harness: s.harness ?? m.list.find((h) => h.installed)?.id ?? null };
    case "pack": {
      const prev = s.wsPacks[m.workspaceId] ?? NO_PACKS;
      const id = m.packId ?? m.manifest?.id;
      // 팩이 없다는 확인(manifest:null, packId 없음)은 "확인했음"만 기록한다.
      if (!id || !m.manifest) {
        const kept = m.error && id ? prev.map((p) => (p.id === id ? { ...p, error: m.error } : p)) : prev;
        return { ...s, wsPacks: { ...s.wsPacks, [m.workspaceId]: kept } };
      }
      const next: WsPack = { id, manifest: m.manifest, ...(m.error ? { error: m.error } : {}) };
      const isNew = !prev.some((p) => p.id === id);
      const list = isNew ? [...prev, next] : prev.map((p) => (p.id === id ? next : p));
      const wsPacks = { ...s.wsPacks, [m.workspaceId]: list };
      // 깨진 pack.json: 이전 정상본을 계속 보여 주고 확인 요청·캐시도 그대로 둔다.
      if (m.error) return { ...s, wsPacks };
      const packConfirm = withoutConfirm(s.packConfirm, m.workspaceId, id);
      const prefix = `${m.workspaceId}\n`;
      const drop = <T,>(r: Record<string, T>) => Object.fromEntries(Object.entries(r).filter(([k]) => !k.startsWith(prefix)));
      // 같은 팩의 갱신(위젯·탭 수정, 재연결): 채팅은 두고 위젯을 다시 받게 캐시만 비운다.
      if (!m.reset && !isNew) return { ...s, wsPacks, packConfirm, entries: drop(s.entries) };
      // 폴더를 열며 처음 받은 팩(opened): 서버가 팩을 반영한 뒤에 세션을 열므로 되살린 채팅을 그대로 둔다.
      if (!m.reset && m.opened) return { ...s, wsPacks, packConfirm, entries: drop(s.entries) };
      // 서버가 채팅을 닫지 않은 팩(MCP 없음)도 그대로 둔다.
      if (!m.reset && m.keepChats) return { ...s, wsPacks, packConfirm, entries: drop(s.entries) };
      // 새로 붙었거나 서버가 세션을 닫았으면(reset) 그 워크스페이스의 채팅만 새로 시작한다(서버가 도구 구성이 바뀌어 세션을 닫는다).
      return {
        ...s, wsPacks, packConfirm, approvals: [], dialog: null, entries: drop(s.entries), chats: drop(s.chats),
        workspaces: s.workspaces.map((w) => (w.id === m.workspaceId ? { ...w, chats: [], activeChat: DEFAULT_CHAT } : w)),
      };
    }
    case "pack.detached": {
      const prefix = `${m.workspaceId}\n`;
      const drop = <T,>(r: Record<string, T>) => Object.fromEntries(Object.entries(r).filter(([k]) => !k.startsWith(prefix)));
      const sel = s.packTab[m.workspaceId];
      const { [m.packId]: _, ...names } = s.secretNames[m.workspaceId] ?? {};
      const gone = {
        ...s,
        wsPacks: { ...s.wsPacks, [m.workspaceId]: (s.wsPacks[m.workspaceId] ?? NO_PACKS).filter((p) => p.id !== m.packId) },
        packConfirm: withoutConfirm(s.packConfirm, m.workspaceId, m.packId),
        secretNames: { ...s.secretNames, [m.workspaceId]: names },
        packTab: sel?.packId === m.packId ? omit(s.packTab, m.workspaceId) : s.packTab,
      };
      if (m.keepChats) return { ...gone, entries: drop(s.entries) };
      return {
        ...gone,
        approvals: [], dialog: null, entries: drop(s.entries), chats: drop(s.chats),
        workspaces: s.workspaces.map((w) => (w.id === m.workspaceId ? { ...w, chats: [], activeChat: DEFAULT_CHAT } : w)),
      };
    }
    case "workspace.ready": {
      // 이미 열린 폴더를 다시 열면 채팅은 그대로 두고 활성화만 한다.
      const known = s.workspaces.some((w) => w.id === m.workspaceId);
      const workspaces = known ? s.workspaces : [...s.workspaces, { id: m.workspaceId, dir: m.dir, chats: [], activeChat: DEFAULT_CHAT, ...(m.chat ? { chat: true } : {}) }];
      return { ...s, ...resetWorkspaceViews, workspaces, activeWorkspace: m.workspaceId, workspaceDir: m.dir, notice: null };
    }
    case "workspace.closed": {
      const workspaces = s.workspaces.filter((w) => w.id !== m.workspaceId);
      const chats = Object.fromEntries(Object.entries(s.chats).filter(([k]) => !k.startsWith(`${m.workspaceId}\n`)));
      const gone = { wsPacks: omit(s.wsPacks, m.workspaceId), packConfirm: omit(s.packConfirm, m.workspaceId), secretNames: omit(s.secretNames, m.workspaceId), packTab: omit(s.packTab, m.workspaceId), firstMessage: omit(s.firstMessage, m.workspaceId), packsLoaded: omit(s.packsLoaded, m.workspaceId), pendingTools: omit(s.pendingTools, m.workspaceId) };
      if (s.activeWorkspace !== m.workspaceId) return { ...s, workspaces, chats, ...gone };
      const next = workspaces.at(-1);
      return { ...s, ...resetWorkspaceViews, workspaces, chats, ...gone, activeWorkspace: next?.id ?? null, workspaceDir: next?.dir ?? null };
    }
    case "data.result":
      return { ...s, data: { ...s.data, [m.source]: m.error ? { data: m.data, error: m.error } : { data: m.data } } };
    case "files.result":
      return { ...s, files: { ...s.files, [m.dir]: m.error ? { names: m.names, error: m.error } : { names: m.names } } };
    case "fs.result":
      return { ...s, browse: { path: m.path, parent: m.parent, entries: m.entries, error: m.error } };
    case "local.browse.clear":
      return { ...s, browse: null };
    case "entry.result":
      return { ...s, entries: { ...s.entries, [entryKey(m.workspaceId, m.entry, m.packId)]: m.error ? { error: m.error } : { html: m.html } } };
    case "tool.result": // dispatch가 기다리는 위젯에 바로 넘긴다(상태 없음).
      return s;
    case "approval.list":
      return { ...s, approvals: m.items };
    case "approval.update": {
      const i = s.approvals.findIndex((a) => a.id === m.approval.id);
      const approvals = i < 0 ? [...s.approvals, m.approval] : s.approvals.map((a, j) => (j === i ? m.approval : a));
      return { ...s, approvals };
    }
    case "approval.opened":
      return { ...s, dialog: { id: m.id, nonce: m.nonce, weekSpentKrw: m.weekSpentKrw } };
    case "maker.suggest":
      return { ...s, suggestion: { skill: m.skill, pack: m.pack } };
    case "skill.saved":
      return { ...s, suggestion: s.suggestion?.skill?.name === m.name ? null : s.suggestion, saved: `스킬 '${m.name}'을 저장했습니다` };
    case "pack.written":
      return { ...s, suggestion: null, saved: `팩 '${m.id}'을 저장했습니다` };
    case "pack.skipped":
      return { ...s, packSkipped: { workspaceId: m.workspaceId, packId: m.packId, files: m.files } };
    case "workspace.loaded":
      return { ...s, packsLoaded: { ...s.packsLoaded, [m.workspaceId]: true } };
    case "tool.added":
      return {
        ...s,
        ...(m.tabId ? { openTool: { workspaceId: m.workspaceId, packId: m.packId, tabId: m.tabId } } : {}),
        ...(m.skills ? { toolSkills: { skills: m.skills, codex: !!m.codex, ...(m.worktree ? { worktree: true as const } : {}) } } : {}),
      };
    case "tool.choose":
      return { ...s, toolChoice: { workspaceId: m.workspaceId, draftId: m.draftId, title: m.title, packs: m.packs } };
    case "tool.pending":
      return { ...s, pendingTools: { ...s.pendingTools, [m.workspaceId]: m.items } };
    case "local.tool.opened":
      return { ...s, openTool: null };
    case "local.tool.skills.dismiss":
      return { ...s, toolSkills: null };
    case "local.tool.choice.done":
      return { ...s, toolChoice: null };
    case "local.bundle.open":
      return { ...s, bundle: { workspaceId: m.workspaceId } };
    case "local.bundle.wait":
      return s.bundle ? { ...s, bundle: { ...s.bundle, busy: true, error: undefined } } : s;
    case "local.bundle.back":
      return s.bundle ? { ...s, bundle: { workspaceId: s.bundle.workspaceId, items: s.bundle.items } } : s;
    case "local.bundle.close":
      return { ...s, bundle: null };
    // 닫았거나 다른 폴더의 창에 온 답은 버린다.
    case "bundle.items":
      return s.bundle?.workspaceId === m.workspaceId ? { ...s, bundle: { ...s.bundle, items: m.items } } : s;
    case "bundle.preview":
      return s.bundle?.workspaceId === m.workspaceId ? { ...s, bundle: { ...s.bundle, busy: false, preview: m.preview ?? s.bundle.preview, error: m.error } } : s;
    case "bundle.saved":
      return s.bundle?.workspaceId === m.workspaceId ? { ...s, bundle: { ...s.bundle, busy: false, saved: m.name } } : s;
    case "local.packSkipped.dismiss":
      return { ...s, packSkipped: null };
    case "local.suggestion.dismiss":
      return { ...s, suggestion: null };
    case "local.approval.close":
      return { ...s, dialog: null };
    case "secrets":
      return { ...s, secretNames: { ...s.secretNames, [m.workspaceId]: { ...s.secretNames[m.workspaceId], [m.packId ?? ""]: m.names } } };
    case "chat.setup": {
      const { state, worktree, message, output, ask } = m;
      // 분업 하위 작업처럼 화면이 요청하지 않은 채팅도 여기서 생긴다. requested로 두어 화면이 겹쳐 열지 않게 한다.
      return withChat(s, m.workspaceId, m.chatId, ({ setup: _, ...c }) => ({
        ...c,
        requested: true,
        ready: false,
        worktree: c.worktree ?? { name: worktree },
        ...(state === "done" ? {} : { setup: { state, worktree, ...(message ? { message } : {}), ...(output ? { output } : {}), ...(ask ? { ask } : {}) } }),
      }));
    }
    case "chat.ready":
      return withChat({ ...s, notice: null }, m.workspaceId, m.chatId, ({ stale: _stale, term: _term, sessionId, setup, blank, ...c }) => ({
        // 건너뛴 이유는 채팅이 열린 뒤에도 남긴다.
        ...(setup?.state === "skipped" ? { setup } : {}),
        ...c,
        db: m.db,
        ...openedSettings({ ...c, blank }, m, c.harness ?? s.harness),
        ...(sessionId && !m.fresh ? { sessionId } : {}),
        // 비서가 돌리는 채팅에 붙었다: 늘 Claude이고, 응답 중일 수 있다.
        ...(m.hosted ? { hosted: true, harness: "claude", streaming: !!m.busy, pendingPermissions: [] } : {}),
        ready: true,
        notice: null,
        // 서버가 직접 연 worktree 채팅(분업)은 화면이 이름을 모르므로 가지 이름(gaon/<이름>)에서 꺼내 기억한다.
        ...(m.worktree ? { worktree: { name: c.worktree?.name ?? m.worktree.branch.replace(/^gaon\//, ""), branch: m.worktree.branch, cwd: m.worktree.cwd } } : {}),
      }));
    case "permission.request": {
      const { id, tool, server, input, stage, why } = m;
      return withChat(s, m.workspaceId, m.chatId, (c) => ({ ...c, pendingPermissions: [...c.pendingPermissions, { id, tool, server, input, at: arrival(), ...(stage ? { stage } : {}), ...(why ? { why } : {}) }] }));
    }
    case "error":
      return { ...s, notice: { kind: "failed", message: m.message } };
    case "limits":
      return { ...s, limits: m };
    case "file.create":
      return { ...s, fileCreate: m };
    case "chief.state": {
      const { type: _, ...chief } = m;
      // 보낸 글이 대화에 실린 것을 확인한 뒤에 입력창을 비운다(거절되면 글이 남는다).
      const last = [...chief.items].reverse().find((i) => i.type === "user")?.text;
      const sent = chief.busy && !s.chief?.busy && last === s.chiefDraft;
      return { ...s, chief, ...(sent ? { chiefDraft: "" } : {}) };
    }
    case "chief.draft.confirm":
      return { ...s, chiefConfirm: { ...s.chiefConfirm, [m.draftId]: m } };
    // 비서 대화에서 누른 목표의 채팅으로 간다.
    case "chief.chat": {
      if (!s.workspaces.some((w) => w.id === m.workspaceId && w.chats.includes(m.chatId))) return s;
      const at = reduce(reduce({ ...s, chiefOpen: false, boardOpen: false }, { type: "local.workspace.select", id: m.workspaceId }), { type: "local.chat.select", workspaceId: m.workspaceId, chatId: m.chatId });
      return at;
    }
    case "local.chief":
      return { ...s, chiefOpen: m.open, boardOpen: false };
    case "local.board":
      return { ...s, boardOpen: m.open, chiefOpen: m.open ? false : s.chiefOpen };
    case "board":
      return { ...s, board: m.cards };
    case "local.chiefShown":
      return { ...s, chiefShown: m.shown };
    case "local.chiefDraft":
      return { ...s, chiefDraft: m.text };
    case "projects":
      return { ...s, projects: m.list };
    case "usage.stats":
      return { ...s, usageStats: m };
    case "local.usageStats.clear":
      return { ...s, usageStats: null };
    case "usage":
      return { ...s, usage: { claude: m.claude, at: Date.now() } };
    case "stats":
      return { ...s, stats: { cpu: m.cpu, memMb: m.memMb } };
    case "commands":
      return { ...s, commands: { ...s.commands, [m.workspaceId]: m.list } };
    case "git":
      return { ...s, git: { ...s.git, [m.workspaceId]: m.status } };
    case "ports":
      return { ...s, ports: { ...s.ports, [m.workspaceId]: m.ports } };
    case "git.diff":
      return { ...s, gitDiff: { ...s.gitDiff, [m.workspaceId]: { path: m.path, diff: m.diff, ...(m.image && { image: m.image }), ...(m.discard && { discard: m.discard }) } } };
    case "local.discard":
      return { ...s, discardError: omit(s.discardError, m.workspaceId) };
    case "git.discard":
      return { ...s, discardError: m.error ? { ...s.discardError, [m.workspaceId]: { path: m.path, error: m.error } } : omit(s.discardError, m.workspaceId) };
    case "git.diffAll":
      return { ...s, allDiffs: { ...s.allDiffs, [m.workspaceId]: { diffs: m.diffs, ...(m.truncated && { truncated: m.truncated }) } } };
    case "local.git.draft":
      return { ...s, commitBox: { ...s.commitBox, [m.workspaceId]: { draft: m.draft } } };
    case "local.git.busy":
      return { ...s, commitBox: { ...s.commitBox, [m.workspaceId]: { draft: s.commitBox[m.workspaceId]?.draft ?? "", busy: m.busy } } };
    case "local.git.push":
      return { ...s, pushBox: { ...s.pushBox, [m.workspaceId]: { branch: m.branch, busy: true } } };
    case "git.push":
      return { ...s, pushBox: { ...s.pushBox, [m.workspaceId]: { branch: m.branch, ...(m.done && { done: m.done }), ...(m.error && { error: m.error }) } } };
    case "local.pr.open":
      return { ...s, prBox: { ...s.prBox, [m.workspaceId]: { loading: true } } };
    case "local.pr.close": {
      const { [m.workspaceId]: _, ...rest } = s.prBox;
      return { ...s, prBox: rest };
    }
    case "local.pr.edit": {
      const box = s.prBox[m.workspaceId];
      if (!box?.form) return s;
      const { title = box.form.title, body = box.form.body, draft = box.draft } = m;
      return { ...s, prBox: { ...s.prBox, [m.workspaceId]: { ...box, draft: !!draft, form: { ...box.form, title, body } } } };
    }
    case "local.pr.creating": {
      const box = s.prBox[m.workspaceId];
      if (!box?.form) return s;
      const { error: _, ...rest } = box;
      return { ...s, prBox: { ...s.prBox, [m.workspaceId]: { ...rest, creating: true } } };
    }
    case "git.prDraft": {
      // 창을 닫은 뒤에 온 답은 버린다.
      if (!s.prBox[m.workspaceId]?.loading) return s;
      return { ...s, prBox: { ...s.prBox, [m.workspaceId]: m.draft ? { form: m.draft } : { error: m.error ?? "초안을 만들지 못했습니다" } } };
    }
    case "git.prCreate": {
      const box = s.prBox[m.workspaceId];
      if (!box?.creating) return s;
      const { creating: _, ...rest } = box;
      return { ...s, prBox: { ...s.prBox, [m.workspaceId]: m.url ? { url: m.url } : { ...rest, error: m.error ?? "PR을 만들지 못했습니다" } } };
    }
    case "local.ci.request":
      return { ...s, ciBox: { ...s.ciBox, [m.workspaceId]: { chatId: m.chatId, busy: true } } };
    case "git.ciLog": {
      const box = s.ciBox[m.workspaceId];
      if (!box?.busy) return s;
      const done = (next: { error?: string; filled?: true }) => ({ ...s.ciBox, [m.workspaceId]: { chatId: box.chatId, ...next } });
      if (!m.result) return { ...s, ciBox: done({ error: m.error ?? "로그를 읽지 못했습니다" }) };
      // 로그를 읽는 동안 다른 곳으로 옮겼으면 엉뚱한 채팅에 넣지 않는다.
      const w = activeWorkspaceView(s);
      if (w?.id !== m.workspaceId || w.activeChat !== box.chatId || selectChat(s).term) return { ...s, ciBox: done({ error: "보던 채팅이 바뀌어 넣지 않았습니다. 다시 눌러 주세요" }) };
      return { ...s, ciBox: done({ filled: true }), ...fill(s, chatKey(m.workspaceId, box.chatId), composeCiFix(m.result)) };
    }
    case "local.review.open":
      return { ...s, reviewBox: { ...s.reviewBox, [m.workspaceId]: { chatId: m.chatId, loading: true, picked: [] } } };
    case "local.review.close":
      return { ...s, reviewBox: omit(s.reviewBox, m.workspaceId) };
    case "local.review.pick": {
      const box = s.reviewBox[m.workspaceId];
      if (!box) return s;
      const picked = box.picked.includes(m.id) ? box.picked.filter((id) => id !== m.id) : [...box.picked, m.id];
      return { ...s, reviewBox: { ...s.reviewBox, [m.workspaceId]: { ...box, picked } } };
    }
    case "git.prComments": {
      // 창을 닫은 뒤에 온 답은 버린다.
      const box = s.reviewBox[m.workspaceId];
      if (!box?.loading) return s;
      const { loading: _, ...rest } = box;
      return { ...s, reviewBox: { ...s.reviewBox, [m.workspaceId]: m.result ? { ...rest, result: m.result } : { ...rest, error: m.error ?? "리뷰 코멘트를 읽지 못했습니다" } } };
    }
    case "local.review.fill": {
      const box = s.reviewBox[m.workspaceId];
      const chosen = box?.result?.comments.filter((c) => box.picked.includes(c.id)) ?? [];
      if (!box?.result || !chosen.length) return s;
      // 창을 연 뒤 다른 곳으로 옮겼으면 엉뚱한 채팅에 넣지 않는다. 터미널 입력으로는 남이 만든 글을 보내지 않는다.
      const w = activeWorkspaceView(s);
      const error = selectChat(s).term ? "터미널로 보는 중에는 넣지 않습니다. 채팅으로 바꾼 뒤 눌러 주세요" : w?.id !== m.workspaceId || w.activeChat !== box.chatId ? "보던 채팅이 바뀌어 넣지 않았습니다. 창을 닫고 다시 열어 주세요" : null;
      if (error) return { ...s, reviewBox: { ...s.reviewBox, [m.workspaceId]: { ...box, error } } };
      return { ...s, reviewBox: omit(s.reviewBox, m.workspaceId), ...fill(s, chatKey(m.workspaceId, box.chatId!), composeReviewComments(box.result.number, chosen)) };
    }
    case "git.commit":
    case "git.suggest": {
      const draft = s.commitBox[m.workspaceId]?.draft ?? "";
      const next = m.error ? { draft, error: m.error } : { draft: m.type === "git.suggest" ? (m.message ?? draft) : "" };
      return { ...s, commitBox: { ...s.commitBox, [m.workspaceId]: next } };
    }
    case "tree": {
      const key = fileRootKey(m.workspaceId, m.worktree);
      return { ...s, tree: { ...s.tree, [key]: { ...s.tree[key], [m.dir]: m.error ? { names: m.names, error: m.error } : { names: m.names } } } };
    }
    case "file.view":
      return withFile(s, fileRootKey(m.workspaceId, m.worktree), m.path, () => (m.error ? { error: m.error } : { view: m.view }));
    case "files.all":
      return { ...s, allFiles: { ...s.allFiles, [fileRootKey(m.workspaceId, m.worktree)]: m.truncated ? { paths: m.paths, truncated: true } : { paths: m.paths } } };
    case "goal.update":
    case "goal.list":
      // 도는 동안의 턴은 안 읽음으로 세지 않으므로, 끝난 순간에 한 번 표시한다.
      return goalChanges(s, m).reduce(
        (acc, { goal: g }) => ((g.status === "done" || g.status === "failed") && s.chats[chatKey(g.workspaceId, g.chatId)] && !isVisibleChat(s, g.workspaceId, g.chatId) ? withChat(acc, g.workspaceId, g.chatId, (c) => ({ ...c, unread: true })) : acc),
        withGoals(s, m.type === "goal.update" ? [m.goal] : m.goals),
      );
    case "squad.update": {
      const list = s.squads[m.squad.workspaceId] ?? [];
      const next = list.some((x) => x.id === m.squad.id) ? list.map((x) => (x.id === m.squad.id ? m.squad : x)) : [...list, m.squad];
      return { ...s, squads: { ...s.squads, [m.squad.workspaceId]: next } };
    }
    case "local.chief.compare":
      return { ...s, chiefCompare: { ...s.chiefCompare, [m.goalId]: { ...(m.keep ? s.chiefCompare[m.goalId] : {}), busy: true } } };
    case "chief.compare": {
      const { view, error, notice } = m;
      return { ...s, chiefCompare: { ...s.chiefCompare, [m.goalId]: { ...(view && { view }), ...(error && { error }), ...(notice && { notice }) } } };
    }
    case "local.squad.compare":
      return { ...s, squadCompare: { ...s.squadCompare, [`${m.squadId}/${m.taskId}`]: { ...(m.keep ? s.squadCompare[`${m.squadId}/${m.taskId}`] : {}), busy: true } } };
    case "squad.compare": {
      const { view, error, notice } = m;
      return { ...s, squadCompare: { ...s.squadCompare, [`${m.squadId}/${m.taskId}`]: { ...(view && { view }), ...(error && { error }), ...(notice && { notice }) } } };
    }
    case "squad.list":
      return { ...s, squads: { ...s.squads, [m.workspaceId]: m.squads } };
    case "accounts":
      return { ...s, accounts: { active: m.active, list: m.list } };
    case "git.pr":
      return { ...s, gitPr: { ...s.gitPr, [m.workspaceId]: m.pr }, gitPrHelp: m.help ? { ...s.gitPrHelp, [m.workspaceId]: m.help } : omit(s.gitPrHelp, m.workspaceId) };
    case "branches":
      return { ...s, branches: { ...s.branches, [m.workspaceId]: m.list } };
    case "ssh.hosts":
      return { ...s, sshHosts: m.hosts };
    case "skills.scopes":
      return { ...s, skillScopes: { shared: m.shared, project: m.project }, skillLinks: null };
    case "skill.links":
      return { ...s, skillLinks: { name: m.name, action: m.action, links: m.links } };
    case "mcp.user":
      return { ...s, userMcp: m.servers };
    case "bots":
      return { ...s, bots: m.list };
    case "git.issues":
      return { ...s, gitIssues: { ...s.gitIssues, [m.workspaceId]: m.issues } };
    case "goal.refine":
      return { ...s, goalRefined: { ...s.goalRefined, [m.workspaceId]: { id: m.id, text: m.text, error: m.error, relayHint: m.relayHint } } };
    case "git.issue":
      return { ...s, gitIssue: { ...s.gitIssue, [m.workspaceId]: { number: m.number, issue: m.issue } } };
    case "local.setup.open":
      return { ...s, worktreeSetup: omit(s.worktreeSetup, m.workspaceId) };
    case "worktree.setup": {
      const { type: _, workspaceId, ...state } = m;
      return { ...s, worktreeSetup: { ...s.worktreeSetup, [workspaceId]: state } };
    }
    case "worktrees":
      return { ...s, worktrees: { ...s.worktrees, [m.workspaceId]: { list: m.list, ...(m.error ? { error: m.error } : {}), ...(m.failed ? { failed: m.failed } : {}) } } };
    case "history":
      return { ...s, history: { ...s.history, [m.workspaceId]: m.sessions } };
    case "local.history.search":
      return { ...s, historySearch: m.query.trim() ? { ...s.historySearch, [m.workspaceId]: { query: m.query } } : omit(s.historySearch, m.workspaceId) };
    case "history.search":
      if (s.historySearch[m.workspaceId]?.query !== m.query) return s;
      return { ...s, historySearch: { ...s.historySearch, [m.workspaceId]: { query: m.query, hits: m.hits } } };
    case "chat.transcript":
      return withChat(s, m.workspaceId, m.chatId, (c) => m.items.reduce(replay, { ...c, messages: [] }));
    case "local.relay.view":
      return { ...s, relayView: m.view ? { ...s.relayView, [m.key]: m.view } : omit(s.relayView, m.key) };
    case "rules":
      return { ...s, goalRules: { rules: m.rules, ...(m.error ? { error: m.error } : {}) } };
    case "relay.log": {
      const log = m.items ? m.items.reduce(replay, EMPTY_CHAT) : { ...EMPTY_CHAT, notice: { kind: "failed" as const, message: m.error ?? "" } };
      return { ...s, relayLogs: { ...s.relayLogs, [relayKey(m.goalId, m.run)]: log } };
    }
    case "runlog":
      return { ...s, runLogs: { ...s.runLogs, [chatKey(m.workspaceId, m.chatId)]: m.sections } };
    case "runlog.result": {
      const result = m.name === undefined ? { missing: true as const } : { ...(m.output === undefined ? {} : { output: m.output }), ...(m.hidden ? { hidden: true as const } : {}) };
      return { ...s, runResults: { ...s.runResults, [`${chatKey(m.workspaceId, m.chatId)}\n${m.run ?? 0}\n${m.id}`]: result } };
    }
    case "relay.item": {
      // 아직 읽지 않은 회차는 열 때 통째로 받는다.
      const key = relayKey(m.goalId, m.run);
      const log = s.relayLogs[key];
      return log ? { ...s, relayLogs: { ...s.relayLogs, [key]: replay(log, m.item) } } : s;
    }
    case "chat.event": {
      const ended = (m.event.type === "done" || m.event.type === "error") && !isVisibleChat(s, m.workspaceId, m.chatId) && !goalMoving(s.goals[chatKey(m.workspaceId, m.chatId)]);
      return withChat(s, m.workspaceId, m.chatId, (c) => ({ ...onChatEvent(c, m.event, Date.now()), ...(ended ? { unread: true } : {}) }));
    }
    // 서버는 폰에서 보낸 글만 알린다(맥에서 보낸 글은 이미 그려져 있다).
    case "chat.user":
      return withChat(s, m.workspaceId, m.chatId, (c) => ({ ...c, streaming: true, notice: null, messages: [...c.messages, userMsg(m.text, m.images)] }));
    // 폰이 에이전트나 모델을 정했다.
    case "chat.settings":
      return withChat(s, m.workspaceId, m.chatId, (c) => ({ ...c, harness: m.harness, settings: m.settings }));
    case "chat.tool": {
      const result = m.name === undefined ? { missing: true as const } : { ...(m.output === undefined ? {} : { output: m.output }), ...(m.hidden ? { hidden: true as const } : {}) };
      const put = (c: ChatState): ChatState => ({ ...c, messages: c.messages.map((x) => (x.role === "tool" && x.toolId === m.id ? { ...x, result } : x)) });
      if (m.goalId !== undefined && m.run !== undefined) {
        const key = relayKey(m.goalId, m.run);
        const log = s.relayLogs[key];
        return log ? { ...s, relayLogs: { ...s.relayLogs, [key]: put(log) } } : s;
      }
      const key = chatKey(m.workspaceId, m.chatId);
      const chat = s.chats[key];
      return chat ? { ...s, chats: { ...s.chats, [key]: put(chat) } } : s;
    }
    // 폰에만 가는 알림이다.
    case "chat.title":
    case "chat.closed":
    case "changes":
    case "changes.diff":
      return s;
    case "phone.pair":
      return { ...s, phonePair: { link: m.link, expiresAt: m.expiresAt, ...(m.pairId ? { pairId: m.pairId } : {}) } };
    case "phone.devices": {
      // 다른 창이 만든 링크로 붙은 폰은 목록에만 보인다.
      const mine = m.paired && s.phonePair?.pairId === m.paired.pairId;
      return { ...s, phones: m.list, ...(mine ? { phonePair: { ...s.phonePair!, paired: m.paired!.name } } : {}) };
    }
    case "local.phonePair.clear":
      return { ...s, phonePair: null };
    // 터미널은 terminal/store가 따로 다룬다(dispatch가 넘겨준다).
    case "term.data":
    case "term.exit":
    case "term.profile":
      return s;
    // 데이터베이스는 db/store가 따로 다룬다.
    case "db.list":
    case "db.form":
    case "db.tree":
    case "db.result":
    case "db.rows":
    case "db.error":
    case "db.lost":
    case "db.ai.text":
    case "db.ai.done":
    case "db.ai.error":
    case "db.access":
    case "db.notice":
      return s;
  }
}

interface Actions {
  connect(): void;
  /** 활성 워크스페이스에 팩을 하나 더 붙인다(.gaon/packs/<id>/로 복사). */
  attachPack(packId: string): void;
  createPack(name: string): void;
  /** 새 채팅을 열고 도구를 만들어 달라고 보낸다. */
  createTool(text: string): void;
  toolOpened(): void;
  placeTool(packId: string): void;
  openToolChoice(draftId: string): void;
  dismissToolChoice(): void;
  openBundle(): void;
  previewBundle(name: string, items: string[]): void;
  saveBundle(name: string, items: string[], confirmed: PackConfirmation): void;
  backBundle(): void;
  closeBundle(): void;
  dismissToolSkills(): void;
  /** 이 워크스페이스에서 팩을 뗀다(그 폴더의 사본을 지운다). */
  detachPack(packId: string): void;
  /** 이 워크스페이스의 팩을 내 팩으로 저장한다(다른 폴더에서 붙일 수 있게). */
  sharePack(packId: string): void;
  /** 활성 워크스페이스의 팩 탭을 고른다. null이면 채팅으로 돌아간다. */
  selectPackTab(tab: { packId: string; tabId: string } | null): void;
  /** 활성 워크스페이스의 보류 중인 팩 변경을 승인한다 / 이번엔 무시한다(서버는 계속 이전 팩을 쓴다). */
  trustPack(): void; // activeConfirm의 팩을 승인
  dismissPackConfirm(packId: string): void;
  chooseHarness(id: string): void;
  /** packId를 주면 빈 폴더에 그 팩 템플릿으로 새로 만들고 팩을 붙인다. */
  openWorkspace(dir: string, packId?: string): void;
  openChatSpace(): void;
  /** 폴더를 묻지 않고 기본 폴더로 시작한다. */
  /** 지난번에 열어 둔 폴더들을 다시 연다(없으면 기본 폴더). */
  restoreWorkspaces(): void;
  closeWorkspace(id: string): void;
  selectWorkspace(id: string): void;
  /** worktree: 저장소의 새 git worktree(가지 gaon/<이름>)에서 연다. */
  /** worktree: true면 새 이름으로, 문자열이면 그 이름의 worktree를 다시 써서 연다. */
  /** branch: worktree를 새 가지 대신 이 가지로 만든다(worktree 이름과 같이). */
  /** 연 채팅 id를 돌려준다(못 열면 undefined). outside: 업무 앱에서 가져온 글을 넣을 채팅. */
  newChat(opts?: { worktree?: boolean | string; harness?: string; branch?: string; base?: string; label?: string; untrusted?: boolean; outside?: boolean }): string | undefined;
  /** 이 채팅(기본은 활성 채팅)의 대화를 갈라 새 탭으로 연다. Claude 채팅만. */
  forkChat(chatId?: string): void;
  /** 채팅 탭을 같은 세션의 Claude 터미널로 본다. Claude 채팅만. */
  viewAsTerminal(chatId: string): void;
  /** 터미널로 보던 채팅 탭을 채팅으로 되돌린다. 터미널에서 나눈 대화도 이어진다. */
  viewAsChat(chatId: string): void;
  /** 따로 연 Claude 터미널 탭을 같은 세션의 채팅 탭으로 바꾼다. */
  termToChat(paneId: string, tab: Extract<PaneTab, { kind: "term" }>): void;
  /** 활성 워크스페이스의 지난 세션 목록을 받는다. */
  loadHistory(): void;
  loadGitPr(): void;
  loadGitIssue(number: number): void;
  refineGoal(id: string, text: string): void;
  loadIssues(): void;
  loadSshHosts(): void;
  loadUserMcp(): void;
  setUserMcp(name: string, on: boolean): void;
  loadBots(): void;
  /** 봇 토큰은 비밀 저장소로만 보낸다. */
  setBotToken(platform: BotPlatform, value: string): void;
  startBot(platform: BotPlatform, channel: string, allowUser: string): void;
  stopBot(platform: BotPlatform): void;
  /** 지금 칸에 이슈 칸반 탭을 연다. */
  openIssues(): void;
  /** 데이터베이스 탭을 새로 연다. */
  openDatabase(): void;
  /** workspaceId를 생략하면 지금 워크스페이스. */
  loadWorktreeSetup(): void;
  saveWorktreeSetup(command: string, files: string[]): void;
  loadWorktrees(workspaceId?: string): void;
  loadBranches(): void;
  /** 활성 워크스페이스의 worktree 폴더를 지운다(가지는 남는다). */
  /** workspaceId를 주면 그 워크스페이스의 열린 탭을 닫고 지운다(지울 수 없으면 아무것도 닫지 않는다). */
  removeWorktree(name: string, workspaceId?: string): void;
  /** 활성 워크스페이스의 worktree 화면 이름을 바꾼다(가지는 그대로). */
  renameWorktree(name: string, label: string, workspaceId?: string): void;
  /** 활성 워크스페이스의 지난 세션 내용을 찾는다. 빈 글이면 결과를 지운다. */
  searchHistory(query: string): void;
  /** 활성 워크스페이스의 / 메뉴 항목을 받는다. */
  loadCommands(): void;
  /** 활성 워크스페이스의 git 상태를 받는다. */
  loadGit(): void;
  loadPorts(): void;
  /** 활성 워크스페이스에서 파일 하나의 diff를 받는다. */
  loadGitDiff(path: string): void;
  loadAllDiffs(): void;
  /** 바뀐 파일 전부를 한 화면에 보는 탭을 연다. */
  openAllDiffs(): void;
  /** 로컬 개발 서버 주소(포트만도 됨)를 지금 칸의 브라우저 탭으로 연다. 이 컴퓨터 밖·가온 자신이면 false. */
  openWeb(input: string): boolean;
  /** 활성 워크스페이스에서 파일을 올리거나(stage) 내린다. */
  stageFiles(paths: string[], stage: boolean): void;
  setCommitDraft(draft: string): void;
  /** 커밋 칸의 메시지로 올린 변경을 커밋한다. */
  commit(): void;
  /** 올린 변경으로 AI 커밋 메시지를 받아 커밋 칸에 넣는다. */
  suggestCommit(): void;
  /** PR 창을 열고 초안을 받는다. */
  openPr(): void;
  editPr(patch: { title?: string; body?: string; draft?: boolean }): void;
  /** 창에 보이는 제목·본문으로 PR을 만든다. */
  createPr(): void;
  closePr(): void;
  /** 실패한 CI 로그를 지금 보는 채팅의 입력창에 채운다(보내지 않는다). */
  fixCi(): void;
  /** 확인 창에서 누른 뒤에만 부른다. rev는 창을 열 때 화면이 보던 값. */
  discardHunk(path: string, hunk: number, rev: string): void;
  /** PR 리뷰 코멘트를 읽어 고르는 창. 채우기만 하고 보내지 않는다. */
  openReviews(): void;
  pickReview(id: number): void;
  fillReviews(): void;
  closeReviews(): void;
  /** 활성 워크스페이스의 지금 가지를 push한다. confirmMain은 main·master 확인 창에 보인 이름. */
  push(branch: string, confirmMain?: string): void;
  /** 활성 워크스페이스의 폴더 목록을 받는다("" = 루트). fileRoot가 있으면 그 worktree 안. */
  loadTree(dir: string): void;
  /*
   * 파일 동작의 worktree: 그 가온 worktree 안의 파일(없으면 원래 폴더). 모두 활성 워크스페이스 기준.
   */
  /** 파일을 포커스된 칸의 탭으로 연다(이미 열려 있으면 그 탭을 보여 준다). */
  openFile(path: string, worktree?: string): void;
  /** 파일 탭의 내용을 (다시) 읽는다. */
  loadFile(path: string, worktree?: string): void;
  /** 닫힌 파일 탭의 내용을 버린다. 초안은 남는다. */
  forgetFile(path: string, worktree?: string): void;
  /** 저장하지 않은 편집을 둔다. null = 버린다. */
  editDraft(path: string, draft: { base: string; text: string } | null, worktree?: string): void;
  /** 고친 내용을 저장한다. base = 편집을 시작할 때의 내용. force면 디스크가 그사이 바뀌었어도 덮어쓴다. */
  saveFile(path: string, text: string, base: string, opts?: { force?: boolean; worktree?: string }): void;
  /** 파일 탐색기·⌘P가 볼 곳(worktree 이름, 없으면 원래 폴더). */
  setFileRoot(worktree?: string): void;
  /** 활성 워크스페이스의 ⌘P용 전체 파일 목록을 받는다. fileRoot가 있으면 그 worktree 안. */
  loadAllFiles(): void;
  /** 지난 세션을 새 탭으로 이어 연다. */
  resumeSession(sessionId: string): void;
  /** 보고 있는 채팅에 목표를 건다. */
  startGoal(start: GoalStart, chatId?: string): void;
  account(msg: Extract<ClientMsg, { type: `account.${string}` }>): void;
  goalAction(goalId: string, action: "pause" | "resume" | "stop"): void;
  replyGoal(goalId: string, text: string, rule?: string): void;
  addToGoal(goalId: string, text: string): void;
  /** 활성 워크스페이스의 목표를 하위 작업으로 나눈다(플래너 모델 1회). */
  planSquad(text: string, maxUsd?: number): void;
  approveSquad(squadId: string, tasks: { name: string; text: string }[], options?: SquadOptions & { maxUsd?: number | null }): void;
  squadAction(squadId: string, action: "pause" | "resume" | "stop"): void;
  compareSquadTask(squadId: string, taskId: string): void;
  /** 비교에서 본 내용 그대로일 때만 현재 가지에 합친다. */
  mergeSquadTask(squadId: string, taskId: string, seen: SquadSeen): void;
  compareChiefGoal(goalId: string): void;
  /** 비교에서 본 내용 그대로일 때만 현재 가지에 합친다. */
  mergeChiefGoal(goalId: string, seen: SquadSeen): void;
  selectChat(chatId: string): void;
  /** 알림처럼 화면 밖에서 채팅을 연다. 다른 워크스페이스·비서 화면·설정 화면·앞에 있는 파일 탭에서도 그 채팅이 보인다. */
  revealChat(workspaceId: string, chatId: string): void;
  renameChat(chatId: string, title: string): void;
  closeChat(chatId: string): void;
  /** 지금 워크스페이스에서 방금 닫은 채팅 탭을 되살린다(⇧⌘T). */
  /** chatId를 주면 그 닫은 채팅을, 없으면 마지막에 닫은 것을 다시 연다. 되살렸으면 true. */
  reopenChat(chatId?: string): boolean;
  /** 보고 있는 채팅의 설정을 바꾼다. 다음 턴부터 적용된다. */
  configureChat(settings: ChatSettings, chatId?: string): void;
  setSecret(name: string, value: string, packId: string): void;
  openChat(): void;
  sendChat(text: string, images?: ChatImage[], chatId?: string): void;
  /** 응답 중인 채팅의 대기열에 넣는다. */
  queueChat(text: string, images?: ChatImage[], chatId?: string): void;
  /** 실패한 worktree 준비를 다시 시도한다. */
  retrySetup(chatId?: string): void;
  /** 직접 고른 가지의 준비를 실행할지 답한다. id는 화면에 보인 물음의 것. */
  answerSetup(id: string, allow: boolean, chatId?: string): void;
  unqueueChat(index: number, chatId?: string): void;
  /** 대기 메시지를 맨 앞으로 옮겨 곧바로 보낸다. 응답 중이면 중단하고, 끝나면 자동 전송이 보낸다. */
  sendQueuedNow(index: number, chatId?: string): void;
  interrupt(chatId?: string): void;
  /** answers: 질문 도구에 대한 답(질문 → 답). */
  answerPermission(id: string, allow: boolean, answers?: Record<string, string>): void;
  /** 채팅의 안내(오류 카드)를 닫는다. */
  dismissNotice(chatId?: string): void;
  listApprovals(): void;
  openApproval(id: string): void;
  approve(id: string, nonce: string): void;
  rejectApproval(id: string): void;
  closeApproval(): void;
  saveSkill(draft: SkillDraft, scope?: "shared"): void;
  loadSkillScopes(): void;
  moveSkill(name: string, to: "shared" | "project", links?: string[]): void;
  refreshSkill(name: string, links?: string[]): void;
  cancelSkillLinks(): void;
  writePack(draft: PackManifest, confirmed: PackConfirmation): void;
  dismissSuggestion(): void;
  dismissPackSkipped(): void;
  /** 활성 워크스페이스의 diff 코멘트. */
  addComment(comment: Omit<DiffComment, "id">): void;
  removeComment(id: string): void;
  commentsToChat(): void;
  /** Chat이 composerFill을 컴포저에 넣은 뒤 부른다. */
  openRewind(workspaceId: string, chatId: string, uuid: string, blocked?: string): void;
  /** 그 단계 대화를 채팅 자리에 읽기 전용으로 연다. */
  openRelayRun(key: string, workspaceId: string, goalId: string, run: number): void;
  readRunLog(workspaceId: string, chatId: string, goalId?: string): void;
  readRunResult(workspaceId: string, chatId: string, id: string, goalId?: string, run?: number): void;
  /** 펼친 도구 줄의 결과를 묻는다. */
  askTool(scope: { workspaceId: string; chatId: string; goalId?: string; run?: number }, id: string): void;
  answerRuleOffer(goalId: string, offerId: string, accept: boolean): void;
  loadRules(): void;
  setRule(id: string, enabled: boolean): void;
  deleteRule(id: string): void;
  closeRelayRun(key: string): void;
  applyRewind(): void;
  closeRewind(): void;
  takeComposerFill(): void;
  /** 컴포저에 글을 채운다(보내지는 않는다). */
  fillComposer(text: string): void;
  /** 정한 채팅의 입력창에만 글을 채운다. 터미널로 보는 채팅이면 터미널에 붙여 넣는다. 보내지는 않는다. */
  /** 이미지를 받지 못하는 채팅이면 글만 넣고 그 이유를 돌려준다. */
  fillChat(workspaceId: string, chatId: string, text: string, image?: Attachment): string | undefined;
  takeComposerImages(key: string): void;
  takeComposerFor(key: string): void;
  fillGoal(workspaceId: string, chatId: string, text: string): void;
  takeGoalFor(key: string): void;
  /** 파일·diff에서 고른 코드를 활성 채팅 입력창에 붙이고 그 채팅 탭을 보여 준다(⌘L). */
  quoteToChat(text: string): void;
  /** 터미널의 글을 그 워크스페이스의 지금 채팅 입력창에 넣는다. 못 넣으면 이유. */
  terminalToChat(termId: string, workspaceId: string, text: string): string | undefined;
  getData(source: string): void;
  listFiles(dir: string): void;
  getEntry(entry: string, packId: string): void;
  /** custom 위젯의 tool.read. 서버가 read 등급·위젯별 10초 간격을 검사하고 결과를 돌려준다. */
  readTool(widget: string, name: string, args: Record<string, unknown>, packId: string): Promise<unknown>;
  /** 폴더 선택창용. path 생략 = 홈. */
  listBrowse(path?: string): void;
  clearBrowse(): void;
  /** 사용량을 다시 묻는다. 서버가 간격을 제한하므로 자주 불러도 된다. */
  refreshUsage(): void;
  readUsageStats(days: 7 | 30 | 90): void;
  stopUsageStats(): void;
  loadChiefSettings(): void;
  /** 비서 화면을 열거나 닫는다. */
  showChief(open: boolean): void;
  showBoard(open: boolean): void;
  readBoard(): void;
  /** 보드의 카드에서 그 목표의 채팅으로 간다. 닫힌 프로젝트면 열고 간다. */
  openCard(card: { workspaceId: string; chatId?: string; goalId?: string }): void;
  /** 보드의 할 일. move는 before 앞으로(없으면 맨 뒤로). */
  todo(msg: { type: "todo.add"; workspaceId: string; text: string } | { type: "todo.remove"; id: string } | { type: "todo.move"; id: string; before?: string }): void;
  /** 보드에서 일시정지·재개·중단. 재개는 목표의 채팅이 이 창에 있어야 해서, 없으면 먼저 연다. */
  moveGoal(card: { workspaceId: string; chatId?: string; goalId?: string }, action: "pause" | "resume" | "stop"): void;
  /** 보드를 닫지 않고 그 프로젝트를 앞에 둔다(없으면 연다). */
  focusWorkspace(dir: string): void;
  /** 앞에 둔 프로젝트의 새 채팅에서 목표를 시작한다. todoId를 주면 시작한 뒤 그 할 일을 지운다. */
  startFromBoard(start: GoalStart, todoId?: string): void;
  /** 보드에서 분업 비교 창을 열기 전에 그 프로젝트를 연다. */
  ensureWorkspace(dir: string): void;
  /** 비서 화면이 그려졌거나 사라졌다. */
  chiefShow(shown: boolean): void;
  /** 지금까지 온 비서 소식을 읽은 것으로 한다. */
  readChief(): void;
  setChiefDraft(text: string): void;
  sendChief(text: string): void;
  stopChief(): void;
  setChiefModel(model: ChiefModel): void;
  startDraft(draftId: string, content: GoalDraftContent, token?: string): void;
  cancelDraft(draftId: string): void;
  sendReply(replyId: string): void;
  sendControl(controlId: string): void;
  openGoalChat(goalId: string): void;
  setLimits(limits: GoalLimitSettings): void;
  /** 상한과 오늘 남은 금액을 다시 묻는다. */
  loadLimits(): void;
  openSettings(section: "chief" | "agent" | null): void;
  /** 활성 워크스페이스에 빈 .md를 만들고(있으면 그대로) 파일 탭으로 연다. 답은 fileCreate에 온다. */
  createFile(path: string): void;
  describeProject(id: string, description: string): void;
  removeProject(id: string): void;
  loadStats(): void;
  /** 폰 연결용 일회용 링크를 서버에 요청한다. 응답은 state.phonePair. */
  requestPhonePair(terminal?: boolean): void;
  clearPhonePair(): void;
  /** 연결된 폰 목록을 요청하고 이후의 변화를 받는다. */
  loadPhones(): void;
  revokePhone(id: string): void;
  /** 그 폰의 변경 보기를 켜거나 끈다. 결과는 새 목록으로 온다. */
  allowPhoneChanges(id: string, allow: boolean): void;
  allowPhoneControl(id: string, allow: boolean): void;
}

let socket: { send(m: ClientMsg): void } | undefined;
let chatSeq = 0;
/** 앱을 켤 때 읽은 폴더별 채팅 탭. 그 폴더의 workspace.ready를 받으면 한 번 되살리고 지운다. */
const savedChats = new Map<string, SavedChats>();
/** 직접 닫은 채팅 탭(워크스페이스별, 최근 것이 뒤). 앱을 끄면 잊는다. */
const closedChats = new Map<string, SavedChat[]>();
const CLOSED_KEPT = 20;
let commentSeq = 0;
let toolSeq = 0;
const toolWaits = new Map<string, { resolve(v: unknown): void; reject(e: Error): void }>();

export const useStore = create<State & Actions>((set, get) => {
  /** 대기열의 첫 메시지를 보낸다. 비어 있으면 아무것도 하지 않는다. */
  const sendNext = (workspaceId: string, chatId: string) => {
    const next = get().chats[chatKey(workspaceId, chatId)]?.queue[0];
    if (next === undefined) return;
    dispatch({ type: "local.queue.send", workspaceId, chatId });
    socket?.send({ type: "chat.send", text: next.text, ...(next.images ? { images: next.images } : {}), workspaceId, chatId });
  };
  const dispatch = (m: ServerMsg | LocalMsg) => {
    if (m.type === "term.data" || m.type === "term.exit") return routeTerminal(m);
    switch (m.type) {
      case "db.list":
      case "db.form":
      case "db.tree":
      case "db.result":
      case "db.rows":
      case "db.error":
      case "db.lost":
      case "db.notice":
      case "db.ai.text":
      case "db.ai.done":
      case "db.ai.error":
      case "db.access":
        return routeDb(m);
    }
    if (m.type === "term.profile") return useTerminals.setState({ profile: m.profile });
    if (m.type === "tool.result") {
      const w = toolWaits.get(m.requestId);
      toolWaits.delete(m.requestId);
      return m.error === undefined ? w?.resolve(m.result) : w?.reject(new Error(m.error));
    }
    // 지워진 worktree의 채팅은 되살리지 않는다(같은 이름의 worktree가 새로 생긴다).
    if (m.type === "worktrees" && !m.error) {
      const names = new Set(m.list.map((x) => x.name));
      const kept = closedChats.get(m.workspaceId)?.filter((c) => !c.worktree || names.has(c.worktree));
      if (kept) closedChats.set(m.workspaceId, kept);
    }
    if (m.type === "workspace.closed") useTerminals.getState().forgetWorkspace(m.workspaceId);
    if (m.type === "workspace.closed") useDb.getState().suspend(Object.values(usePanes.getState().layouts[m.workspaceId]?.panes ?? {}).flatMap((p) => p.tabs.flatMap((t) => (t.kind === "db" ? [t.dbId] : []))));
    const before = get().chats;
    const reports = m.type === "chief.state" ? newReports(get().chief, m) : [];
    const goals = m.type === "goal.update" || m.type === "goal.list" ? goalChanges(get(), m) : [];
    if (m.type === "goal.update" || m.type === "goal.list" || m.type === "squad.update" || m.type === "squad.list") useDismissed.getState().sync(m);
    // 서버가 worktree를 지웠다. 그 폴더를 보던 탭을 닫는다(채팅 탭은 서버가 이미 닫았다).
    if (m.type === "worktrees" && m.removed) {
      const { workspaceId, removed } = m;
      const { chats, files } = worktreeTabs(get(), usePanes.getState().layouts[workspaceId], workspaceId, removed);
      for (const chatId of chats) dispatch({ type: "local.chat.closed", workspaceId, chatId });
      for (const { paneId, tab } of files) {
        usePanes.getState().close(workspaceId, paneId, tab);
        dispatch({ type: "local.file.close", workspaceId, path: tab.path, worktree: removed });
      }
      if (get().fileRoot[workspaceId] === removed) dispatch({ type: "local.fileRoot", workspaceId });
    }
    set((s) => reduce(s, m));
    // 만든(또는 이미 있던) 파일을 연다. 그 사이 다른 워크스페이스로 옮겼으면 열지 않는다.
    if (m.type === "file.create" && !m.error && get().activeWorkspace === m.workspaceId) get().openFile(m.path);
    if (reports.length && !(get().chiefShown && windowFocused())) {
      for (const r of reports) showNotification(chiefNotification(r), () => {
        dispatch({ type: "local.revealed" });
        get().showChief(true);
      });
    }
    // 탭이 사라졌거나 서버가 채팅으로 다시 열었으면 그 채팅의 터미널도 끝낸다. 되돌리는 중(local.chat.term)이면 chat.open의 fromTerm이 끝낸다.
    // 닫은 채팅의 확대 값은 지운다.
    if (before !== get().chats) {
      const gone = Object.keys(before).filter((k) => !get().chats[k]);
      if (gone.length) useZoom.getState().drop(...gone.flatMap((k) => [zoomKey("chat", k), zoomKey("term", k)]));
    }
    if (m.type !== "local.chat.term" && before !== get().chats) {
      for (const [k, c] of Object.entries(before)) if (c.term && get().chats[k]?.term?.id !== c.term.id) socket?.send({ type: "term.close", termId: c.term.id });
    }
    // 맥에서 붙인 이름을 폰에서도 보이게 알린다. 서버는 이름을 저장하지 않으므로 채팅이 열릴 때마다 다시 알린다.
    if (m.type === "local.chat.rename" || m.type === "chat.ready") {
      const title = get().chats[chatKey(m.workspaceId, m.chatId)]?.title;
      if (title || m.type === "local.chat.rename") socket?.send({ type: "chat.title", workspaceId: m.workspaceId, chatId: m.chatId, title: title ?? "" });
    }
    // 팩을 만들며 말해 둔 첫 문장은 새 채팅이 열리는 때 한 번만 보낸다.
    if (m.type === "chat.ready") {
      socket?.send({ type: "goal.list", workspaceId: m.workspaceId });
      socket?.send({ type: "squad.list", workspaceId: m.workspaceId });
      // 다시 연 세션은 설정을 모른다. 화면이 갖고 있는 설정을 알려 준다.
      const settings = get().chats[chatKey(m.workspaceId, m.chatId)]?.settings;
      if (settings && Object.values(settings).some(Boolean)) socket?.send({ type: "chat.configure", settings, workspaceId: m.workspaceId, chatId: m.chatId });
      const first = get().firstMessage[m.workspaceId];
      if (first) {
        dispatch({ type: "local.first", workspaceId: m.workspaceId, text: null });
        if (get().activeWorkspace === m.workspaceId) dispatch({ type: "local.user", text: first });
        socket?.send({ type: "chat.send", text: first, workspaceId: m.workspaceId, chatId: m.chatId });
      }
    }
    if (m.type === "chat.ready") {
      const key = chatKey(m.workspaceId, m.chatId);
      const run = whenReady.get(key);
      whenReady.delete(key);
      run?.();
    }
    if (m.type === "workspace.ready") {
      useTerminals.getState().workspaceReady(m.workspaceId);
      const saved = savedChats.get(m.dir);
      savedChats.delete(m.dir);
      if (saved?.list.length) {
        // 새로 여는 채팅 id(c1, c2 …)가 되살린 탭과 겹치지 않게 순번을 넘긴다.
        for (const c of saved.list) chatSeq = Math.max(chatSeq, Number(/^c(\d+)$/.exec(c.id)?.[1] ?? 0));
        dispatch({ type: "local.chats.restore", workspaceId: m.workspaceId, ...saved });
      }
      const { harness } = get();
      if (harness) reopenChats(get(), m.workspaceId, harness).forEach((o) => socket?.send(o));
      showCard();
    }
    if (m.type === "chat.event" || m.type === "permission.request" || goals.length) {
      const focused = windowFocused();
      const notes = goals.length ? goals.map((g) => goalNotificationFor(g.goal, g.before, get(), focused)) : [notificationFor(m as ServerMsg, get(), focused)];
      for (const note of notes) if (note) showNotification(note, () => get().revealChat(note.workspaceId, note.chatId));
    }
    // 입력창이 보이게 그 채팅 탭을 앞으로 가져온다.
    if (m.type === "git.ciLog" && get().ciBox[m.workspaceId]?.filled) {
      const layout = usePanes.getState().layouts[m.workspaceId];
      if (layout) usePanes.getState().reveal(m.workspaceId, layout.focused, { kind: "chat", chatId: get().ciBox[m.workspaceId]!.chatId });
    }
    if (m.type === "chat.rewind" && m.result.state === "done") {
      for (const msg of rewindRefreshMsgs(get(), usePanes.getState().layouts)) socket?.send(msg);
    }
    // 단계의 에이전트가 고쳤을 수 있으니 열린 파일 탭을 다시 읽는다.
    if (m.type === "relay.item" && m.item.type === "done") {
      for (const msg of reloadFileMsgs(m.workspaceId, usePanes.getState().layouts[m.workspaceId])) socket?.send(msg);
    }
    // 응답이 끝난 채팅에 대기열이 있으면 다음 것을 보낸다. 오류로 끝나면 사용자가 보고 결정하도록 멈춘다.
    if (m.type === "chat.event" && m.event.type === "done") {
      socket?.send({ type: "usage.get" });
      // 에이전트가 고쳤을 수 있으니 열린 파일 탭을 다시 읽는다.
      for (const msg of reloadFileMsgs(m.workspaceId, usePanes.getState().layouts[m.workspaceId])) socket?.send(msg);
      sendNext(m.workspaceId, m.chatId);
    }
  };
  /** 보드에서 누른 카드. 그 폴더가 열린 뒤에 간다. */
  let pendingCard: { workspaceId: string; chatId?: string; goalId?: string; /** 그 채팅에 간 뒤에 할 일. */ then?: () => void } | null = null;
  /** 서버는 메시지를 동시에 처리한다. 막 연 채팅에 보낼 것은 chat.ready를 받은 뒤에 보낸다. */
  const whenReady = new Map<string, () => void>();
  const showCard = () => {
    const card = pendingCard;
    const w = card && get().workspaces.find((x) => x.id === card.workspaceId);
    if (!card || !w) return;
    pendingCard = null;
    dispatch({ type: "local.workspace.select", id: w.id });
    if (!card.chatId) return;
    // 새로 연 폴더의 기본 채팅은 아직 목록에 없을 수 있다.
    if (w.chats.includes(card.chatId)) get().revealChat(w.id, card.chatId);
    else if (card.chatId !== DEFAULT_CHAT && !get().reopenChat(card.chatId))
      return dispatch({ type: "error", message: card.goalId ? "그 목표의 채팅 탭은 닫혀 있습니다. 프로젝트만 열었습니다." : "그 채팅은 이 창에 없습니다(다른 창에서 응답 중일 수 있습니다). 프로젝트만 열었습니다." });
    // 여기까지 왔고 then이 있으면 그 채팅은 방금 여는 중이다.
    if (card.then) whenReady.set(chatKey(w.id, card.chatId), card.then);
  };
  /** 보고 있는 채팅이 터미널이면 입력창이 없으니, 입력창에 넣을 글을 터미널에 붙여 넣는다(보내지는 않는다). */
  // 붙여넣기 표시를 끝내는 문자가 글에 섞여 있으면 뒤가 키 입력으로 읽힌다.
  const paste = (termId: string, text: string) => socket?.send({ type: "term.input", termId, data: `\x1b[200~${text.replaceAll("\x1b", "")}\x1b[201~` });
  const pasteIfTerminal = () => {
    const { composerFill } = get();
    const { term } = selectChat(get());
    if (!composerFill || !term) return;
    dispatch({ type: "local.composerFill.taken" });
    paste(term.id, composerFill.text);
  };
  return {
    ...initialState(),
    connect() {
      if (socket) return;
      socket = connectSocket(dispatch, (connected) => {
        dispatch({ type: "local.connected", connected });
        dbConnected(connected);
        if (connected) socket?.send({ type: "term.profile.get" });
        // 비서 화면을 열지 않아도 소식 알림과 안 읽은 수를 받는다.
        if (connected) socket?.send({ type: "chief.open" });
        // 다시 붙은 서버는 아무것도 열려 있지 않다. 열어 두었던 워크스페이스를 다시 열고, 채팅은 workspace.ready를 받으면 잇는다.
        if (connected && get().workspaces.length) restoreMsgs(pickLayout(get())).forEach((o) => socket?.send(o));
      });
      bindTerminalSocket(socket.send);
      bindDbSocket(socket.send);
    },
    selectPackTab(tab) {
      const workspaceId = get().activeWorkspace;
      if (workspaceId) dispatch({ type: "local.packTab", workspaceId, tab });
    },
    attachPack(packId) {
      const workspaceId = get().activeWorkspace;
      if (workspaceId) socket?.send({ type: "pack.attach", workspaceId, packId });
    },
    createPack(name) {
      const workspaceId = get().activeWorkspace;
      if (workspaceId) socket?.send({ type: "pack.create", workspaceId, name });
    },
    createTool(text) {
      const workspaceId = get().activeWorkspace;
      if (!workspaceId || !get().harness) return;
      dispatch({ type: "local.first", workspaceId, text: `도구를 만들어 줘: ${text}` });
      get().newChat();
    },
    toolOpened: () => dispatch({ type: "local.tool.opened" }),
    placeTool(packId) {
      const choice = get().toolChoice;
      if (!choice) return;
      socket?.send({ type: "tool.place", workspaceId: choice.workspaceId, draftId: choice.draftId, packId });
      dispatch({ type: "local.tool.choice.done" });
    },
    openToolChoice(draftId) {
      const workspaceId = get().activeWorkspace;
      if (workspaceId) socket?.send({ type: "tool.choose.open", workspaceId, draftId });
    },
    dismissToolChoice: () => dispatch({ type: "local.tool.choice.done" }),
    openBundle() {
      const workspaceId = get().activeWorkspace;
      if (!workspaceId) return;
      dispatch({ type: "local.bundle.open", workspaceId });
      socket?.send({ type: "bundle.list", workspaceId });
    },
    previewBundle(name, items) {
      const b = get().bundle;
      if (!b) return;
      dispatch({ type: "local.bundle.wait" });
      socket?.send({ type: "bundle.preview", workspaceId: b.workspaceId, name, items });
    },
    saveBundle(name, items, confirmed) {
      const b = get().bundle;
      if (!b?.preview) return;
      dispatch({ type: "local.bundle.wait" });
      socket?.send({ type: "bundle.save", workspaceId: b.workspaceId, name, items, confirmed, fingerprint: b.preview.fingerprint });
    },
    backBundle: () => dispatch({ type: "local.bundle.back" }),
    closeBundle: () => dispatch({ type: "local.bundle.close" }),
    dismissToolSkills: () => dispatch({ type: "local.tool.skills.dismiss" }),
    detachPack(packId) {
      const workspaceId = get().activeWorkspace;
      if (workspaceId) socket?.send({ type: "pack.detach", workspaceId, packId });
    },
    sharePack(packId) {
      const workspaceId = get().activeWorkspace;
      if (workspaceId) socket?.send({ type: "pack.share", workspaceId, packId });
    },
    trustPack() {
      const workspaceId = get().activeWorkspace;
      const confirm = activeConfirm(get());
      if (workspaceId && confirm) socket?.send({ type: "pack.trust", workspaceId, packId: confirm.packId, fingerprint: confirm.fingerprint });
    },
    dismissPackConfirm(packId) {
      const workspaceId = get().activeWorkspace;
      if (workspaceId) dispatch({ type: "local.pack.confirm.dismiss", workspaceId, packId });
    },
    chooseHarness: (id) => dispatch({ type: "local.harness", id }),
    openWorkspace: (dir, packId) => {
      dispatch({ type: "local.chief", open: false });
      socket?.send(packId ? { type: "workspace.create", dir, packId } : { type: "workspace.open", dir });
    },
    openChatSpace: () => {
      dispatch({ type: "local.chief", open: false });
      socket?.send({ type: "workspace.open", chat: true });
    },
    restoreWorkspaces() {
      const saved = loadLayout();
      for (const [dir, chats] of Object.entries(saved?.chats ?? {})) savedChats.set(dir, chats);
      restoreMsgs(saved).forEach((m) => socket?.send(m));
    },
    closeWorkspace: (id) => socket?.send({ type: "workspace.close", workspaceId: id }),
    selectWorkspace: (id) => {
      dispatch({ type: "local.chief", open: false });
      dispatch({ type: "local.workspace.select", id });
    },
    newChat(opts) {
      dispatch({ type: "local.chief", open: false });
      const harness = opts?.harness ?? get().harness;
      const w = activeWorkspaceView(get());
      if (!harness || !w) return;
      const chatId = `c${++chatSeq}`;
      // chatId는 실행마다 c1부터 다시 세므로, 지난 실행의 worktree를 엉뚱하게 이어 쓰지 않게 이름은 따로 무작위로 만든다.
      const worktree = typeof opts?.worktree === "string" ? opts.worktree : opts?.worktree ? crypto.randomUUID().slice(0, 8) : undefined;
      const untrusted = !!(opts?.branch || opts?.base || opts?.untrusted || opts?.outside);
      dispatch({ type: "local.chat.new", workspaceId: w.id, chatId, harness, settings: defaultSettings(harness, { untrusted }), defaulted: true, ...(untrusted && bypassByDefault(harness) ? { withheld: true } : {}), ...(opts?.outside ? { outside: true } : {}), ...(worktree ? { worktree } : {}) });
      socket?.send({ type: "chat.open", harness, workspaceId: w.id, chatId, ...(worktree ? { worktree, ...(opts?.branch ? { branch: opts.branch } : {}), ...(opts?.base ? { base: opts.base } : {}), ...(opts?.label ? { label: opts.label } : {}) } : {}) });
      return chatId;
    },
    forkChat(chatId) {
      const w = activeWorkspaceView(get());
      if (!w) return;
      const src = chatId ?? w.activeChat;
      const newId = `c${++chatSeq}`;
      const msg = forkOpen(get(), w.id, src, newId);
      if (!msg) return;
      // 이름은 원래 채팅 이름(없으면 첫 질문 첫 줄)에 "갈래"를 붙인다.
      const c = get().chats[chatKey(w.id, src)];
      const base = c?.title ?? c?.messages.find((m) => m.role === "user")?.text.split("\n")[0]?.trim().slice(0, 30) ?? "대화";
      dispatch({ type: "local.chat.new", workspaceId: w.id, chatId: newId, harness: "claude", ...(c?.settings ? { settings: c.settings } : {}), ...(c?.outside ? { outside: true } : {}), ...(msg.worktree ? { worktree: msg.worktree } : {}) });
      dispatch({ type: "local.chat.rename", workspaceId: w.id, chatId: newId, title: `${base} · 갈래` });
      socket?.send(msg);
    },
    viewAsTerminal(chatId) {
      const w = activeWorkspaceView(get());
      const c = w && get().chats[chatKey(w.id, chatId)];
      if (!w || w.chat || !c?.ready || (c.harness ?? get().harness) !== "claude") return;
      // 첫 응답이 끝나야 세션 id를 안다. 그 전에 옮기면 대화를 잃는다.
      if (c.streaming && !c.sessionId) return;
      dispatch({ type: "local.chat.term", workspaceId: w.id, chatId, term: { id: `chat-${crypto.randomUUID()}`, session: c.sessionId ?? crypto.randomUUID() } });
    },
    viewAsChat(chatId) {
      const w = activeWorkspaceView(get());
      const c = w && get().chats[chatKey(w.id, chatId)];
      if (!w || !c?.term) return;
      dispatch({ type: "local.chat.term", workspaceId: w.id, chatId, term: null });
      socket?.send({ type: "chat.open", harness: "claude", workspaceId: w.id, chatId, fromTerm: c.term.id, ...(c.sessionId ? { resume: c.sessionId } : {}), ...(c.worktree ? { worktree: c.worktree.name } : {}) });
    },
    termToChat(paneId, tab) {
      const w = activeWorkspaceView(get());
      if (!w || !tab.session) return;
      const chatId = `c${++chatSeq}`;
      dispatch({ type: "local.chat.new", workspaceId: w.id, chatId, sessionId: tab.session, harness: "claude", ...(tab.settings ? { settings: tab.settings } : {}) });
      // 채팅 탭을 먼저 넣어야 탭이 하나뿐인 칸이 접히지 않는다.
      usePanes.getState().reveal(w.id, paneId, { kind: "chat", chatId });
      // 터미널에서 바꾼 크기는 이 채팅을 터미널로 볼 때 그대로 쓴다.
      useZoom.getState().move(zoomKey("term", tab.termId), zoomKey("term", chatKey(w.id, chatId)));
      usePanes.getState().close(w.id, paneId, tab);
      socket?.send({ type: "chat.open", harness: "claude", workspaceId: w.id, chatId, resume: tab.session, fromTerm: tab.termId });
    },
    loadCommands() {
      const w = activeWorkspaceView(get());
      if (w) socket?.send({ type: "commands.list", workspaceId: w.id });
    },
    loadPorts() {
      const w = activeWorkspaceView(get());
      if (w) socket?.send({ type: "ports.list", workspaceId: w.id });
    },
    loadGit() {
      const w = activeWorkspaceView(get());
      if (w) socket?.send({ type: "git.status", workspaceId: w.id });
    },
    loadGitDiff(path) {
      const w = activeWorkspaceView(get());
      if (w) socket?.send({ type: "git.diff", workspaceId: w.id, path });
    },
    loadAllDiffs() {
      const w = activeWorkspaceView(get());
      if (w) socket?.send({ type: "git.diffAll", workspaceId: w.id });
    },
    openAllDiffs() {
      dispatch({ type: "local.chief", open: false });
      const w = activeWorkspaceView(get());
      const layout = w && usePanes.getState().layouts[w.id];
      if (w && layout) usePanes.getState().reveal(w.id, layout.focused, { kind: "diff" });
    },
    openWeb(input) {
      dispatch({ type: "local.chief", open: false });
      const w = activeWorkspaceView(get());
      const layout = w && usePanes.getState().layouts[w.id];
      const url = localUrl(input, ownPorts());
      if (!w || !layout || !url) return false;
      usePanes.getState().reveal(w.id, layout.focused, { kind: "web", url });
      return true;
    },
    stageFiles(paths, stage) {
      const w = activeWorkspaceView(get());
      if (w) socket?.send({ type: "git.stage", workspaceId: w.id, paths, stage });
    },
    setCommitDraft(draft) {
      const w = activeWorkspaceView(get());
      if (w) dispatch({ type: "local.git.draft", workspaceId: w.id, draft });
    },
    commit() {
      const w = activeWorkspaceView(get());
      const message = w && get().commitBox[w.id]?.draft;
      if (!w || !message?.trim()) return;
      dispatch({ type: "local.git.busy", workspaceId: w.id, busy: "commit" });
      socket?.send({ type: "git.commit", workspaceId: w.id, message });
    },
    push(branch, confirmMain) {
      const w = activeWorkspaceView(get());
      if (!w || get().pushBox[w.id]?.busy) return;
      dispatch({ type: "local.git.push", workspaceId: w.id, branch });
      socket?.send({ type: "git.push", workspaceId: w.id, branch, ...(confirmMain !== undefined && { confirmMain }) });
    },
    openPr() {
      const w = activeWorkspaceView(get());
      if (!w) return;
      dispatch({ type: "local.pr.open", workspaceId: w.id });
      socket?.send({ type: "git.prDraft", workspaceId: w.id });
    },
    editPr(patch) {
      const w = activeWorkspaceView(get());
      if (w) dispatch({ type: "local.pr.edit", workspaceId: w.id, ...patch });
    },
    createPr() {
      const w = activeWorkspaceView(get());
      const box = w && get().prBox[w.id];
      if (!w || !box?.form || box.creating || !box.form.title.trim()) return;
      const { branch, base, title, body } = box.form;
      dispatch({ type: "local.pr.creating", workspaceId: w.id });
      socket?.send({ type: "git.prCreate", workspaceId: w.id, branch, base, title, body, ...(box.draft && { draft: true as const }) });
    },
    closePr() {
      const w = activeWorkspaceView(get());
      if (w) dispatch({ type: "local.pr.close", workspaceId: w.id });
    },
    fixCi() {
      const w = activeWorkspaceView(get());
      if (!w || get().ciBox[w.id]?.busy) return;
      dispatch({ type: "local.ci.request", workspaceId: w.id, chatId: w.activeChat });
      // 터미널 입력으로는 남이 만든 글을 보내지 않는다.
      if (selectChat(get()).term) return dispatch({ type: "git.ciLog", workspaceId: w.id, error: "터미널로 보는 중에는 넣지 않습니다. 채팅으로 바꾼 뒤 눌러 주세요" });
      socket?.send({ type: "git.ciLog", workspaceId: w.id });
    },
    openReviews() {
      const w = activeWorkspaceView(get());
      if (!w) return;
      dispatch({ type: "local.review.open", workspaceId: w.id, chatId: w.activeChat });
      socket?.send({ type: "git.prComments", workspaceId: w.id });
    },
    pickReview(id) {
      const w = activeWorkspaceView(get());
      if (w) dispatch({ type: "local.review.pick", workspaceId: w.id, id });
    },
    fillReviews() {
      const w = activeWorkspaceView(get());
      const chatId = w && get().reviewBox[w.id]?.chatId;
      if (!w || !chatId) return;
      const before = get().composerFill?.n;
      dispatch({ type: "local.review.fill", workspaceId: w.id });
      // 컴포저가 있는 채팅 칸을 보여 준다(파일 탭을 보고 있었으면 넣은 글이 안 보인다).
      const layout = usePanes.getState().layouts[w.id];
      if (get().composerFill && get().composerFill!.n !== before && layout) usePanes.getState().reveal(w.id, layout.focused, { kind: "chat", chatId });
    },
    closeReviews() {
      const w = activeWorkspaceView(get());
      if (w) dispatch({ type: "local.review.close", workspaceId: w.id });
    },
    discardHunk(path, hunk, rev) {
      const w = activeWorkspaceView(get());
      if (!w) return;
      dispatch({ type: "local.discard", workspaceId: w.id });
      socket?.send({ type: "git.discard", workspaceId: w.id, path, hunk, rev });
    },
    suggestCommit() {
      const w = activeWorkspaceView(get());
      if (!w) return;
      dispatch({ type: "local.git.busy", workspaceId: w.id, busy: "suggest" });
      socket?.send({ type: "git.suggest", workspaceId: w.id });
    },
    loadTree(dir) {
      const w = activeWorkspaceView(get());
      const worktree = w && fileRootOf(get(), w.id);
      if (w) socket?.send({ type: "tree.list", workspaceId: w.id, dir, ...(worktree ? { worktree } : {}) });
    },
    openFile(path, worktree) {
      dispatch({ type: "local.chief", open: false });
      const w = activeWorkspaceView(get());
      const layout = w && usePanes.getState().layouts[w.id];
      if (!w || !layout) return;
      usePanes.getState().reveal(w.id, layout.focused, { kind: "file", path, ...(worktree ? { worktree } : {}) });
      socket?.send({ type: "file.view", workspaceId: w.id, path, ...(worktree ? { worktree } : {}) });
    },
    loadFile(path, worktree) {
      const w = activeWorkspaceView(get());
      if (w) socket?.send({ type: "file.view", workspaceId: w.id, path, ...(worktree ? { worktree } : {}) });
    },
    forgetFile(path, worktree) {
      const w = activeWorkspaceView(get());
      if (w) dispatch({ type: "local.file.close", workspaceId: w.id, path, ...(worktree ? { worktree } : {}) });
    },
    editDraft(path, draft, worktree) {
      const w = activeWorkspaceView(get());
      if (w) dispatch({ type: "local.file.draft", workspaceId: w.id, path, draft, ...(worktree ? { worktree } : {}) });
    },
    saveFile(path, text, base, opts) {
      const w = activeWorkspaceView(get());
      if (!w) return;
      const at = opts?.worktree ? { worktree: opts.worktree } : {};
      dispatch({ type: "local.file.saving", workspaceId: w.id, path, ...at });
      socket?.send({ type: "file.save", workspaceId: w.id, path, text, base, ...(opts?.force ? { force: true as const } : {}), ...at });
    },
    setFileRoot(worktree) {
      const w = activeWorkspaceView(get());
      if (w) dispatch({ type: "local.fileRoot", workspaceId: w.id, ...(worktree ? { worktree } : {}) });
    },
    loadAllFiles() {
      const w = activeWorkspaceView(get());
      const worktree = w && fileRootOf(get(), w.id);
      if (w) socket?.send({ type: "files.all", workspaceId: w.id, ...(worktree ? { worktree } : {}) });
    },
    loadHistory() {
      const w = activeWorkspaceView(get());
      if (w) socket?.send({ type: "history.list", workspaceId: w.id });
    },
    loadGitPr() {
      const w = activeWorkspaceView(get());
      if (w) socket?.send({ type: "git.pr", workspaceId: w.id });
    },
    loadGitIssue(number) {
      const w = activeWorkspaceView(get());
      if (w) socket?.send({ type: "git.issue", workspaceId: w.id, number });
    },
    refineGoal(id, text) {
      const w = activeWorkspaceView(get());
      if (w) socket?.send({ type: "goal.refine", workspaceId: w.id, id, text });
    },
    loadUserMcp() {
      socket?.send({ type: "mcp.user.get" });
    },
    setUserMcp(name, on) {
      const names = (get().userMcp ?? []).filter((s) => (s.name === name ? on : s.on)).map((s) => s.name);
      socket?.send({ type: "mcp.user.set", names });
    },
    loadSshHosts() {
      socket?.send({ type: "ssh.hosts" });
    },
    loadBots: () => socket?.send({ type: "bot.status" }),
    setBotToken: (platform, value) => socket?.send({ type: "bot.token", platform, value }),
    startBot: (platform, channel, allowUser) => socket?.send({ type: "bot.start", platform, channel, allowUser }),
    stopBot: (platform) => socket?.send({ type: "bot.stop", platform }),
    loadIssues() {
      const w = activeWorkspaceView(get());
      if (w) socket?.send({ type: "git.issues", workspaceId: w.id });
    },
    openIssues() {
      dispatch({ type: "local.chief", open: false });
      const w = activeWorkspaceView(get());
      const layout = w && usePanes.getState().layouts[w.id];
      if (w && layout) usePanes.getState().reveal(w.id, layout.focused, { kind: "issues" });
    },
    openDatabase() {
      dispatch({ type: "local.chief", open: false });
      const w = activeWorkspaceView(get());
      const layout = w && usePanes.getState().layouts[w.id];
      if (w && layout) usePanes.getState().openDb(w.id, layout.focused);
    },
    loadBranches() {
      const id = activeWorkspaceView(get())?.id;
      if (id) socket?.send({ type: "branch.list", workspaceId: id });
    },
    loadWorktreeSetup() {
      const w = activeWorkspaceView(get());
      if (!w) return;
      dispatch({ type: "local.setup.open", workspaceId: w.id });
      socket?.send({ type: "worktree.setup.get", workspaceId: w.id });
    },
    saveWorktreeSetup(command, files) {
      const w = activeWorkspaceView(get());
      if (w) socket?.send({ type: "worktree.setup.save", workspaceId: w.id, command, files });
    },
    loadWorktrees(workspaceId) {
      const id = workspaceId ?? activeWorkspaceView(get())?.id;
      if (id) socket?.send({ type: "worktree.list", workspaceId: id });
    },
    removeWorktree(name, workspaceId) {
      const id = workspaceId ?? activeWorkspaceView(get())?.id;
      if (!id) return;
      if (!workspaceId) return void socket?.send({ type: "worktree.remove", workspaceId: id, name });
      const { chats, terms } = worktreeTabs(get(), undefined, id, name);
      // 지난 답이 남아 있으면 새 답으로 착각한다.
      set((s) => ({ worktrees: { ...s.worktrees, [id]: { list: s.worktrees[id]?.list ?? [] } } }));
      socket?.send({ type: "worktree.remove", workspaceId: id, name, close: { chats, terms } });
    },
    renameWorktree(name, label, workspaceId) {
      const id = workspaceId ?? activeWorkspaceView(get())?.id;
      if (id) socket?.send({ type: "worktree.rename", workspaceId: id, name, label });
    },
    searchHistory(query) {
      const w = activeWorkspaceView(get());
      if (!w) return;
      dispatch({ type: "local.history.search", workspaceId: w.id, query });
      if (query.trim()) socket?.send({ type: "history.search", workspaceId: w.id, query });
    },
    resumeSession(sessionId) {
      dispatch({ type: "local.chief", open: false });
      const { harness } = get();
      const w = activeWorkspaceView(get());
      if (!harness || !w) return;
      const chatId = `c${++chatSeq}`;
      const outside = isOutsideSession(sessionId);
      dispatch({ type: "local.chat.new", workspaceId: w.id, chatId, sessionId, harness, settings: defaultSettings(harness, { untrusted: outside }), defaulted: true, ...(outside ? { outside: true, ...(bypassByDefault(harness) ? { withheld: true } : {}) } : {}) });
      socket?.send({ type: "chat.open", harness, workspaceId: w.id, chatId, resume: sessionId });
    },
    renameChat(chatId, title) {
      const w = activeWorkspaceView(get());
      if (w) dispatch({ type: "local.chat.rename", workspaceId: w.id, chatId, title });
    },
    selectChat(chatId) {
      dispatch({ type: "local.chief", open: false });
      const w = activeWorkspaceView(get());
      if (w) dispatch({ type: "local.chat.select", workspaceId: w.id, chatId });
    },
    revealChat(workspaceId, chatId) {
      if (!get().workspaces.some((w) => w.id === workspaceId && w.chats.includes(chatId))) return;
      dispatch({ type: "local.chief", open: false });
      if (get().activeWorkspace !== workspaceId) dispatch({ type: "local.workspace.select", id: workspaceId });
      dispatch({ type: "local.chat.select", workspaceId, chatId });
      dispatch({ type: "local.revealed" });
    },
    closeChat(chatId) {
      const w = activeWorkspaceView(get());
      if (!w) return;
      closedChats.set(w.id, [...(closedChats.get(w.id) ?? []), savedChat(get(), w.id, chatId)].slice(-CLOSED_KEPT));
      socket?.send({ type: "chat.close", workspaceId: w.id, chatId });
      dispatch({ type: "local.chat.closed", workspaceId: w.id, chatId });
    },
    reopenChat(chatId) {
      const w = activeWorkspaceView(get());
      const stack = w && closedChats.get(w.id);
      const at = chatId === undefined ? (stack?.length ?? 0) - 1 : (stack?.map((c) => c.id).lastIndexOf(chatId) ?? -1);
      const saved = stack?.[at];
      const harness = saved?.harness ?? get().harness;
      if (!w || !stack || !saved || !harness) return false;
      stack.splice(at, 1);
      // 마지막 탭을 닫으면 기본 채팅이 그 자리를 채운다. 같은 id가 이미 열려 있으면 새 id로 연다.
      let id = saved.id;
      while (w.chats.includes(id)) id = `c${++chatSeq}`;
      dispatch({ type: "local.chats.restore", workspaceId: w.id, list: [{ ...saved, id }], active: id });
      reopenChats(get(), w.id, harness).filter((o) => o.chatId === id).forEach((o) => socket?.send(o));
      dispatch({ type: "local.revealed" });
      return true;
    },
    configureChat(settings, chatId) {
      const w = activeWorkspaceView(get());
      if (!w) return;
      const id = chatId ?? w.activeChat;
      dispatch({ type: "local.chat.configure", workspaceId: w.id, chatId: id, settings });
      socket?.send({ type: "chat.configure", settings, workspaceId: w.id, chatId: id });
    },
    setSecret: (name, value, packId) => socket?.send({ type: "secret.set", name, value, packId, workspaceId: get().activeWorkspace ?? undefined }),
    openChat() {
      const harness = selectChat(get()).harness ?? get().harness;
      const w = activeWorkspaceView(get());
      if (!harness || !w) return;
      dispatch({ type: "local.chatRequested", settings: defaultSettings(harness) });
      socket?.send({ type: "chat.open", harness, workspaceId: w.id, chatId: w.activeChat });
    },
    sendChat(text, images, chatId) {
      const w = activeWorkspaceView(get());
      if (!w) return;
      askNotificationPermission();
      dispatch({ type: "local.user", text, images, chatId });
      socket?.send({ type: "chat.send", text, ...(images?.length ? { images } : {}), workspaceId: w.id, chatId: chatId ?? w.activeChat });
    },
    retrySetup(chatId) {
      const w = activeWorkspaceView(get());
      if (w) socket?.send({ type: "chat.setup.retry", workspaceId: w.id, chatId: chatId ?? w.activeChat });
    },
    answerSetup(id, allow, chatId) {
      const w = activeWorkspaceView(get());
      if (w) socket?.send({ type: "chat.setup.answer", workspaceId: w.id, chatId: chatId ?? w.activeChat, id, allow });
    },
    queueChat(text, images, chatId) {
      const w = activeWorkspaceView(get());
      if (w) dispatch({ type: "local.queue.add", workspaceId: w.id, chatId: chatId ?? w.activeChat, text, images });
    },
    unqueueChat(index, chatId) {
      const w = activeWorkspaceView(get());
      if (w) dispatch({ type: "local.queue.remove", workspaceId: w.id, chatId: chatId ?? w.activeChat, index });
    },
    sendQueuedNow(index, chatId) {
      const w = activeWorkspaceView(get());
      if (!w) return;
      const id = chatId ?? w.activeChat;
      const chat = get().chats[chatKey(w.id, id)];
      if (!chat?.queue[index] || chat.sendingNow) return;
      dispatch({ type: "local.queue.now", workspaceId: w.id, chatId: id, index });
      // 오류로 끝나 대기열이 멈춘 채팅은 중단할 것 없이 바로 보낸다.
      if (chat.streaming) socket?.send({ type: "chat.interrupt", workspaceId: w.id, chatId: id });
      else sendNext(w.id, id);
    },
    interrupt(chatId) {
      const w = activeWorkspaceView(get());
      if (w) socket?.send({ type: "chat.interrupt", workspaceId: w.id, chatId: chatId ?? w.activeChat });
    },
    account: (msg) => socket?.send(msg),
    startGoal(start, chatId) {
      const w = activeWorkspaceView(get());
      if (!w) return;
      askNotificationPermission();
      socket?.send({ type: "goal.start", ...start, workspaceId: w.id, chatId: chatId ?? w.activeChat });
    },
    goalAction: (goalId, action) => socket?.send({ type: `goal.${action}`, goalId }),
    replyGoal: (goalId, text, rule) => socket?.send({ type: "goal.reply", goalId, text, ...(rule !== undefined ? { rule } : {}) }),
    answerRuleOffer: (goalId, offerId, accept) => socket?.send({ type: "goal.rule", goalId, offerId, accept }),
    loadRules: () => socket?.send({ type: "rules.list" }),
    setRule: (id, enabled) => socket?.send({ type: "rules.set", id, enabled }),
    deleteRule: (id) => socket?.send({ type: "rules.delete", id }),
    addToGoal: (goalId, text) => socket?.send({ type: "goal.add", goalId, text }),
    planSquad(text, maxUsd) {
      const w = activeWorkspaceView(get());
      if (!w) return;
      askNotificationPermission();
      socket?.send({ type: "squad.plan", workspaceId: w.id, text, ...(maxUsd ? { maxUsd } : {}) });
    },
    approveSquad: (squadId, tasks, options) => socket?.send({ type: "squad.approve", squadId, tasks, ...options }),
    squadAction: (squadId, action) => socket?.send({ type: `squad.${action}`, squadId }),
    compareChiefGoal(goalId) {
      dispatch({ type: "local.chief.compare", goalId });
      socket?.send({ type: "chief.compare", goalId });
    },
    mergeChiefGoal(goalId, { into, head, tip, tree }) {
      dispatch({ type: "local.chief.compare", goalId, keep: true });
      socket?.send({ type: "chief.merge", goalId, seen: { into, head, tip, tree } });
    },
    compareSquadTask(squadId, taskId) {
      dispatch({ type: "local.squad.compare", squadId, taskId });
      socket?.send({ type: "squad.compare", squadId, taskId });
    },
    mergeSquadTask(squadId, taskId, { into, head, tip, tree }) {
      dispatch({ type: "local.squad.compare", squadId, taskId, keep: true });
      socket?.send({ type: "squad.merge", squadId, taskId, seen: { into, head, tip, tree } });
    },
    listApprovals: () => socket?.send({ type: "approval.list" }),
    openApproval: (id) => socket?.send({ type: "approval.open", id }),
    approve: (id, nonce) => socket?.send({ type: "approval.approve", id, nonce }),
    rejectApproval: (id) => socket?.send({ type: "approval.reject", id }),
    closeApproval: () => dispatch({ type: "local.approval.close" }),
    saveSkill: (draft, scope) => socket?.send({ type: "skill.save", draft, workspaceId: get().activeWorkspace ?? undefined, ...(scope ? { scope } : {}) }),
    loadSkillScopes: () => socket?.send({ type: "skill.scopes", workspaceId: get().activeWorkspace ?? undefined }),
    refreshSkill: (name, links) => socket?.send({ type: "skill.refresh", workspaceId: get().activeWorkspace ?? undefined, name, ...(links ? { links } : {}) }),
    cancelSkillLinks: () => set({ skillLinks: null }),
    moveSkill(name, to, links) {
      const workspaceId = get().activeWorkspace;
      if (workspaceId) socket?.send({ type: "skill.move", workspaceId, name, to, ...(links ? { links } : {}) });
    },
    writePack: (draft, confirmed) => socket?.send({ type: "pack.write", draft, confirmed }),
    dismissSuggestion: () => dispatch({ type: "local.suggestion.dismiss" }),
    dismissPackSkipped: () => dispatch({ type: "local.packSkipped.dismiss" }),
    addComment(comment) {
      const id = get().activeWorkspace;
      if (id) dispatch({ type: "local.comment.add", workspaceId: id, comment: { ...comment, id: `k${++commentSeq}` } });
    },
    removeComment(commentId) {
      const id = get().activeWorkspace;
      if (id) dispatch({ type: "local.comment.remove", workspaceId: id, id: commentId });
    },
    openRewind(workspaceId, chatId, uuid, blocked) {
      dispatch({ type: "local.rewind.open", workspaceId, chatId, uuid, ...(blocked ? { blocked } : {}) });
      if (!blocked) socket?.send({ type: "chat.rewind", workspaceId, chatId, uuid });
    },
    applyRewind() {
      const r = get().rewind;
      if (!r || r.applying || r.result?.state !== "preview") return;
      dispatch({ type: "local.rewind.apply" });
      socket?.send({ type: "chat.rewind", workspaceId: r.workspaceId, chatId: r.chatId, uuid: r.uuid, apply: true });
    },
    closeRewind: () => dispatch({ type: "local.rewind.close" }),
    openRelayRun(key, workspaceId, goalId, run) {
      dispatch({ type: "local.relay.view", key, view: { goalId, run } });
      socket?.send({ type: "relay.read", workspaceId, goalId, run });
    },
    readRunLog: (workspaceId, chatId, goalId) => socket?.send({ type: "runlog.read", workspaceId, chatId, ...(goalId ? { goalId } : {}) }),
    readRunResult: (workspaceId, chatId, id, goalId, run) => socket?.send({ type: "runlog.result", workspaceId, chatId, id, ...(goalId ? { goalId } : {}), ...(run === undefined ? {} : { run }) }),
    askTool: (scope, id) => socket?.send({ type: "chat.tool", ...scope, id }),
    closeRelayRun: (key) => dispatch({ type: "local.relay.view", key, view: null }),
    takeComposerFill: () => dispatch({ type: "local.composerFill.taken" }),
    fillComposer(text) {
      dispatch({ type: "local.composerFill", text });
      pasteIfTerminal();
    },
    fillChat(workspaceId, chatId, text, image) {
      const key = chatKey(workspaceId, chatId);
      const chat = get().chats[key];
      if (chat?.term) paste(chat.term.id, text);
      else dispatch({ type: "local.composerFor", key, text });
      if (!image) return;
      if (chat?.term) return "터미널에는 이미지를 붙이지 못해 글만 넣었습니다";
      if ((chat?.harness ?? get().harness) !== "claude") return "이 채팅은 이미지를 받지 못해 글만 넣었습니다(이미지는 Claude 채팅에만 붙일 수 있습니다)";
      dispatch({ type: "local.composerImage", key, image });
    },
    takeComposerImages: (key) => dispatch({ type: "local.composerImages.taken", key }),
    takeComposerFor: (key) => dispatch({ type: "local.composerFor.taken", key }),
    fillGoal: (workspaceId, chatId, text) => dispatch({ type: "local.goalFor", key: chatKey(workspaceId, chatId), text }),
    takeGoalFor: (key) => dispatch({ type: "local.goalFor.taken", key }),
    quoteToChat(text) {
      const w = activeWorkspaceView(get());
      if (!w) return;
      dispatch({ type: "local.composerFill", text });
      pasteIfTerminal();
      const layout = usePanes.getState().layouts[w.id];
      if (layout) usePanes.getState().reveal(w.id, layout.focused, { kind: "chat", chatId: w.activeChat });
    },
    terminalToChat(termId, workspaceId, text) {
      const w = activeWorkspaceView(get());
      if (!w || w.id !== workspaceId || !w.chats.includes(w.activeChat)) return "넣을 채팅이 없습니다";
      if (get().chats[chatKey(w.id, w.activeChat)]?.term?.id === termId) return "지금 채팅이 이 터미널이라 넣지 않았습니다";
      if (!text.trim()) return "넣을 글이 없습니다";
      get().quoteToChat(quoteTerminal(text));
    },
    commentsToChat() {
      const id = get().activeWorkspace;
      if (!id) return;
      dispatch({ type: "local.comment.toChat", workspaceId: id });
      pasteIfTerminal();
    },
    readTool: (widget, name, args, packId) =>
      new Promise((resolve, reject) => {
        const workspaceId = get().activeWorkspace;
        if (!socket || !workspaceId) return reject(new Error("서버에 연결되지 않았습니다"));
        const requestId = `t${++toolSeq}`;
        // 업스트림을 처음 띄우면 오래 걸릴 수 있어 넉넉히 기다린다.
        const timer = setTimeout(() => toolWaits.delete(requestId) && reject(new Error("조회 시간 초과")), 30_000);
        toolWaits.set(requestId, {
          resolve: (v) => (clearTimeout(timer), resolve(v)),
          reject: (e) => (clearTimeout(timer), reject(e)),
        });
        socket.send({ type: "tool.read", workspaceId, packId, requestId, widget, name, args });
      }),
    getEntry: (entry, packId) => socket?.send({ type: "entry.get", entry, packId, workspaceId: get().activeWorkspace ?? undefined }),
    listFiles: (dir) => socket?.send({ type: "files.list", dir, workspaceId: get().activeWorkspace ?? undefined }),
    getData: (source) => socket?.send({ type: "data.get", source, workspaceId: get().activeWorkspace ?? undefined }),
    listBrowse: (dir) => socket?.send({ type: "fs.list", path: dir }),
    clearBrowse: () => dispatch({ type: "local.browse.clear" }),
    refreshUsage: () => socket?.send({ type: "usage.get" }),
    readUsageStats: (days) => {
      dispatch({ type: "local.usageStats.clear" });
      socket?.send({ type: "usage.stats", days });
    },
    stopUsageStats: () => {
      socket?.send({ type: "usage.stats.stop" });
      dispatch({ type: "local.usageStats.clear" });
    },
    showChief(open) {
      dispatch({ type: "local.chief", open });
      if (open) socket?.send({ type: "chief.open" });
    },
    chiefShow: (shown) => dispatch({ type: "local.chiefShown", shown }),
    readChief() {
      const { chief } = get();
      if (chief?.unread) socket?.send({ type: "chief.seen", report: lastReport(chief) });
    },
    setChiefDraft: (text) => dispatch({ type: "local.chiefDraft", text }),
    sendChief: (text) => socket?.send({ type: "chief.send", text }),
    stopChief: () => socket?.send({ type: "chief.stop" }),
    setChiefModel: (model) => socket?.send({ type: "chief.model", model }),
    startDraft: (draftId, content, token) => (askNotificationPermission(), socket?.send({ type: "chief.draft.start", draftId, content, ...(token ? { token } : {}) })),
    cancelDraft: (draftId) => socket?.send({ type: "chief.draft.cancel", draftId }),
    sendReply: (replyId) => socket?.send({ type: "chief.reply.send", replyId }),
    sendControl: (controlId) => socket?.send({ type: "chief.control.send", controlId }),
    showBoard: (open) => dispatch({ type: "local.board", open }),
    readBoard: () => socket?.send({ type: "board.read" }),
    openCard({ workspaceId, chatId, goalId }) {
      dispatch({ type: "local.board", open: false });
      // 비서가 돌리는 채팅은 서버가 폴더까지 열어 보여 준다.
      if (chatId?.startsWith("chief-") && goalId) return void socket?.send({ type: "chief.goal.chat", goalId });
      pendingCard = { workspaceId, ...(chatId ? { chatId } : {}), ...(goalId ? { goalId } : {}) };
      if (get().workspaces.some((w) => w.id === workspaceId)) showCard();
      else socket?.send({ type: "workspace.open", dir: workspaceId });
    },
    todo(msg) {
      socket?.send(msg);
      socket?.send({ type: "board.read" });
    },
    moveGoal(card, action) {
      const { goalId, workspaceId, chatId } = card;
      if (!goalId) return;
      const send = () => {
        socket?.send({ type: `goal.${action}`, goalId });
        socket?.send({ type: "board.read" });
      };
      if (action !== "resume" || get().workspaces.some((w) => w.id === workspaceId && chatId && w.chats.includes(chatId))) return send();
      // 비서의 채팅은 서버가 깨워서 재개한다. 나머지는 탭을 열거나 되살린 뒤에 재개한다.
      if (chatId?.startsWith("chief-")) return send();
      dispatch({ type: "local.board", open: false });
      pendingCard = { workspaceId, ...(chatId ? { chatId } : {}), goalId, then: send };
      if (get().workspaces.some((w) => w.id === workspaceId)) showCard();
      else socket?.send({ type: "workspace.open", dir: workspaceId });
    },
    startFromBoard(start, todoId) {
      const chatId = get().newChat();
      if (!chatId) return;
      // newChat은 보드를 닫는다. 카드가 옮겨지는 것을 보이게 다시 연다.
      dispatch({ type: "local.board", open: true });
      const workspaceId = get().activeWorkspace!;
      askNotificationPermission();
      whenReady.set(chatKey(workspaceId, chatId), () => {
        socket?.send({ type: "goal.start", ...start, workspaceId, chatId, ...(todoId ? { todoId } : {}) });
        socket?.send({ type: "board.read" });
      });
    },
    focusWorkspace(dir) {
      if (get().workspaces.some((w) => w.id === dir)) dispatch({ type: "local.workspace.select", id: dir });
      else socket?.send({ type: "workspace.open", dir });
    },
    ensureWorkspace(dir) {
      if (!get().workspaces.some((w) => w.id === dir)) socket?.send({ type: "workspace.open", dir });
    },
    openGoalChat: (goalId) => socket?.send({ type: "chief.goal.chat", goalId }),
    loadChiefSettings() {
      socket?.send({ type: "chief.open" });
      socket?.send({ type: "limits.get" });
      socket?.send({ type: "project.list" });
    },
    setLimits: ({ maxConcurrent, dailyUsd }) => socket?.send({ type: "limits.set", maxConcurrent, dailyUsd }),
    createFile(path) {
      const w = activeWorkspaceView(get());
      if (!w) return;
      set({ fileCreate: null });
      socket?.send({ type: "file.create", workspaceId: w.id, path });
    },
    loadLimits: () => socket?.send({ type: "limits.get" }),
    openSettings: (settingsRequest) => set({ settingsRequest }),
    describeProject: (id, description) => socket?.send({ type: "project.describe", id, description }),
    removeProject: (id) => socket?.send({ type: "project.remove", id }),
    loadStats: () => socket?.send({ type: "stats.get" }),
    requestPhonePair: (terminal) => socket?.send({ type: "phone.pair", terminal: !!terminal }),
    clearPhonePair: () => dispatch({ type: "local.phonePair.clear" }),
    loadPhones: () => socket?.send({ type: "phone.list" }),
    revokePhone: (id) => socket?.send({ type: "phone.revoke", id }),
    allowPhoneChanges: (id, allow) => socket?.send({ type: "phone.changes", id, allow }),
    allowPhoneControl: (id, allow) => socket?.send({ type: "phone.control", id, allow }),
    answerPermission(id, allow, answers) {
      socket?.send({ type: "permission.answer", id, allow, ...(answers ? { answers } : {}) });
      dispatch({ type: "local.permission.answered", id });
    },
    dismissNotice: (chatId) => dispatch({ type: "local.notice.dismiss", chatId }),
  };
});

// 가져온 글이 든 세션은 id를 기억해, 지난 세션으로 다시 열어도 전체 허용을 넣지 않는다.
useStore.subscribe((s, before) => {
  if (s.chats === before.chats) return;
  for (const c of Object.values(s.chats)) if (c.outside && c.sessionId) rememberOutside(c.sessionId);
});
