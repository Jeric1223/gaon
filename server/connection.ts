import { listCommands } from "./commands/list";
import { listDir, readSource } from "./data/source";
import { listAllFiles, listTree, saveFile, viewFile } from "./files/view";
import { listBrowseDir } from "./fs/browse";
import { MAKER_INSTRUCTION, packInstruction, toolInstruction } from "./maker/instruction";
import { parseMarkers } from "./maker/markers";
import { writePack } from "./maker/packWriter";
import { splitRefined } from "./goal/refine";
import { ranWithoutCost } from "./goal/cost";
import type { ChiefService } from "./chief/service";
import type { ChiefHost, Screen } from "./chief/host";
import { gitCommit, gitStage, stagedSummary } from "./git/commit";
import { gitIssue, gitIssues, lookupPr } from "./git/pr";
import { gitPush } from "./git/ship";
import { ciFailure } from "./git/ciLog";
import { ghExec, type GhRun } from "./git/gh";
import { diffWithDiscard, discardHunk } from "./git/hunk";
import { prComments } from "./git/prComments";
import { prCreate, prDraft, type PrWriter } from "./git/prCreate";
import { listPorts } from "./ports";
import { activeRewinds, activeTurns, displayPath, fingerprint, overlaps, rewindError, touchesActive } from "./rewind";
import { createMarkdown } from "./files/create";
import { appStats } from "./stats";
import { gitDiff, gitDiffAll, gitImageDiff, gitStatus, root as gitRoot } from "./git/status";
import { changeSummary } from "./goal/changes";
import { worktreeOf } from "./goal/workDir";
import type { Judge } from "./goal/judge";
import { checkStages, currentRun } from "./goal/relay";
import { RuleStore } from "./goal/rules";
import { Stages, type StageOrigin } from "./goal/stages";
import { byChief, GoalRunner, type TurnResult } from "./goal/runner";
import type { Clock } from "./goal/limitResume";
import { type Planner, SetupFailed, SquadRunner, type Synth } from "./goal/squad";
import { GoalStore, SquadStore, TodoStore } from "./goal/store";
import { APP_PAUSE, USER_PAUSE } from "../shared/goalNotice";
import { runCheck } from "./goal/verify";
import { exec } from "./git/status";
import { compareOrMerge, worktreeTarget } from "./compareMerge";
import { headOf, isPrepared, prepare, preparingIn, sha } from "./worktreePrepare";
import { SetupStore } from "./worktreeSetup";
import { ensureWorktree, listBranches, listWorktrees, removeWorktree, renameWorktree, worktreeCwd } from "./git/worktree";
import { loadPack } from "./packs/loader";
import { createPackReader, type Connect, type PackReader } from "./packs/reader";
import { startRecords, type RecordClock } from "./packs/records";
import { mcpFingerprint, packDiff, trustFingerprint, TrustStore } from "./packs/trust";
import { discardDraft, draftDir, draftRel, parkDraft, pendingRel, placeTool, readDraft, type ToolDraft } from "./packs/toolDraft";
import { watchPack } from "./packs/watch";
import { cronMatches } from "./skills/cron";
import { listSkills, saveSkill, skillFingerprint, skillPrompt, type Skill } from "./skills/store";
import { LinkConfirm, type SharedSkills } from "./skills/shared";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, stat, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import type { UserMcpStore } from "./userMcp";
import { readSshConfig, sshCommand, sshHosts } from "./terminal/ssh";
import path from "node:path";
import { BRAND } from "../shared/brand";
import type { LoadedPack, PackManifest } from "../shared/pack";
import type { GoalStart, Goal, PhoneAgent, PhoneChat, ChatImage, ChatSettings, ModelOption, ClientMsg, HarnessInfo, PhoneWorkspace, RelayHint, RunSection, RunStep, ServerMsg, SetupAsk, SessionHit, SessionSummary, TermProfile, TranscriptItem, UsageLimits, RewindView, PermissionMode } from "../shared/protocol";
import { ApprovalQueue } from "./approvals/queue";
import { SpendLedger } from "./approvals/spend";
import type { GatewayInfo, SecretStore } from "./gateway/gateway";
import type { startGateway } from "./gateway/gateway";
import { getGuard, type CommitRequest, type Read } from "./guards";
import { buildBundle, listItems, writeBundle } from "./packs/bundle";
import { inspectMcpExposure } from "./harness/exposure";
import { PERMISSION_MODES, type ChatSession, type OpenSessionOptions, type PermissionReply } from "./harness/manager";
import { phoneChanges, phoneDiff } from "./phone/changes";
import { forMac, toolDetail } from "./phone/view";
import { topGoals, type UsageReader } from "./history/usage";
import { boardCards, type BusyChat, PrCache } from "./board";
import { parseTranscript } from "./history/claude";
import { finishSteps, runParser, type Wait } from "./history/runlog";
import type { Hub } from "./phone/hub";
import type { PhoneService } from "./phone/service";
import type { BotService } from "./bots/service";
import { agentCommand, type Command, type SpawnPty, Terminals } from "./terminal/terminals";
import { attachPack, createBlankPack, createWorkspace, detachPack, exportPack, installSkills, listPackIds, openWorkspace, packDir, readWorkspacePack, type Workspace } from "./workspace/workspace";

import type { AccountStore } from "./accounts";
import type { OpenDb } from "./db/driver";
import type { DbConnectionStore } from "./db/store";
import { DbAccess } from "./db/access";
import { DbAi, type SqlWriter } from "./db/ai";
import { DbChat } from "./db/chat";
import { withMentions } from "./db/mentionBlock";
import { DbTabs } from "./db/tabs";
import { LimitError, type GoalLimits } from "./chief/limits";
import type { ProjectStore } from "./chief/projects";

const isStrings = (v: unknown): v is string[] => Array.isArray(v) && v.length <= 500 && v.every((x) => typeof x === "string");

export interface ConnectionDeps {
  /** Claude 계정 전환. 없으면 account.*를 무시한다. */
  accounts?: AccountStore;
  packs: LoadedPack[];
  secrets: SecretStore;
  harness: { list(): HarnessInfo[]; open(o: OpenSessionOptions): ChatSession };
  startGateway: typeof startGateway;
  /** 마법사로 만든 팩을 저장하는 폴더(팩 id별 하위 폴더). 없으면 pack.write를 거부한다. */
  userPacksDir?: string;
  /** dir 없이 workspace.open할 때 여는 폴더. 없으면 홈 아래 BRAND.settingsDir 이름(`~/gaon`). */
  defaultWorkspaceDir?: string;
  /** 일반 채팅(대화 전용) 폴더. 없으면 `~/.gaon/chats`. */
  chatDir?: string;
  /** prepare 호출을 승인 요청으로 바꾸는 팩별 변환기(금액 환산). 없으면 게이트웨이 기본값(fail closed). */
  toRequest?: (tool: string, args: Record<string, unknown>, preview: unknown, read: Read) => CommitRequest | Promise<CommitRequest>;
  /** 터미널 셸. 없으면 $SHELL. 테스트에서 rc 파일 영향 없는 셸을 쓰려고 받는다. */
  shell?: string;
  /** 터미널 pty를 여는 함수. 없으면 node-pty. bun 테스트는 파이프로 도는 가짜를 넣는다. */
  spawnPty?: SpawnPty;
  /** Claude 요금제 사용량 조회. 없으면 usage.get을 무시한다. */
  usage?: () => Promise<UsageLimits | null>;
  /** 사용량 분석(기록 읽기). 없으면 usage.stats를 쓸 수 없다. */
  usageReader?: UsageReader;
  /** 한도 자동 재개가 보는 시계. 테스트가 바꾼다. */
  clock?: Clock;
  /** 터미널 모양(iTerm 프로필). 없으면 term.profile.get에 null을 보낸다. */
  termProfile?: () => Promise<TermProfile | null>;
  /** ~/.ssh/config 내용(원격 터미널 Host 목록). 없으면 집 폴더의 파일을 읽는다. */
  sshConfig?: () => Promise<string>;
  /** 올린 변경으로 커밋 메시지를 만든다. 없으면 git.suggest에 error를 보낸다. */
  commitMessage?: (s: { diff: string; recent: string[] }) => Promise<string>;
  /** 목표 글을 다듬는 AI. 없으면 goal.refine에 error를 보낸다. */
  goalRefiner?: (text: string) => Promise<string>;
  /** 프로젝트별 AI 조회 허용. 연결끼리 같이 써야 한다. 없으면 메모리에만 둔다. */
  dbAccess?: DbAccess;
  /** DB 탭의 ⌘I가 부르는 AI. 없으면 db.ai.ask에 error를 보낸다. */
  sqlWriter?: SqlWriter;
  /** PR 초안을 쓰는 AI. 없으면 커밋 제목과 파일 목록으로 채운다. */
  prWriter?: PrWriter;
  /** gh 실행. 테스트가 가짜를 넣는다. */
  gh?: GhRun;
  /** 작업 폴더의 지난 세션 목록과 내용. strip은 첫 메시지 앞의 가온 안내문. */
  history?: {
    list(cwd: string, strip: string): Promise<SessionSummary[]>;
    read(cwd: string, id: string, strip: string): Promise<{ items: TranscriptItem[] } | null>;
    /** 내용 검색. 없으면 빈 결과. */
    search?(cwd: string, query: string, strip: string): Promise<SessionHit[]>;
    /** 세션 기록 원문의 from 바이트부터(실행 기록). */
    raw?(cwd: string, id: string, from: number): Promise<{ text: string; from: number; next: number } | null>;
    /** 세션 기록이 있는가. 없으면 늘 없다고 본다. */
    has?(cwd: string, id: string): Promise<boolean>;
  };
  /** 워크스페이스별로 승인한 팩 지문. 없으면 메모리에만 둔다(재시작하면 다시 확인받는다). */
  trust?: TrustStore;
  /** 위젯 tool.read가 쓰는 업스트림 연결. 테스트에서 가짜를 넣는다. */
  connectUpstream?: Connect;
  /** 팩 records의 시계. 테스트에서 가짜를 넣는다. */
  recordClock?: RecordClock;
  /** 폰 미러링용 등록부. 있으면 이 연결의 채팅 이벤트를 폰에도 알리고, 폰의 채팅 명령을 받는다. */
  hub?: Hub;
  /** 폰 연결(페어링 링크 발급, 연결된 폰 목록·해제). 없으면 phone.*을 거부한다. */
  phone?: { pair(opts?: { terminal?: boolean }): Promise<{ link: string; expiresAt: number; pairId?: string }> } & Partial<Pick<PhoneService, "devices" | "revoke" | "subscribe" | "allowChanges" | "allowControl">>;
  /** 봇(Slack·Discord·Telegram) 연결. 없으면 bot.*을 거부한다. */
  bots?: BotService;
  /** 폴더별 worktree 준비 설정. 없으면 메모리에만 둔다. */
  setups?: SetupStore;
  /** 준비 명령 시간 제한. 테스트가 줄인다. */
  setupTimeoutMs?: number;
  /** 저장한 DB 접속. 없으면 db.*를 거부한다. */
  dbs?: DbConnectionStore;
  /** 채팅에서 켤 수 있는 개인 MCP. 없으면 mcp.user.*를 거부한다. */
  userMcp?: UserMcpStore;
  /** 모든 곳에서 쓰는 스킬. 없으면 그 범위를 거부한다. */
  sharedSkills?: SharedSkills;
  /** DB를 여는 함수. 테스트가 가짜를 넣는다. */
  openDb?: OpenDb;
  /** 채팅별 git worktree를 만드는 폴더(~/.gaon/worktrees). 없으면 worktree 채팅을 거부한다. */
  worktreeRoot?: string;
  /** 목표 저장소. 없으면 메모리에만 둔다. */
  goals?: GoalStore;
  /** 목표의 규칙. 연결끼리 같이 써야 한다. 없으면 메모리에만 둔다. */
  rules?: RuleStore;
  /** 목표 비서. 없으면 goal.start를 거부한다. */
  judge?: Judge;
  /** 동시 목표 수·하루 비용 상한. 모든 연결이 하나를 같이 쓴다. 없으면 상한이 없다(테스트). */
  limits?: GoalLimits;
  /** 연 적 있는 폴더 목록. 없으면 기억하지 않는다. */
  projects?: ProjectStore;
  /** 총괄 비서(서버에 하나). */
  chief?: ChiefService;
  /** 비서가 시작한 목표의 채팅을 가진 곳(서버에 하나). 창의 연결이 그 채팅의 메시지를 넘긴다. */
  host?: ChiefHost;
  /** 호스트의 연결: 창이 없다. 팩을 붙이지 않고(승인·commit 도구 없음) 예약 스킬을 돌리지 않는다. */
  headless?: true;
  /** 분업(목표를 하위 작업으로 나눠 동시에 돌리기). judge와 셋 다 있을 때만 쓴다. */
  squads?: SquadStore;
  /** 보드의 할 일. 없으면 이 연결의 메모리에만 둔다. */
  todos?: TodoStore;
  planner?: Planner;
  synth?: Synth;
}

/**
 * 앱(데스크톱·개발 서버)이 반드시 넘겨야 하는 의존성. 빠지면 typecheck가 실패한다 — 선택 항목이라 조용히 꺼지는 일이 없게.
 * 여기서 빼는 것은 Connection의 기본값을 그대로 쓰거나 테스트만 바꿔 끼우는 것뿐이다. ConnectionDeps에 새로 더한 것은 저절로 필수가 된다.
 */
export type AppDeps = Required<Omit<ConnectionDeps, "defaultWorkspaceDir" | "chatDir" | "toRequest" | "shell" | "spawnPty" | "sshConfig" | "gh" | "connectUpstream" | "openDb" | "userMcp" | "sharedSkills" | "recordClock" | "clock" | "setupTimeoutMs" | "headless">>;

/** 폰이 붙을 때 보내는 지난 대화의 채팅당 상한(오래된 것부터 버린다). */
const MAX_TRANSCRIPT_ITEMS = 500;
const MAX_TITLE = 200;
/** 화면(web/src/chatGroups.ts)과 같은 규칙: 첫 메시지에서 글이 있는 첫 줄을 40자까지. */
const autoTitle = (text: string): string | undefined => {
  const line = text.split("\n").map((l) => l.trim()).find(Boolean);
  return line && line.length > 40 ? `${line.slice(0, 40)}…` : line;
};

const DEFAULT_CHAT = "main";

/** 붙은 팩들의 mcp를 하나로 합친다(harness의 commit 도구 검사용). 이름이 겹치면 팩 id를 붙여 구분한다. */
function mergeMcp(packs: Array<{ id: string; pack: LoadedPack }>): PackManifest["mcp"] {
  const out: NonNullable<PackManifest["mcp"]> = {};
  for (const { id, pack } of packs) {
    for (const [k, v] of Object.entries(pack.manifest.mcp ?? {})) out[k in out ? `${id}/${k}` : k] = v;
  }
  return Object.keys(out).length ? out : undefined;
}

/** 채팅 안의 팩 하나 몫: 그 팩 전용 게이트웨이와 승인 대기열(가드·MCP가 팩마다 다르다). */
interface Pool {
  packId: string;
  gateway: GatewayInfo;
  queue: ApprovalQueue;
}
/** 채팅 하나: 세션과 붙은 팩마다의 게이트웨이·승인 대기열. */
/** 창이 여럿이어도 PR 조회의 동시 수와 기억은 하나다. */
const sharedPrs = new PrCache();

interface Chat {
  session: ChatSession;
  /** 이 채팅을 연 값. 이어달리기의 단계 세션이 폴더·게이트웨이·신뢰 여부를 그대로 물려받는다. */
  options: Omit<OpenSessionOptions, "resume" | "fork" | "askPermission">;
  /** 세션이 도는 폴더(worktree 채팅이면 그 경로). */
  cwd: string;
  pools: Pool[];
  /** 주문 한도 장부. 팩이 달라도 같은 폴더의 한도를 같이 센다. */
  spend?: SpendLedger;
  busy: boolean;
  /** 이번 응답을 시작한 시각과, 앱을 켠 뒤 쓴 비용(작업 보드). */
  busySince?: number;
  costUsd?: number;
  instructed: boolean;
  /** 이번 응답을 사용자가 멈췄다. */
  interrupted?: boolean;
  harness: string;
  /** 지난 세션 id(이어 연 것, 또는 마지막 턴의 것). */
  sessionId?: string;
  /** 마지막으로 정한 설정. 폰이 모델만 바꿀 때 권한 모드를 그대로 두려고 기억한다. */
  settings: ChatSettings;
  /** 사용자에게 보여 준 되돌리기 미리보기. 같은 것을 확인했을 때만 실행한다. */
  rewindPreview?: { uuid: string; fingerprint: string };
  /** AI가 DB를 조회할 수 있는 채팅이면 있다. 이어달리기의 단계 세션도 같이 쓴다. */
  db?: DbChat;
}
/** 워크스페이스에 붙은 팩 하나(dir = <ws>/.gaon/packs/<id>)와 그 팩의 실행 상태. */
interface PackSlot {
  /** 승인을 거쳐 반영된 팩. 처음 읽은 팩이 승인 전이면 없다. */
  pack?: LoadedPack;
  /** 승인을 기다리는 팩 변경(pack.confirm을 보냄). 승인 전에는 pack을 그대로 쓴다. */
  pending?: LoadedPack;
  /** 이 팩 폴더 감시를 멈춘다. */
  unwatch?: () => void;
  /** 위젯 tool.read용 조회기. 처음 조회할 때 만들고, 팩의 mcp가 바뀌거나 팩·워크스페이스를 닫으면 닫는다. */
  reader?: PackReader;
  /** 팩 records 주기 기록을 멈춘다. 팩을 반영할 때마다 새로 시작한다. */
  stopRecords?: () => void;
}
interface OpenWorkspace {
  ws: Workspace;
  chats: Map<string, Chat>;
  /** 붙은 팩들. 키 = 팩 id(= 폴더 이름). 모두 동시에 켜져 있다. */
  packs: Map<string, PackSlot>;
  /** 여는 중에 팩을 다 읽으면 풀린다. */
  loading?: Promise<void>;
}
interface PendingPermission {
  resolve: (reply: PermissionReply) => void;
  workspaceId: string;
  chatId: string;
  req: { tool: string; server?: string; input?: unknown; stage?: string; why?: string };
}

/** 화면의 답. allow면 id가 지금 내용과 같을 때만 실행한다. */
type SetupAnswer = { id: string; allow: boolean };

/** 폰에게 이유를 돌려줘야 하는 거절. 다른 오류와 달리 hub까지 던져 폰에 phone.error로 보낸다. */
class PhoneRefusal extends Error {}
/** 실패를 보낸 폰에 알리는 명령. 맥 화면에서 한 일이 아니므로 맥에는 띄우지 않는다. */
const TELL_PHONE = new Set<ClientMsg["type"]>(["chat.send", "chat.open", "chat.configure", "chat.tool", "commands.list", "goal.start", "goal.refine", "goal.add", "goal.pause", "goal.resume", "goal.stop", "goal.reply", "term.open", "changes.list", "changes.diff"]);
/** 폰이 새 채팅에서 고를 에이전트(openSession이 여는 것). */
const PHONE_AGENTS = ["claude", "codex"];

const MAX_REFINE_CHARS = 8000;
const MAX_TODO_CHARS = 20_000;

/** 분업 하위 작업의 채팅 id. */
const squadChat = (squad: { id: string }, task: { name: string }) => `sq-${squad.id.slice(0, 6)}-${task.name}`;

/** WebSocket 한 연결의 상태와 메시지 처리. 전송 수단은 send 콜백으로 주입한다. */
export class Connection {
  /** 열린 워크스페이스. 키 = workspace.dir(= 프로토콜의 workspaceId). */
  private workspaces = new Map<string, OpenWorkspace>();
  /** 연 폴더 id → 실제 경로. 링크를 거쳐 연 창도 비서가 돌리는 채팅(실제 경로)을 알아본다. */
  private realDirs = new Map<string, string>();
  /** 메시지가 workspaceId를 생략했을 때 쓰는, 마지막으로 연 워크스페이스. */
  private active?: string;
  /** PR을 만드는 중인 워크스페이스(두 번 누르기). */
  private creatingPr = new Set<string>();
  private permissions = new Map<string, PendingPermission>();
  private rules: RuleStore;
  private dbAccess: DbAccess;
  private setups: SetupStore;
  private todos: TodoStore;
  /** 준비 중인 채팅(tkey → 취소). 채팅·폴더를 닫으면 명령을 끝낸다. */
  private opening = new Map<string, AbortController>();
  /** 준비에 실패한 채팅의 다시 열기(tkey → 같은 조건의 openChat). */
  private retries = new Map<string, () => Promise<unknown>>();
  /** 직접 고른 가지에서 준비를 실행할지 묻고 기다리는 채팅(tkey → 보인 내용의 id와 다시 열기). */
  private asks = new Map<string, { id: string; open: (answer: SetupAnswer) => Promise<unknown> }>();
  private terminals: Terminals;
  private trust: TrustStore;
  /** 채팅별 지난 대화(키 = workspaceId + 채팅 id). 폰이 나중에 붙어도 이어 볼 수 있게 쌓는다. */
  /** 여는 중인 터미널(termId → 끝나면 풀린다). */
  private termOpening = new Map<string, Promise<void>>();
  private transcripts = new Map<string, TranscriptItem[]>();
  /** 채팅별 승인·질문 대기(실행 기록)와 그것을 보기 시작한 때. 창이 다시 붙으면 처음부터다. */
  private waits = new Map<string, Wait[]>();
  /** 실행 기록을 읽은 곳(폴더·세션). 도는 중에는 덧붙은 줄만 읽는다. */
  /** 작업 보드의 PR. 보드를 읽을 때만 묻는다. */
  private prs: PrCache;
  private usageAbort?: AbortController;
  private runParsers = new Map<string, { parser: ReturnType<typeof runParser>; next: number }>();
  private openedAt = new Map<string, number>();
  /** 채팅 이름(맥에서 붙인 것과 첫 메시지에서 뽑은 것)과 마지막으로 글이 오간 시각. 기록은 앞이 잘리므로 따로 둔다. */
  /** 하네스가 알려 준 모델 목록과, 화면에 알린 목표. 폰이 나중에 붙어도 볼 수 있게 둔다. */
  private models = new Map<string, ModelOption[]>();
  private permissionModes = new Map<string, PermissionMode[]>();
  private seenGoals = new Map<string, Goal>();
  private chatInfo = new Map<string, { title?: string; auto?: string; updatedAt?: number }>();
  private hubId?: string;
  private send: (m: ServerMsg) => void;
  /** 마지막으로 채팅을 연 하네스. 예약 실행이 같은 하네스로 새 채팅을 연다. */
  private harnessId?: string;
  /** 이미 돌린 예약(워크스페이스·스킬·분). 같은 분에 두 번 돌지 않게 한다. */
  private scheduled = new Set<string>();
  /** 닫는 중인 채팅(tkey). 같은 id로 다시 열 때 늦게 끝난 닫기가 새 채팅을 닫지 않게 기다린다. */
  private closingChats = new Map<string, Promise<void>>();
  /** 승인 필요 알림을 이미 보낸 스킬 지문. 같은 내용으로는 30초마다 반복해 알리지 않는다. */
  private skillNotified = new Set<string>();
  private scheduleTimer: ReturnType<typeof setInterval>;

  constructor(rawSend: (m: ServerMsg) => void, private deps: ConnectionDeps) {
    this.send = (m) => {
      // 비서 채팅(headless)의 소식은 창의 Connection을 다시 거치므로 거기서 덜어 낸다.
      rawSend(deps.headless ? m : forMac(m));
      // chat.tool은 물은 창의 답이다. observe를 거치면 폰에도 간다(폰이 물으면 observe만 부른다).
      if (m.type !== "chat.tool" && m.type !== "runlog" && m.type !== "runlog.result" && m.type !== "board" && m.type !== "usage.stats") this.observe(m);
    };
    if (deps.hub) {
      const reg = deps.hub.register({ snapshot: () => this.phoneSnapshot(), busyChats: () => this.busyChats(), drivesGoal: (id) => !!this.goals?.drives(id), controlGoal: (id, action) => this.controlGoal(id, action), extras: () => this.phoneExtras(), handle: (msg, origin) => this.handle(msg, origin) });
      this.hubId = reg.id;
      this.unregister = reg.unregister;
    }
    this.prs = deps.gh ? new PrCache((cwd) => lookupPr(cwd, deps.gh)) : sharedPrs;
    this.trust = deps.trust ?? new TrustStore();
    this.setups = deps.setups ?? new SetupStore();
    this.todos = deps.todos ?? new TodoStore();
    this.rules = deps.rules ?? new RuleStore();
    this.dbAccess = deps.dbAccess ?? new DbAccess();
    this.stages = new Stages({
      open: (o) => deps.harness.open(o),
      has: deps.history?.has,
      read: deps.history && ((cwd, id) => deps.history!.read(cwd, id, MAKER_INSTRUCTION)),
      send: (m) => this.send(m),
    });
    if (deps.judge) {
      this.goals = new GoalRunner(deps.goals ?? new GoalStore(), deps.judge, {
        instruct: async (goal, text) => {
          const w = this.requireWorkspace(goal.workspaceId);
          if (!goal.relay) return this.sendChat(w, goal.chatId, text, undefined, "goal", undefined, goal.phone);
          // 원래 채팅처럼 파일을 고치는 턴으로 센다(되돌리기와 겹치지 않게).
          if (overlaps(activeRewinds, goal.cwd)) return { reply: "", error: "failed" };
          const turn = { cwd: goal.cwd };
          activeTurns.add(turn);
          const endDb = w.chats.get(goal.chatId)?.db?.begin(!!goal.phone);
          try {
            return await this.stages.send(goal, text);
          } finally {
            endDb?.();
            activeTurns.delete(turn);
          }
        },
        openStage: async (goal) => {
          const opened = await this.stages.open(goal, this.stageOrigin(goal));
          // 여는 사이에 끝났으면 changed가 닫을 때는 세션이 아직 없었다.
          if (goal.status === "done" || goal.status === "stopped" || goal.status === "failed") await this.stages.close(goal.id);
          return opened;
        },
        diffStat: changeSummary,
        workDir: worktreeOf,
        verify: (cwd, command, signal) => runCheck(cwd, command, undefined, undefined, signal),
        // 리셋 시각은 Claude만 안다. 비서 판단은 늘 Claude지만 작업 턴은 채팅의 에이전트를 본다.
        usage: async (goal, from) => {
          if (from === "turn" && !goal.relay && this.workspaces.get(goal.workspaceId)?.chats.get(goal.chatId)?.harness !== "claude") return null;
          return (await this.deps.usage?.()) ?? null;
        },
        resume: (goalId) => this.resumeAfterLimit(goalId),
        // 채팅이 없으면 믿을 수 있는지 알 수 없다.
        untrusted: (goal) => this.workspaces.get(goal.workspaceId)?.chats.get(goal.chatId)?.options.untrusted ?? !this.workspaces.get(goal.workspaceId)?.chats.has(goal.chatId),
        changed: (goal) => {
          this.send({ type: "goal.update", goal });
          // 끝난 목표의 세션은 닫는다. 기록은 세션 id로 읽는다.
          if (goal.relay && (goal.status === "done" || goal.status === "stopped" || goal.status === "failed")) void this.stages.close(goal.id).catch((e) => console.error("단계 채팅을 닫지 못했습니다:", e));
          void this.squads?.goalChanged(goal).catch((e) => console.error("분업 갱신 실패:", e));
        },
      }, deps.clock?.now, deps.limits, deps.clock, this.rules);
      if (deps.planner && deps.synth) this.squads = new SquadRunner(deps.squads ?? new SquadStore(), deps.planner, deps.synth, this.squadHost(), deps.clock?.now, deps.clock);
    }
    // 30초마다 보고 분 단위로 중복을 거른다(타이머가 밀려도 분을 건너뛰지 않게).
    this.scheduleTimer = setInterval(() => void this.scheduleTick(new Date()), 30_000);
    this.scheduleTimer.unref?.();
    if (deps.headless) clearInterval(this.scheduleTimer);
    if (deps.host) {
      this.screen = {
        idFor: (dir) => (this.workspaces.has(dir) ? dir : [...this.realDirs].find(([id, real]) => real === dir && this.workspaces.has(id))?.[0]),
        dirOf: (id) => this.realDirs.get(id) ?? id,
        send: (m) => this.send(m),
      };
      this.detach = deps.host.attach(this.screen);
    }
    this.terminals = new Terminals(
      {
        onData: (termId, data) => this.send({ type: "term.data", termId, data }),
        onExit: (termId, code) => this.send({ type: "term.exit", termId, ...(code === undefined ? {} : { code }) }),
      },
      deps.shell,
      deps.spawnPty,
    );
  }

  private unregister?: () => void;
  private unchief?: () => void;
  private unphone?: () => void;
  private screen?: Screen;
  private detach?: () => void;
  /** 목표 모드 루프. judge가 있을 때만 있다. */
  private goals?: GoalRunner;
  /** 분업. goals와 planner·synth가 있을 때만 있다. */
  private squads?: SquadRunner;
  private stages: Stages;
  private tkey = (workspaceId: string, chatId: string) => `${workspaceId}\0${chatId}`;

  /** 보낸 메시지를 채팅 기록에 쌓고 hub(폰)에도 알린다. */
  private observe(m: ServerMsg): void {
    if (m.type === "chat.event" || m.type === "chat.user" || m.type === "chat.transcript") {
      const k = this.tkey(m.workspaceId, m.chatId);
      const items = m.type === "chat.transcript" ? [...m.items] : [...(this.transcripts.get(k) ?? []), m.type === "chat.user" ? ({ type: "user", text: m.text, ...(m.images?.length ? { imageCount: m.images.length } : {}) } as const) : m.event];
      this.transcripts.set(k, items.slice(-MAX_TRANSCRIPT_ITEMS));
      const info = this.chatInfo.get(k) ?? {};
      const first = m.type === "chat.transcript" || !info.auto ? items.find((i) => i.type === "user") : undefined;
      this.chatInfo.set(k, { ...info, ...(first?.type === "user" ? { auto: autoTitle(first.text) } : {}), ...(m.type === "chat.transcript" ? {} : { updatedAt: Date.now() }) });
    }
    if (m.type === "goal.update") this.seenGoals.set(m.goal.id, m.goal);
    if (m.type === "goal.list") for (const g of m.goals) this.seenGoals.set(g.id, g);
    if (this.hubId) this.deps.hub!.emit(this.hubId, m);
  }

  /** 폰의 새 채팅 화면과 목표 띠에 쓸 것. 목표는 채팅마다 마지막 것만 보낸다. */
  private phoneExtras(): { agents: PhoneAgent[]; goals: Goal[] } {
    const list = this.deps.harness.list();
    const agents = PHONE_AGENTS.flatMap((id) => {
      const h = list.find((x) => x.id === id);
      const permissionModes = this.permissionModes.get(id);
      return h ? [{ id, label: h.label, installed: h.installed, models: this.models.get(id) ?? [], ...(permissionModes?.length ? { permissionModes } : {}) }] : [];
    });
    const last = new Map<string, Goal>();
    for (const g of this.seenGoals.values()) {
      if (!this.workspaces.has(g.workspaceId)) continue;
      const k = this.tkey(g.workspaceId, g.chatId);
      if ((last.get(k)?.createdAt ?? -1) <= g.createdAt) last.set(k, g);
    }
    return { agents, goals: [...last.values()] };
  }

  /** 폰이 고른 모델·추론 강도가 그 에이전트가 알려 준 목록에 있는지 본다. */
  private checkModel(harness: string, s: { model?: string; effort?: string }): void {
    const models = this.models.get(harness) ?? [];
    const model = models.find((m) => m.id === s.model);
    if (s.model !== undefined && !model) throw new PhoneRefusal("고를 수 없는 모델입니다");
    if (s.effort !== undefined && !(model ? model.efforts : models.flatMap((m) => m.efforts)).includes(s.effort)) throw new PhoneRefusal("고를 수 없는 추론 강도입니다");
  }

  /** 폰에 보여 줄 이 연결의 워크스페이스·채팅 상태. */
  private busyChats(): BusyChat[] {
    return [...this.workspaces].flatMap(([workspaceId, w]) =>
      [...w.chats].flatMap(([chatId, chat]) => {
        if (!chat.busy) return [];
        const project = w.ws.dir === this.chatDir() ? "일반 채팅" : path.basename(w.ws.dir);
        return [{ workspaceId, chatId, project, title: this.phoneInfo(workspaceId, chatId).title ?? "채팅", cwd: chat.cwd, costUsd: chat.costUsd ?? 0, since: chat.busySince ?? Date.now() }];
      }),
    );
  }

  private phoneSnapshot(): PhoneWorkspace[] {
    return [...this.workspaces].map(([id, w]) => ({
      workspaceId: id,
      name: path.basename(w.ws.dir),
      ...(w.ws.dir === this.chatDir() ? { plain: true as const } : {}),
      chats: [...w.chats].map(([chatId, chat]) => ({
        chatId,
        ...this.phoneInfo(id, chatId),
        harness: chat.harness,
        ...(chat.settings.model ? { model: chat.settings.model } : {}),
        ...(chat.settings.effort ? { effort: chat.settings.effort } : {}),
        ...(chat.settings.permissionMode ? { permissionMode: chat.settings.permissionMode } : {}),
        ...(chat.cwd !== w.ws.dir ? { worktree: true as const } : {}),
        busy: chat.busy,
        items: this.transcripts.get(this.tkey(id, chatId)) ?? [],
        pending: [...this.permissions]
          .filter(([, p]) => p.workspaceId === id && p.chatId === chatId)
          .map(([id, p]) => ({ id, ...p.req })),
      })),
    }));
  }

  /** 변경을 볼 폴더. 채팅을 주면 그 채팅이 도는 폴더(worktree)다. 폰은 폴더를 고르지 못하고, 열려 있는 채팅의 id만 준다. */
  private changesAt(w: OpenWorkspace, chatId?: string): { dir: string; chat: { chatId?: string } } {
    if (chatId === undefined) return { dir: w.ws.dir, chat: {} };
    const chat = w.chats.get(chatId);
    if (!chat) throw new Error("채팅이 열려 있지 않습니다");
    return { dir: chat.cwd, chat: { chatId } };
  }

  private phoneInfo(workspaceId: string, chatId: string): { title?: string; updatedAt?: number } {
    const { title, auto, updatedAt } = this.chatInfo.get(this.tkey(workspaceId, chatId)) ?? {};
    const name = title ?? auto;
    return { ...(name ? { title: name } : {}), ...(updatedAt ? { updatedAt } : {}) };
  }

  /** 권한 요청 하나를 끝내고, 카드를 띄운 화면 모두에 알린다. */
  private settle(id: string, reply: PermissionReply): void {
    const p = this.permissions.get(id);
    if (!p) return;
    this.permissions.delete(id);
    p.resolve(reply);
    this.send({ type: "permission.done", workspaceId: p.workspaceId, chatId: p.chatId, id });
  }

  /** 열려 있는 채팅 중 첫 승인 대기열(팩 채팅이 하나일 때의 편의 접근자). */
  get queue(): ApprovalQueue | undefined {
    return this.queues()[0];
  }

  private queues(): ApprovalQueue[] {
    const out: ApprovalQueue[] = [];
    for (const w of this.workspaces.values()) for (const c of w.chats.values()) for (const p of c.pools) out.push(p.queue);
    return out;
  }

  /** 승인 id가 속한 채팅과 대기열을 찾는다. 대기열마다 id를 따로 발급하므로 목록으로 찾는다. */
  private chatOfApproval(id: string): { chat: Chat; queue: ApprovalQueue } {
    for (const w of this.workspaces.values()) {
      for (const chat of w.chats.values()) for (const p of chat.pools) if (p.queue.list().some((a) => a.id === id)) return { chat, queue: p.queue };
    }
    throw new Error("승인 대기열이 없습니다. 채팅을 먼저 여세요");
  }

  /** 비밀값은 팩 id로 이름을 한정한다: 다른 팩이 같은 이름의 비밀을 읽거나 주입받지 못한다. */
  private packSecrets(pack: LoadedPack): SecretStore {
    const key = (n: string) => `${pack.manifest.id}:${n}`;
    return { get: (n) => this.deps.secrets.get(key(n)), set: (n, v) => this.deps.secrets.set(key(n), v) };
  }

  private async missingSecrets(pack: LoadedPack): Promise<string[]> {
    const store = this.packSecrets(pack);
    const missing: string[] = [];
    for (const n of pack.manifest.secrets ?? []) if ((await store.get(n)) === undefined) missing.push(n);
    return missing;
  }

  /** 승인 기록의 키. 옛 기록(워크스페이스 키)은 읽기만 한다: 지문에 팩 id가 들어 있어 다른 팩에는 맞지 않는다. */
  private trustKey = (workspaceId: string, packId: string) => `${workspaceId}::${packId}`;
  /** 예약 스킬 승인 키. 팩 키와 겹치지 않게 접두사를 두고, 열 때마다 달라지는 workspaceId 대신 폴더 경로를 쓴다. */
  private skillKey = (wsDir: string, name: string) => `skill::${wsDir}::${name}`;
  private async trusted(workspaceId: string, packId: string): Promise<string | undefined> {
    return (await this.trust.get(this.trustKey(workspaceId, packId))) ?? (await this.trust.get(workspaceId));
  }

  start(): void {
    this.send({ type: "packs", list: this.deps.packs.map(({ manifest: m }) => ({ id: m.id, name: m.name, description: m.description })) });
    this.send({ type: "harnesses", list: this.deps.harness.list() });
  }

  async handle(msg: ClientMsg, origin?: "phone"): Promise<void> {
    try {
      if (this.screen && (await this.deps.host!.relay(msg, this.screen, origin))) return;
      await this.dispatch(msg, origin);
    } catch (e) {
      if (origin === "phone" && (e instanceof PhoneRefusal || TELL_PHONE.has(msg.type))) throw e;
      this.send({ type: "error", message: e instanceof Error ? e.message : String(e) });
    }
  }

  private findPack(id: string): LoadedPack {
    const pack = this.deps.packs.find((p) => p.manifest.id === id);
    if (!pack) throw new Error(`없는 팩: ${id}`);
    return pack;
  }

  /** 반영된 팩. packId를 생략하면 팩이 하나일 때만 그것을 쓴다. */
  private requireWorkspacePack(id?: string, packId?: string): { id: string; packId: string; pack: LoadedPack; slot: PackSlot } {
    const w = this.requireWorkspace(id);
    const live = [...w.packs].filter(([, slot]) => slot.pack);
    if (live.length === 0) throw new Error("이 워크스페이스에 붙은 팩이 없습니다");
    const found = packId === undefined ? (live.length === 1 ? live[0] : undefined) : live.find(([k]) => k === packId);
    if (!found) throw new Error(packId === undefined ? "팩이 여러 개 붙어 있어 packId가 필요합니다" : `이 워크스페이스에 붙지 않은 팩: ${packId}`);
    return { id: w.id, packId: found[0], pack: found[1].pack!, slot: found[1] };
  }

  /** 붙어 있고 승인된 내용의 팩들. 승인을 기다리는 변경은 들어 있지 않다. */
  private approvedPacks(workspaceId: string): LoadedPack[] {
    return [...this.requireWorkspace(workspaceId).packs].sort(([a], [b]) => a.localeCompare(b)).flatMap(([, s]) => (s.pack ? [s.pack] : []));
  }

  /** 열려 있는 워크스페이스. 사본이 아니라 원본을 돌려준다(팩 상태를 바꾸려면 원본이 필요하다). */
  private requireWorkspace(id?: string): { id: string } & OpenWorkspace {
    const key = id ?? this.active;
    const w = key === undefined ? undefined : this.workspaces.get(key);
    if (!key || !w) throw new Error("워크스페이스를 먼저 여세요");
    return { id: key, ...w };
  }

  /** 팩을 막 붙였을 때(pack.attach·pack.create). 사용자가 고른 것이므로 그 지문을 승인본으로 둔다. */
  private async afterAttach(id: string, packId: string, manifest: PackManifest): Promise<void> {
    await this.trust.set(this.trustKey(id, packId), trustFingerprint(manifest));
    const open = this.workspaces.get(id)!;
    // MCP가 있으면 게이트웨이가 바뀌므로 이 워크스페이스의 세션만 다시 열게 한다.
    if (manifest.mcp) for (const chatId of [...open.chats.keys()]) await this.closeChat(id, chatId);
    await this.reloadPack(id, open, packId);
    return this.watch(id, open, packId);
  }

  /** 이미 있어 덮어쓰지 않은 파일을 알린다. */
  private sendSkipped(workspaceId: string, packId: string, files: string[]): void {
    if (files.length) this.send({ type: "pack.skipped", workspaceId, packId, files });
  }

  private async defaultDir(): Promise<string> {
    const dir = this.deps.defaultWorkspaceDir ?? path.join(homedir(), BRAND.settingsDir.slice(1));
    await mkdir(dir, { recursive: true });
    return dir;
  }

  private sshConfig(): Promise<string> {
    return (this.deps.sshConfig ?? readSshConfig)();
  }

  private chatDir(): string {
    return path.resolve(this.deps.chatDir ?? path.join(homedir(), BRAND.settingsDir, "chats"));
  }

  private async addWorkspace(ws: Workspace): Promise<void> {
    this.realDirs.set(ws.dir, await realpath(ws.dir).catch(() => ws.dir));
    const known = this.workspaces.get(ws.dir);
    const w: OpenWorkspace = known ?? { ws, chats: new Map(), packs: new Map() };
    if (!known) this.workspaces.set(ws.dir, w);
    this.active = ws.dir;
    // 기억하지 못해도 폴더는 연다.
    if (ws.dir !== this.chatDir()) await this.deps.projects?.touch(ws.dir).catch((e) => console.error("프로젝트를 기억하지 못했습니다:", e));
    // 화면은 workspace.ready를 받자마자 지난 채팅을 이어 연다. 팩을 읽기 전에 열리면 곧 닫히므로 openChat이 기다리게 한다.
    let loaded = () => {};
    if (!known) w.loading = new Promise((r) => (loaded = r));
    this.send({ type: "workspace.ready", dir: ws.dir, workspaceId: ws.dir, ...(ws.dir === this.chatDir() ? { chat: true as const } : {}) });
    if (known) {
      await this.sendPack(ws.dir, w);
      await this.sendPending(ws.dir, ws);
      return this.send({ type: "workspace.loaded", workspaceId: ws.dir });
    }
    // 호스트의 연결은 팩을 붙이지 않는다.
    if (this.deps.headless) {
      w.loading = undefined;
      return loaded();
    }
    try {
      const ids = await listPackIds(ws);
      // 화면이 "아직 모름"과 "팩 없음"을 구분하게 처음 확인한 결과를 알린다.
      if (ids.length === 0) this.send({ type: "pack", workspaceId: ws.dir, manifest: null });
      for (const packId of ids) {
        await this.reloadPack(ws.dir, w, packId);
        await this.watch(ws.dir, w, packId);
      }
      if ((await this.pendingIds(ws)).length) await this.sendPending(ws.dir, ws);
      // 이 뒤로 목록에 없는 팩의 탭은 화면이 지워도 된다.
      this.send({ type: "workspace.loaded", workspaceId: ws.dir });
    } finally {
      w.loading = undefined;
      loaded();
    }
  }

  private slot(w: OpenWorkspace, packId: string): PackSlot {
    let slot = w.packs.get(packId);
    if (!slot) w.packs.set(packId, (slot = {}));
    return slot;
  }

  /** 팩 폴더 감시를 시작한다. 파일이 바뀌면 reloadPack. */
  private async watch(id: string, w: OpenWorkspace, packId: string): Promise<void> {
    const slot = this.slot(w, packId);
    const dir = packDir(w.ws, packId);
    if (slot.unwatch || !(await stat(dir).catch(() => null))) return;
    slot.unwatch = watchPack(dir, () => void this.reloadPack(id, w, packId).catch((e) => this.send({ type: "error", message: String(e) })));
  }

  /**
   * 팩 하나를 다시 읽어 반영한다. 깨졌으면 이전 정상본을 유지하고 error를 보낸다.
   * 승인이 필요한 부분(id·mcp·guard·secrets)이 승인본과 다르면 반영하지 않고 pack.confirm으로 묻는다.
   * 지문을 워크스페이스 밖(TrustStore)에 두므로 에이전트가 pack.json만 고쳐서는 MCP·가드를 바꾸지 못한다.
   */
  private async reloadPack(id: string, w: OpenWorkspace, packId: string): Promise<void> {
    const slot = this.slot(w, packId);
    let next: LoadedPack | null;
    try {
      next = await readWorkspacePack(w.ws, packId);
    } catch (e) {
      this.send({ type: "pack", workspaceId: id, packId, manifest: slot.pack?.manifest ?? null, error: e instanceof Error ? e.message : String(e) });
      return;
    }
    if (!next) return;
    // id는 비밀값을 찾는 이름이라, 열린 팩의 id를 바꿔 다른 팩의 비밀값을 받아 가지 못하게 아예 막는다.
    if (next.manifest.id !== packId) {
      this.send({ type: "pack", workspaceId: id, packId, manifest: slot.pack?.manifest ?? null, error: `팩 id는 바꿀 수 없습니다: ${packId} → ${next.manifest.id}` });
      return;
    }
    const fingerprint = trustFingerprint(next.manifest);
    const approved = await this.trusted(id, packId);
    if (fingerprint !== approved) {
      slot.pending = next;
      const fresh = !slot.pack && approved === undefined ? { fresh: next.manifest.name } : {};
      this.send({ type: "pack.confirm", workspaceId: id, packId, fingerprint, diff: packDiff(slot.pack?.manifest, next.manifest), ...fresh });
      return;
    }
    const reset = !!slot.pack && mcpFingerprint(slot.pack.manifest) !== mcpFingerprint(next.manifest);
    return this.applyPack(id, w, packId, slot, next, reset);
  }

  /** 팩을 반영한다. reset이면 MCP·게이트웨이가 바뀌므로 그 워크스페이스의 채팅을 닫는다. */
  private async applyPack(id: string, w: OpenWorkspace, packId: string, slot: PackSlot, pack: LoadedPack, reset: boolean): Promise<void> {
    slot.pending = undefined;
    const prev = slot.pack;
    // 기다리는 사이에 온 tool.read가 이전 팩으로 조회기를 만들지 않게 팩을 먼저 바꾸고 이전 조회기를 닫는다.
    slot.pack = pack;
    if (!prev || mcpFingerprint(prev.manifest) !== mcpFingerprint(pack.manifest)) await this.dropReader(slot);
    this.restartRecords(id, w, slot);
    // MCP가 있는 팩이 새로 반영되거나 바뀌면 채팅의 도구 구성이 달라지므로 닫는다. MCP가 없으면 그대로 둔다.
    const mcp = !!(prev?.manifest.mcp || pack.manifest.mcp);
    const closes = mcp && (reset || !prev);
    if (closes) for (const chatId of [...w.chats.keys()]) await this.closeChat(id, chatId);
    this.send({ type: "pack", workspaceId: id, packId, manifest: pack.manifest, ...(reset && mcp ? { reset: true as const } : {}), ...(closes ? {} : { keepChats: true as const }), ...(w.loading ? { opened: true as const } : {}) });
    await this.addSkills(id, w, packId);
    return this.sendSecrets(id, pack);
  }

  private async dropReader(slot: PackSlot): Promise<void> {
    slot.stopRecords?.();
    slot.stopRecords = undefined;
    const r = slot.reader;
    slot.reader = undefined;
    await r?.close();
  }

  /** 팩의 records를 (다시) 시작한다. 조회기는 위젯과 같이 쓰고, 위젯 이름 대신 "records:<이름>"으로 간격을 따로 센다. */
  private restartRecords(id: string, w: OpenWorkspace, slot: PackSlot): void {
    slot.stopRecords?.();
    slot.stopRecords = undefined;
    const { records, mcp } = slot.pack!.manifest;
    if (!records?.length || !mcp) return;
    slot.stopRecords = startRecords(w.ws.dir, records, (tool, args, name) => {
      slot.reader ??= createPackReader(mcp, this.packSecrets(slot.pack!), { connect: this.deps.connectUpstream });
      return slot.reader.read(`records:${name}`, tool, args);
    }, { ...this.deps.recordClock, onError: (message) => this.send({ type: "error", message: `[${slot.pack!.manifest.id}] ${message}` }) });
  }

  /** 붙은 팩마다 매니페스트와 저장된 비밀 이름을 보낸다. */
  private async sendPack(workspaceId: string, w: OpenWorkspace): Promise<void> {
    for (const [packId, slot] of w.packs) {
      if (!slot.pack) continue;
      this.send({ type: "pack", workspaceId, packId, manifest: slot.pack.manifest });
      await this.sendSecrets(workspaceId, slot.pack);
    }
  }

  private async dispatch(msg: ClientMsg, origin?: "phone"): Promise<void> {
    switch (msg.type) {
      case "ping":
        return;
      case "chief.draft.start":
      case "chief.draft.cancel":
      case "chief.reply.send":
      case "chief.control.send":
      case "chief.goal.chat":
      case "chief.compare":
      case "chief.merge":
      case "chief.open":
      case "chief.seen":
      case "chief.send":
      case "chief.stop":
      case "chief.model": {
        // 폰·봇은 비서를 쓰지 않는다(hub의 허용 목록에도 없다).
        if (origin === "phone") throw new Error("폰에서 쓸 수 없는 명령입니다");
        const chief = this.deps.chief;
        if (!chief) throw new Error("비서를 쓸 수 없습니다");
        this.unchief ??= chief.subscribe((state) => this.send({ type: "chief.state", ...state }));
        // 답은 오래 걸리고 구독으로 온다. 기다리면 같은 연결의 다음 메시지(중단)가 밀린다.
        if (msg.type === "chief.send") void chief.send(msg.text).catch((e) => this.send({ type: "error", message: e instanceof Error ? e.message : String(e) }));
        else if (msg.type === "chief.stop") await chief.stop();
        else if (msg.type === "chief.seen") await chief.seen(msg.report);
        else if (msg.type === "chief.model") await chief.setModel(msg.model);
        else if (msg.type === "chief.draft.cancel") await chief.cancel(msg.draftId);
        else if (msg.type === "chief.reply.send") await chief.sendReply(msg.replyId);
        else if (msg.type === "chief.control.send") await chief.sendControl(msg.controlId);
        else if (msg.type === "chief.goal.chat") await this.showGoalChat(msg.goalId);
        // 누른 창에만 답한다. 합친 기록은 모든 창에 chief.state로 간다.
        else if (msg.type === "chief.compare") this.send({ type: "chief.compare", goalId: msg.goalId, ...(await chief.compare(msg.goalId)) });
        else if (msg.type === "chief.merge") this.send({ type: "chief.compare", goalId: msg.goalId, ...(await chief.merge(msg.goalId, msg.seen)) });
        else if (msg.type === "chief.draft.start") {
          // 되묻는 것은 누른 창에만 보낸다.
          const ask = await chief.start(msg.draftId, msg.content, msg.token);
          if (ask) this.send(ask);
        }
        else this.send({ type: "chief.state", ...(await chief.state()) });
        return;
      }
      case "chat.title": {
        if (origin === "phone") throw new Error("폰에서 쓸 수 없는 명령입니다");
        if (typeof msg.title !== "string" || typeof msg.workspaceId !== "string" || typeof msg.chatId !== "string") throw new Error("채팅 이름이 올바르지 않습니다");
        // 아직 열리지 않은 채팅이면 화면이 chat.ready 뒤에 다시 알린다.
        if (!this.workspaces.get(msg.workspaceId)?.chats.has(msg.chatId)) return;
        const k = this.tkey(msg.workspaceId, msg.chatId);
        const { title: _old, ...info } = this.chatInfo.get(k) ?? {};
        const title = msg.title.trim().slice(0, MAX_TITLE);
        this.chatInfo.set(k, { ...info, ...(title ? { title } : {}) });
        const shown = title || info.auto;
        this.observe({ type: "chat.title", workspaceId: msg.workspaceId, chatId: msg.chatId, ...(shown ? { title: shown } : {}) });
        return;
      }
      case "phone.list":
      case "phone.revoke": {
        // 폰이 다른 폰을 보거나 끊지 못한다(hub의 허용 목록에도 없다).
        if (origin === "phone") throw new Error("폰에서 쓸 수 없는 명령입니다");
        const phone = this.deps.phone;
        if (!phone?.devices || !phone.revoke || !phone.subscribe) throw new Error("폰 연결을 쓸 수 없습니다");
        if (msg.type === "phone.revoke") {
          if (typeof msg.id !== "string" || !msg.id) throw new Error("해제할 폰이 올바르지 않습니다");
          await phone.revoke(msg.id);
          return;
        }
        const { devices } = phone;
        this.unphone ??= phone.subscribe((paired) => this.send({ type: "phone.devices", list: devices(), ...(paired ? { paired } : {}) }));
        this.send({ type: "phone.devices", list: devices() });
        return;
      }
      case "phone.changes":
      case "phone.control": {
        // 폰이 스스로 허용을 켜지 못한다.
        if (origin === "phone") throw new Error("폰에서 쓸 수 없는 명령입니다");
        if (typeof msg.id !== "string" || !msg.id || typeof msg.allow !== "boolean") throw new Error("변경 보기 설정이 올바르지 않습니다");
        const allow = msg.type === "phone.changes" ? this.deps.phone?.allowChanges : this.deps.phone?.allowControl;
        if (!allow) throw new Error("폰 연결을 쓸 수 없습니다");
        await allow(msg.id, msg.allow);
        return;
      }
      case "changes.list": {
        const w = this.requireWorkspace(msg.workspaceId);
        const at = this.changesAt(w, msg.chatId);
        // 답은 hub로만 간다. 허용한 폰만 받고, 맥 화면에는 보내지 않는다.
        this.observe({ type: "changes", workspaceId: w.id, ...at.chat, ...(await phoneChanges(at.dir)) });
        return;
      }
      case "changes.diff": {
        const w = this.requireWorkspace(msg.workspaceId);
        const at = this.changesAt(w, msg.chatId);
        this.observe({ type: "changes.diff", workspaceId: w.id, ...at.chat, path: msg.path, ...(await phoneDiff(at.dir, msg.path)) });
        return;
      }
      case "phone.pair": {
        if (origin === "phone") throw new Error("폰에서 쓸 수 없는 명령입니다");
        if (!this.deps.phone) throw new Error("폰 연결을 쓸 수 없습니다");
        const { link, expiresAt, pairId } = await this.deps.phone.pair({ terminal: msg.terminal === true });
        this.send({ type: "phone.pair", link, expiresAt, ...(pairId ? { pairId } : {}) });
        return;
      }
      case "pack.attach": {
        const w = this.requireWorkspace(msg.workspaceId);
        const pack = this.findPack(msg.packId);
        const had = new Set((await listSkills(w.ws)).map((s) => s.name));
        const { skipped } = await attachPack(w.ws, pack);
        await this.afterAttach(w.id, pack.manifest.id, pack.manifest);
        const added = (await listSkills(w.ws)).map((s) => s.name).filter((n) => !had.has(n));
        this.tellSkills(w.id, this.workspaces.get(w.id)!, pack.manifest.id, added);
        return this.sendSkipped(w.id, pack.manifest.id, skipped);
      }
      case "pack.detach": {
        const w = this.requireWorkspace(msg.workspaceId);
        const slot = w.packs.get(msg.packId);
        if (!slot) throw new Error(`이 워크스페이스에 붙지 않은 팩: ${msg.packId}`);
        // 도구 구성이 바뀌므로 채팅을 닫고, 감시·조회기·records를 멈춘 뒤 폴더와 팩이 넣은 스킬을 지운다.
        const mcp = !!(slot.pack?.manifest.mcp || slot.pending?.manifest.mcp);
        if (mcp) for (const chatId of [...w.chats.keys()]) await this.closeChat(w.id, chatId);
        slot.unwatch?.();
        slot.stopRecords?.();
        await this.dropReader(slot);
        w.packs.delete(msg.packId);
        await detachPack(w.ws, msg.packId);
        this.send({ type: "pack.detached", workspaceId: w.id, packId: msg.packId, ...(mcp ? {} : { keepChats: true as const }) });
        return;
      }
      case "pack.create": {
        const w = this.requireWorkspace(msg.workspaceId);
        const name = msg.name.trim();
        if (!name) throw new Error("팩 이름을 입력하세요");
        const manifest = await createBlankPack(w.ws, await this.newPackId(w.ws), name);
        return this.afterAttach(w.id, manifest.id, manifest);
      }
      case "tool.choose.open":
      case "tool.place": {
        const w = this.requireWorkspace(msg.workspaceId);
        return this.oneByOne(async () => {
          const draft = await this.pendingDraft(w.ws, msg.draftId);
          const mine = await this.ownPackIds(w.ws);
          if (msg.type === "tool.choose.open") {
            // 그사이 고를 것이 없어졌으면 만들 때처럼 바로 넣는다.
            if (mine.length < 2) return this.placePending(w.id, w.ws, msg.draftId, draft, mine[0]);
            return this.sendChoose(w.id, w.ws, msg.draftId, draft.tool.title, mine);
          }
          if (typeof msg.packId !== "string" || !mine.includes(msg.packId)) throw new Error("직접 만든 팩만 고를 수 있습니다");
          return this.placePending(w.id, w.ws, msg.draftId, draft, msg.packId);
        });
      }
      case "pack.share": {
        const { pack } = this.requireWorkspacePack(msg.workspaceId, msg.packId);
        const root = this.deps.userPacksDir;
        if (!root) throw new Error("팩을 저장할 폴더가 설정돼 있지 않습니다");
        // 같은 id면 비밀값 네임스페이스를 공유하게 되므로 이미 로드된 id(내장 팩 포함)는 받지 않는다.
        if (this.deps.packs.some((p) => p.manifest.id === pack.manifest.id)) throw new Error(`이미 저장된 팩입니다: ${pack.manifest.name}`);
        const dir = path.join(root, pack.manifest.id);
        await exportPack(pack, dir);
        this.deps.packs.push(await loadPack(dir));
        this.send({ type: "pack.written", id: pack.manifest.id });
        this.start();
        return;
      }
      case "bundle.list":
      case "bundle.preview":
      case "bundle.save": {
        const { ws } = this.requireWorkspace(msg.workspaceId);
        try {
          if (msg.type === "bundle.list") {
            this.send({ type: "bundle.items", workspaceId: msg.workspaceId, items: await listItems(ws, this.approvedPacks(msg.workspaceId)) });
            return;
          }
          const name = typeof msg.name === "string" ? msg.name.trim() : "";
          if (!name || name.length > 80) throw new Error("이름은 1~80자로 입력하세요");
          if (!isStrings(msg.items)) throw new Error("고른 목록이 올바르지 않습니다");
          const picks = [...new Set(msg.items)];
          const sources = this.approvedPacks(msg.workspaceId);
          if (msg.type === "bundle.preview") {
            const { preview } = await buildBundle(ws, sources, picks, "my-preview", name);
            this.send({ type: "bundle.preview", workspaceId: msg.workspaceId, preview });
            return;
          }
          const root = this.deps.userPacksDir;
          if (!root) throw new Error("팩을 저장할 폴더가 설정돼 있지 않습니다");
          const { commitTools, commands } = msg.confirmed ?? {};
          await this.oneByOne(async () => {
            const bundle = await buildBundle(ws, sources, picks, await this.newPackId(ws), name);
            const { preview } = bundle;
            if (msg.fingerprint !== preview.fingerprint) throw new Error("미리 본 뒤에 내용이 바뀌었습니다. 다시 확인하세요");
            const same = (a: unknown, b: string[]) => isStrings(a) && a.length === b.length && b.every((x) => a.includes(x));
            if (!same(commitTools, preview.commitTools) || !same(commands, preview.commands)) throw new Error("commit 도구와 실행될 명령을 하나씩 확인해야 저장됩니다");
            this.deps.packs.push(await loadPack(await writeBundle(root, bundle)));
          });
          this.send({ type: "bundle.saved", workspaceId: msg.workspaceId, name });
          this.start();
        } catch (e) {
          this.send({ type: "bundle.preview", workspaceId: msg.workspaceId, error: e instanceof Error ? e.message : String(e) });
        }
        return;
      }
      case "pack.trust": {
        const w = this.workspaces.get(msg.workspaceId);
        const pending = [...(w?.packs ?? [])].filter(([, s]) => s.pending);
        const found = msg.packId === undefined ? (pending.length === 1 ? pending[0] : undefined) : pending.find(([k]) => k === msg.packId);
        if (!w || !found) throw new Error("승인을 기다리는 팩 변경이 없습니다");
        const [packId, slot] = found;
        const next = slot.pending!;
        const fingerprint = trustFingerprint(next.manifest);
        if (fingerprint !== msg.fingerprint) throw new Error("확인 창을 띄운 뒤 팩이 다시 바뀌었습니다. 새 확인 창을 보고 승인하세요");
        await this.trust.set(this.trustKey(msg.workspaceId, packId), fingerprint);
        return this.applyPack(msg.workspaceId, w, packId, slot, next, true);
      }
      case "workspace.open": {
        if (msg.chat) await mkdir(this.chatDir(), { recursive: true });
        const ws = await openWorkspace(msg.chat ? this.chatDir() : msg.dir ?? (await this.defaultDir()));
        await this.addWorkspace(ws);
        if (this.screen) this.deps.host!.show(ws.dir, this.screen);
        return;
      }
      case "workspace.create": {
        const pack = this.findPack(msg.packId);
        const ws = await createWorkspace(msg.dir, pack);
        const { skipped } = await attachPack(ws, pack);
        await this.trust.set(this.trustKey(ws.dir, pack.manifest.id), trustFingerprint(pack.manifest));
        await this.addWorkspace(ws);
        return this.sendSkipped(ws.dir, pack.manifest.id, skipped);
      }
      case "workspace.close": {
        const w = this.workspaces.get(msg.workspaceId);
        if (!w) return;
        this.cancelOpening(`${msg.workspaceId}\0`);
        for (const chatId of [...w.chats.keys()]) await this.closeChat(msg.workspaceId, chatId);
        this.terminals.closeWorkspace(msg.workspaceId);
        await this.closePacks(w);
        this.workspaces.delete(msg.workspaceId);
        if (this.active === msg.workspaceId) this.active = [...this.workspaces.keys()].at(-1);
        this.send({ type: "workspace.closed", workspaceId: msg.workspaceId });
        return;
      }
      case "secret.set": {
        const { id, pack } = this.requireWorkspacePack(msg.workspaceId, msg.packId);
        if (!pack.manifest.secrets?.includes(msg.name)) throw new Error(`이 팩이 선언하지 않은 비밀: ${msg.name}`);
        await this.packSecrets(pack).set(msg.name, msg.value);
        return this.sendSecrets(id, pack);
      }
      case "data.get": {
        const { ws } = this.requireWorkspace(msg.workspaceId);
        try {
          this.send({ type: "data.result", source: msg.source, data: await readSource(ws, msg.source) });
        } catch (e) {
          this.send({ type: "data.result", source: msg.source, data: null, error: e instanceof Error ? e.message : String(e) });
        }
        return;
      }
      case "files.list": {
        const { ws } = this.requireWorkspace(msg.workspaceId);
        try {
          this.send({ type: "files.result", dir: msg.dir, names: await listDir(ws, msg.dir) });
        } catch (e) {
          this.send({ type: "files.result", dir: msg.dir, names: [], error: e instanceof Error ? e.message : String(e) });
        }
        return;
      }
      case "fs.list": {
        const r = await listBrowseDir(msg.path);
        this.send({ type: "fs.result", path: r.path, parent: r.parent, entries: r.entries, error: r.error });
        return;
      }
      case "entry.get": {
        const { id: workspaceId, packId, pack } = this.requireWorkspacePack(msg.workspaceId, msg.packId);
        const abs = path.resolve(pack.dir, msg.entry);
        const rel = path.relative(pack.dir, abs);
        if (path.isAbsolute(msg.entry) || rel.startsWith("..") || path.isAbsolute(rel)) {
          this.send({ type: "entry.result", workspaceId, packId, entry: msg.entry, error: `팩 폴더 밖 경로: ${msg.entry}` });
          return;
        }
        try {
          this.send({ type: "entry.result", workspaceId, packId, entry: msg.entry, html: await readFile(abs, "utf8") });
        } catch (e) {
          this.send({ type: "entry.result", workspaceId, packId, entry: msg.entry, error: e instanceof Error ? e.message : String(e) });
        }
        return;
      }
      case "tool.read": {
        try {
          const { pack, slot } = this.requireWorkspacePack(msg.workspaceId, msg.packId);
          const mcp = pack.manifest.mcp;
          if (!mcp) throw new Error("이 팩에 MCP가 없습니다");
          // 브리지(클라이언트)의 검사와 별개로, 신뢰한 매니페스트에서 위젯이 tool.read와 이 도구를 선언했는지 본다.
          const widget = pack.manifest.tabs.flatMap((t) => t.widgets).find((x) => x.type === "custom" && x.entry === msg.widget);
          if (widget?.type !== "custom" || !widget.permissions.includes("tool.read") || !widget.tools?.includes(msg.name)) {
            throw new Error(`위젯 ${msg.widget}이 선언하지 않은 도구입니다: ${msg.name}`);
          }
          slot.reader ??= createPackReader(mcp, this.packSecrets(pack), { connect: this.deps.connectUpstream });
          this.send({ type: "tool.result", requestId: msg.requestId, result: await slot.reader.read(msg.widget, msg.name, msg.args ?? {}) });
        } catch (e) {
          this.send({ type: "tool.result", requestId: msg.requestId, error: e instanceof Error ? e.message : String(e) });
        }
        return;
      }
      case "approval.list": {
        if (this.queues().length === 0) throw new Error("승인 대기열이 없습니다. 채팅을 먼저 여세요");
        return this.send({ type: "approval.list", items: this.queues().flatMap((q) => q.list()) });
      }
      case "approval.open": {
        const { chat, queue } = this.chatOfApproval(msg.id);
        const { nonce, approval } = queue.openDialog(msg.id);
        return this.send({ type: "approval.opened", id: msg.id, nonce, approval, weekSpentKrw: await chat.spend!.weekTotal() });
      }
      case "approval.approve":
        await this.chatOfApproval(msg.id).queue.approve(msg.id, msg.nonce);
        return;
      case "approval.reject":
        this.chatOfApproval(msg.id).queue.reject(msg.id);
        return;
      case "skill.save": {
        if (msg.scope === "shared") {
          if (origin === "phone") throw new Error("폰에서 쓸 수 없는 명령입니다");
          await this.shared().save(msg.draft);
          this.send({ type: "skill.saved", name: msg.draft.name });
          return;
        }
        const { ws } = this.requireWorkspace(msg.workspaceId);
        await saveSkill(ws, msg.draft);
        await this.approveSkill(ws, msg.draft.name);
        this.send({ type: "skill.saved", name: msg.draft.name });
        return;
      }
      case "skill.scopes":
      case "skill.refresh":
      case "skill.move": {
        if (origin === "phone") throw new Error("폰에서 쓸 수 없는 명령입니다");
        const shared = this.shared();
        const w = msg.workspaceId === undefined ? undefined : this.requireWorkspace(msg.workspaceId);
        // 일반 채팅 폴더는 프로젝트가 아니다.
        const ws = w && w.ws.dir !== this.chatDir() ? w.ws : undefined;
        if (msg.type !== "skill.scopes") {
          const links = msg.links ?? [];
          if (!Array.isArray(links) || links.some((l) => typeof l !== "string")) throw new Error("잘못된 링크 목록입니다");
          try {
            if (msg.type === "skill.refresh") await shared.refresh(msg.name, links);
            else {
              if (!ws) throw new Error("프로젝트 워크스페이스에서만 옮길 수 있습니다");
              await (msg.to === "shared" ? shared.share(ws, msg.name, links) : shared.unshare(ws, msg.name));
            }
          } catch (e) {
            if (!(e instanceof LinkConfirm)) throw e;
            this.send({ type: "skill.links", name: msg.name, action: msg.type === "skill.refresh" ? "refresh" : "move", links: e.links });
            return;
          }
        }
        const brief = (list: (Skill & { linked?: boolean; changed?: boolean })[]) => list.map(({ name, description, linked, changed }) => ({ name, description, ...(linked ? { linked, changed: !!changed } : {}) }));
        this.send({ type: "skills.scopes", shared: brief(await shared.list()), project: ws ? brief(await listSkills(ws)) : [] });
        return;
      }
      case "skill.approve": {
        const { ws } = this.requireWorkspace(msg.workspaceId);
        await this.approveSkill(ws, msg.name, msg.fingerprint);
        return;
      }
      case "pack.write": {
        const root = this.deps.userPacksDir;
        if (!root) throw new Error("팩을 저장할 폴더가 설정돼 있지 않습니다");
        // 같은 id면 그 팩의 비밀 네임스페이스를 공유하게 되므로 이미 로드된 id는 받지 않는다.
        if (this.deps.packs.some((p) => p.manifest.id === msg.draft.id)) throw new Error(`이미 있는 팩 id입니다: ${msg.draft.id}`);
        const dir = path.join(root, msg.draft.id);
        await writePack(dir, msg.draft, msg.confirmed);
        this.deps.packs.push(await loadPack(dir));
        this.send({ type: "pack.written", id: msg.draft.id });
        this.start();
        return;
      }
      case "chat.open":
        this.harnessId = msg.harness;
        if (msg.fork && (msg.harness !== "claude" || !msg.resume)) throw new Error("대화 갈라지기는 Claude 채팅의 지난 세션에서만 됩니다");
        if (msg.branch !== undefined && !msg.worktree) throw new Error("가지를 고르면 worktree 이름도 줘야 합니다");
        if ([msg.base, msg.label].some((v) => v !== undefined && typeof v !== "string")) throw new Error("worktree 요청이 올바르지 않습니다");
        if (msg.base !== undefined && (!msg.worktree || msg.branch !== undefined)) throw new Error("기준 가지는 새 worktree를 만들 때만 고를 수 있습니다");
        if (origin === "phone" && msg.settings) this.checkModel(msg.harness, msg.settings);
        await this.closingChats.get(this.tkey(this.requireWorkspace(msg.workspaceId).id, msg.chatId ?? DEFAULT_CHAT))?.catch(() => {});
        await this.openChat(msg.harness, msg.workspaceId, msg.chatId ?? DEFAULT_CHAT, msg.resume, msg.worktree, msg.fork, msg.branch, msg.fromTerm, origin, undefined, origin === "phone" ? (msg.settings ?? {}) : undefined, { base: msg.base, label: msg.label });
        return;
      case "chat.setup.retry": {
        if (origin === "phone") throw new Error("worktree 준비는 맥에서 해 주세요");
        const w = this.requireWorkspace(msg.workspaceId);
        const key = this.tkey(w.id, msg.chatId);
        const retry = this.retries.get(key);
        // 두 번 눌러도 한 번만.
        this.retries.delete(key);
        await retry?.();
        return;
      }
      case "chat.setup.answer": {
        if (origin === "phone") throw new Error("worktree 준비는 맥에서 승인해 주세요");
        const w = this.requireWorkspace(msg.workspaceId);
        const key = this.tkey(w.id, msg.chatId);
        const ask = this.asks.get(key);
        // 지난 물음에 대한 답은 버린다. 두 번 눌러도 한 번만.
        if (!ask || ask.id !== msg.id || typeof msg.allow !== "boolean") return;
        this.asks.delete(key);
        await ask.open({ id: msg.id, allow: msg.allow });
        return;
      }
      case "chat.send": {
        const w = this.requireWorkspace(msg.workspaceId);
        const chatId = msg.chatId ?? DEFAULT_CHAT;
        // 에이전트가 던지면 채팅이 "응답 중"으로 보이다 만다. 보내기 전에 거절한다.
        if (origin === "phone" && msg.images?.length && (w.chats.get(chatId)?.harness ?? "claude") !== "claude") throw new PhoneRefusal("사진은 Claude 채팅에만 보낼 수 있습니다");
        // 응답 중이면 어차피 보내지 못하므로 목표를 멈추지 않는다.
        if (w.chats.get(chatId)?.busy === false) {
          const relay = await this.goals?.active(w.id, chatId);
          await this.goals?.intervene(w.id, chatId, msg.text, origin === "phone");
          // 두 에이전트가 같은 파일을 고치지 않게 단계의 턴을 끝낸 뒤에 보낸다.
          if (relay?.relay) await this.stopStage(relay);
        }
        await this.sendChat(w, chatId, msg.text, msg.images, origin, origin === "phone" ? msg.sendId : undefined);
        return;
      }
      case "goal.start": {
        const w = this.requireWorkspace(msg.workspaceId);
        if (!this.goals) throw new Error("목표 모드를 쓸 수 없는 서버입니다");
        if (w.ws.dir === this.chatDir()) throw new Error("일반 채팅에서는 목표 모드를 쓸 수 없습니다");
        const chat = w.chats.get(msg.chatId);
        if (!chat) throw new Error("채팅이 열려 있지 않습니다");
        if (chat.busy) throw new Error("응답이 끝난 뒤에 목표를 시작해 주세요");
        // phone은 서버만 정한다.
        const { type: _, workspaceId: __, relay, phone: _p, todoId, ...start } = msg as typeof msg & { phone?: unknown };
        if (relay !== undefined) {
          Object.assign(start, { relay: this.checkRelay(chat, relay) });
        }
        if (todoId !== undefined && (origin === "phone" || typeof todoId !== "string")) throw new Error("할 일이 올바르지 않습니다");
        const taken = todoId === undefined ? undefined : await this.todos.take(todoId);
        if (todoId !== undefined && !taken) throw new Error("이미 시작했거나 지운 할 일입니다");
        try {
          await this.goals.start({ ...start, workspaceId: w.id, cwd: chat.cwd, lastReply: this.lastReply(w.id, msg.chatId), ...(origin === "phone" ? { phone: true as const } : {}) });
        } catch (e) {
          if (taken) await this.todos.restore(taken);
          throw e;
        }
        return;
      }
      case "limits.get":
        return this.sendLimits();
      case "limits.set":
        await this.deps.limits?.setSettings(msg);
        return this.sendLimits();
      case "project.list":
      case "project.describe":
      case "project.remove": {
        const projects = this.deps.projects;
        if (!projects) return;
        if (msg.type === "project.describe") await projects.describe(msg.id, msg.description);
        if (msg.type === "project.remove") await projects.remove(msg.id);
        this.send({ type: "projects", list: await projects.list() });
        return;
      }
      case "relay.read": {
        const w = this.requireWorkspace(msg.workspaceId);
        const goal = await this.stageGoal(w.id, msg.goalId, msg.run);
        const items = await this.stages.log(goal, msg.run);
        this.send({ type: "relay.log", workspaceId: w.id, goalId: goal.id, run: msg.run, ...(items ? { items } : { error: "이 단계의 대화 기록이 없습니다" }) });
        return;
      }
      case "goal.pause":
        return this.controlGoal(msg.goalId, "pause");
      case "goal.stop":
        return this.controlGoal(msg.goalId, "stop");
      case "goal.resume":
        return this.controlGoal(msg.goalId, "resume");
      case "goal.reply":
        if (msg.rule !== undefined && typeof msg.rule !== "string") throw new Error("규칙 글이 올바르지 않습니다");
        await this.goals?.reply(msg.goalId, msg.text, msg.rule, origin === "phone");
        return;
      case "goal.rule":
        if (typeof msg.offerId !== "string" || typeof msg.accept !== "boolean") throw new Error("제안의 답이 올바르지 않습니다");
        await this.goals?.answerOffer(msg.goalId, msg.offerId, msg.accept);
        return;
      case "rules.list":
      case "rules.set":
      case "rules.delete": {
        // 규칙은 이 컴퓨터에서만 고친다.
        if (origin === "phone") throw new Error("폰에서 쓸 수 없는 명령입니다");
        if (msg.type !== "rules.list" && typeof msg.id !== "string") throw new Error("규칙이 올바르지 않습니다");
        if (msg.type === "rules.set") {
          if (typeof msg.enabled !== "boolean") throw new Error("규칙이 올바르지 않습니다");
          await this.rules.setEnabled(msg.id, msg.enabled);
        }
        if (msg.type === "rules.delete") await this.rules.remove(msg.id);
        const { rules, error } = await this.rules.load();
        this.send({ type: "rules", rules, ...(error ? { error } : {}) });
        return;
      }
      case "goal.add":
        await this.goals?.add(msg.goalId, msg.text, origin === "phone");
        return;
      case "goal.refine": {
        const w = this.requireWorkspace(msg.workspaceId);
        if (typeof msg.id !== "string" || typeof msg.text !== "string" || !msg.text.trim()) throw new Error("다듬을 목표가 올바르지 않습니다");
        // 폰이 부탁한 답은 hub로만 간다. 맥 화면의 결과를 덮지 않는다.
        const answer = (reply: { text: string; relayHint?: RelayHint } | { error: string }) => {
          const m: ServerMsg = { type: "goal.refine", workspaceId: w.id, id: msg.id, ...reply };
          if (origin === "phone") this.observe(m);
          else this.send(m);
        };
        const refine = this.deps.goalRefiner;
        if (!refine) return answer({ error: "AI 다듬기를 쓸 수 없습니다" });
        if (msg.text.length > MAX_REFINE_CHARS) return answer({ error: `${MAX_REFINE_CHARS}자까지 다듬을 수 있습니다` });
        // 답이 오래 걸린다. 기다리면 같은 연결의 다음 메시지(중단)가 밀린다.
        void refine(msg.text).then(
          (raw) => {
            const { text, hint } = splitRefined(raw);
            answer({ text, ...(hint ? { relayHint: hint } : {}) });
          },
          (e: Error) => answer({ error: e.message }),
        );
        return;
      }
      case "goal.list": {
        const w = this.requireWorkspace(msg.workspaceId);
        const real = this.realDirs.get(w.id) ?? w.id;
        const hosted = real === w.id || !this.screen ? [] : ((await this.goals?.list(real)) ?? []).map((g) => ({ ...g, workspaceId: w.id }));
        this.send({ type: "goal.list", workspaceId: w.id, goals: [...((await this.goals?.list(w.id)) ?? []), ...hosted] });
        return;
      }
      case "squad.plan": {
        const w = this.requireWorkspace(msg.workspaceId);
        if (!this.squads) throw new Error("분업을 쓸 수 없는 서버입니다");
        if (w.ws.dir === this.chatDir()) throw new Error("일반 채팅에서는 분업을 쓸 수 없습니다");
        if (!this.deps.worktreeRoot) throw new Error("worktree 폴더가 정해지지 않아 분업을 쓸 수 없습니다");
        if (!(await exec(w.ws.dir, ["rev-parse", "--show-toplevel"]).catch(() => ""))) throw new Error("git 저장소에서만 분업을 쓸 수 있습니다");
        await this.squads.plan({ workspaceId: w.id, cwd: w.ws.dir, text: msg.text, maxUsd: msg.maxUsd });
        return;
      }
      case "squad.approve":
        await this.squads?.approve(msg.squadId, msg.tasks, { autonomy: msg.autonomy, verify: msg.verify, maxUsd: msg.maxUsd });
        return;
      case "squad.compare":
      case "squad.merge": {
        if (origin === "phone") throw new Error("분업 비교·합치기는 맥에서만 할 수 있습니다");
        return this.squadDiff(msg);
      }
      case "squad.pause":
        await this.squads?.pause(msg.squadId);
        return;
      case "squad.resume":
        await this.squads?.resume(msg.squadId);
        return;
      case "squad.stop":
        await this.squads?.stop(msg.squadId);
        return;
      case "squad.list": {
        const w = this.requireWorkspace(msg.workspaceId);
        this.send({ type: "squad.list", workspaceId: w.id, squads: (await this.squads?.list(w.id)) ?? [] });
        return;
      }
      case "chat.interrupt": {
        const w = this.requireWorkspace(msg.workspaceId);
        const goal = await this.goals?.active(w.id, msg.chatId ?? DEFAULT_CHAT);
        await this.goals?.halt(w.id, msg.chatId ?? DEFAULT_CHAT, USER_PAUSE.interrupt);
        if (goal?.relay) await this.stopStage(goal);
        const stopped = w.chats.get(msg.chatId ?? DEFAULT_CHAT);
        if (stopped) stopped.interrupted = true;
        stopped?.db?.reader.stopAll();
        // 멈춘 턴이 기다리던 권한·질문은 거절한다. 두면 카드가 다음 턴까지 남는다.
        for (const [id, p] of this.permissions) {
          if (p.workspaceId === w.id && p.chatId === (msg.chatId ?? DEFAULT_CHAT)) this.settle(id, { allow: false });
        }
        await stopped?.session.interrupt();
        return;
      }
      case "chat.rewind": {
        if (origin) throw new Error("파일 되돌리기는 맥에서만 할 수 있습니다");
        const w = this.requireWorkspace(msg.workspaceId);
        const { chatId, uuid } = msg;
        if (typeof uuid !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(uuid)) throw new Error("메시지 id 형식이 아닙니다");
        let result: RewindView;
        try {
          result = await this.rewind(w, chatId, uuid, msg.apply === true);
        } catch (e) {
          result = { state: "error", message: e instanceof Error ? e.message : String(e) };
        }
        this.send({ type: "chat.rewind", workspaceId: w.id, chatId, uuid, result });
        return;
      }
      case "chat.close": {
        const w = this.requireWorkspace(msg.workspaceId);
        const chatId = msg.chatId ?? DEFAULT_CHAT;
        const key = this.tkey(w.id, chatId);
        const closing = (async () => {
          await this.goals?.chatClosed(w.id, chatId);
          await this.closeChat(w.id, chatId);
        })();
        this.closingChats.set(key, closing);
        return closing.finally(() => this.closingChats.delete(key));
      }
      case "chat.configure": {
        const w = this.requireWorkspace(msg.workspaceId);
        const mode = msg.settings.permissionMode;
        // 웹소켓 값을 그대로 SDK에 넘기지 않는다.
        if (mode && !PERMISSION_MODES.includes(mode)) throw new Error(`알 수 없는 권한 모드: ${mode}`);
        const chat = w.chats.get(msg.chatId ?? DEFAULT_CHAT);
        if (origin === "phone") {
          if (!chat) throw new PhoneRefusal("채팅이 열려 있지 않습니다");
          this.checkModel(chat.harness, msg.settings);
          this.phoneSettings(w.id, msg.chatId ?? DEFAULT_CHAT, chat, msg.settings);
          return;
        }
        if (!chat) return;
        chat.settings = { ...msg.settings };
        chat.session.configure?.(msg.settings);
        this.observe({ type: "chat.settings", workspaceId: w.id, chatId: msg.chatId ?? DEFAULT_CHAT, harness: chat.harness, settings: chat.settings });
        return;
      }
      case "chat.tool": {
        const w = this.requireWorkspace(msg.workspaceId);
        if (typeof msg.id !== "string") throw new Error("도구가 올바르지 않습니다");
        if (origin === "phone") {
          this.observe(this.toolAnswer(w.id, msg.chatId, msg.id));
          return;
        }
        if (msg.goalId === undefined) {
          this.send(this.toolAnswer(w.id, msg.chatId, msg.id));
          return;
        }
        const goal = await this.stageGoal(w.id, msg.goalId, msg.run);
        const items = (await this.stages.log(goal, msg.run!)) ?? [];
        this.send({ type: "chat.tool", workspaceId: w.id, chatId: msg.chatId, id: msg.id, goalId: goal.id, run: msg.run, ...toolDetail(items, msg.id) });
        return;
      }
      case "todo.add": {
        if (origin === "phone") throw new Error("폰에서 쓸 수 없는 명령입니다");
        const { workspaceId, text } = msg;
        if (typeof workspaceId !== "string" || typeof text !== "string" || !text.trim() || text.length > MAX_TODO_CHARS) throw new Error("할 일이 올바르지 않습니다");
        // 아무 경로나 받지 않는다: 열려 있거나 등록된 프로젝트만.
        const known = this.workspaces.has(workspaceId) || !!(await this.deps.projects?.list())?.some((p) => p.path === workspaceId);
        if (!known || workspaceId === this.chatDir()) throw new Error("할 일을 둘 프로젝트가 올바르지 않습니다");
        await this.todos.put({ id: randomUUID(), workspaceId, text: text.trim(), createdAt: Date.now() });
        return;
      }
      case "todo.remove":
      case "todo.move": {
        if (origin === "phone") throw new Error("폰에서 쓸 수 없는 명령입니다");
        if (typeof msg.id !== "string" || (msg.type === "todo.move" && msg.before !== undefined && typeof msg.before !== "string")) throw new Error("할 일이 올바르지 않습니다");
        if (msg.type === "todo.remove") await this.todos.take(msg.id);
        else await this.todos.move(msg.id, msg.before);
        return;
      }
      case "board.read": {
        if (origin === "phone") throw new Error("폰에서 쓸 수 없는 명령입니다");
        const [goals, squads, chief, projects] = await Promise.all([this.deps.goals?.all(), this.deps.squads?.all(), this.deps.chief?.state(), this.deps.projects?.list()]);
        this.send({ type: "board", cards: await boardCards({ todos: await this.todos.all(), goals: goals ?? [], squads: squads ?? [], compares: chief?.compares ?? {}, projects: projects ?? [], chats: this.deps.hub?.busyChats() ?? this.busyChats(), pr: (cwd) => this.prs.peek(cwd) }) });
        return;
      }
      case "runlog.read":
      case "runlog.result": {
        if (origin === "phone") throw new Error("폰에서 쓸 수 없는 명령입니다");
        const w = this.requireWorkspace(msg.workspaceId);
        this.send(await this.runlogAnswer(w.id, msg));
        return;
      }
      case "permission.answer": {
        const { answers } = msg;
        if (answers !== undefined && (typeof answers !== "object" || answers === null || Object.values(answers).some((v) => typeof v !== "string"))) {
          throw new Error("answers는 질문 → 문자열 맵이어야 합니다");
        }
        const pending = this.permissions.get(msg.id);
        this.settle(msg.id, answers ? { allow: msg.allow, answers } : { allow: msg.allow });
        if (!pending) return;
        const more = [...this.permissions.values()].some((p) => p.workspaceId === pending.workspaceId && p.chatId === pending.chatId);
        await this.goals?.answered(pending.workspaceId, pending.chatId, pending.req, msg.allow === true, more);
        return;
      }
      case "term.open": {
        // 같은 터미널의 열기는 차례로 한다. chat.open(fromTerm)이 아직 뜨는 중인 터미널을 기다릴 수 있게 남겨 둔다.
        const run = (this.termOpening.get(msg.termId) ?? Promise.resolve()).then(() => this.openTerm(msg));
        const settled = run.catch(() => {});
        this.termOpening.set(msg.termId, settled);
        try {
          return await run;
        } finally {
          if (this.termOpening.get(msg.termId) === settled) this.termOpening.delete(msg.termId);
        }
      }
      case "term.input":
        if (typeof msg.data === "string") this.terminals.write(msg.termId, msg.data);
        return;
      case "term.resize":
        return this.terminals.resize(msg.termId, msg.cols, msg.rows);
      case "term.close":
        return this.terminals.close(msg.termId);
      case "bot.status":
      case "bot.token":
      case "bot.start":
      case "bot.stop": {
        const bots = this.deps.bots;
        if (!bots) throw new Error("봇 연결을 쓸 수 없습니다");
        if (msg.type === "bot.token") await bots.setToken(msg.platform, msg.value);
        else if (msg.type === "bot.start") await bots.start(msg.platform, { channel: msg.channel, allowUser: msg.allowUser });
        else if (msg.type === "bot.stop") bots.stop(msg.platform);
        this.send({ type: "bots", list: await bots.status() });
        return;
      }
      case "db.list":
      case "db.save":
      case "db.test":
      case "db.delete":
      case "db.tree":
      case "db.run":
      case "db.more":
      case "db.cancel":
      case "db.close": {
        if (origin === "phone") throw new Error("폰에서 쓸 수 없는 명령입니다");
        if (!this.deps.dbs) throw new Error("데이터베이스를 쓸 수 없는 서버입니다");
        this.dbTabs ??= new DbTabs(this.deps.dbs, (m) => this.send(m), this.deps.openDb);
        if (msg.type === "db.close") this.dbAi?.stop(msg.tabId);
        if (msg.type === "db.delete") this.dbAi?.stopConn(msg.id);
        // 쿼리는 오래 걸린다. 기다리면 같은 연결의 다음 메시지(취소)가 밀린다.
        const handled = this.dbTabs.handle(msg);
        // 접속을 바꾸거나 지우면 조회 허용도 없어진다.
        const dbs = this.deps.dbs;
        if ((msg.type === "db.save" || msg.type === "db.delete") && msg.id) void handled.then(() => this.dbAccess.prune(msg.id!, dbs)).catch((e) => console.error("DB 조회 허용을 정리하지 못했습니다:", e));
        return;
      }
      case "db.access.get":
      case "db.access.set": {
        if (origin === "phone") throw new Error("폰에서 쓸 수 없는 명령입니다");
        const { dbs } = this.deps;
        if (!dbs) throw new Error("데이터베이스를 쓸 수 없는 서버입니다");
        const w = this.requireWorkspace(msg.workspaceId);
        const project = this.project(w.id);
        if (msg.type === "db.access.set") {
          if (typeof msg.connId !== "string" || msg.connId.length > 200 || typeof msg.allow !== "boolean") throw new Error("허용 설정이 올바르지 않습니다");
          if (w.ws.dir === this.chatDir()) throw new Error("일반 채팅에는 DB 조회를 허용할 수 없습니다");
          await this.dbAccess.set(project, msg.connId, msg.allow, dbs);
        }
        this.send({ type: "db.access", workspaceId: w.id, connIds: (await this.dbAccess.allowed(project, dbs)).map((a) => a.id) });
        return;
      }
      case "db.ai.ask":
      case "db.ai.stop": {
        if (origin === "phone") throw new Error("폰에서 쓸 수 없는 명령입니다");
        if (msg.type === "db.ai.stop") return void this.dbAi?.stop(msg.tabId);
        if (!this.deps.dbs || !this.deps.sqlWriter) return this.send({ type: "db.ai.error", tabId: msg.tabId, requestId: msg.requestId, message: "이 서버에서는 AI로 SQL을 쓸 수 없습니다" });
        this.dbAi ??= new DbAi(this.deps.dbs, (m) => this.send(m), this.deps.sqlWriter, this.deps.openDb);
        void this.dbAi.ask(msg);
        return;
      }
      case "mcp.user.get":
      case "mcp.user.set":
        if (origin === "phone") throw new Error("폰에서 쓸 수 없는 명령입니다");
        if (!this.deps.userMcp) throw new Error("개인 MCP를 쓸 수 없는 서버입니다");
        if (msg.type === "mcp.user.set") await this.deps.userMcp.set(msg.names);
        this.send({ type: "mcp.user", servers: this.deps.userMcp.list() });
        return;
      case "ssh.hosts":
        this.send({ type: "ssh.hosts", hosts: sshHosts(await this.sshConfig()) });
        return;
      case "term.profile.get":
        this.send({ type: "term.profile", profile: (await this.deps.termProfile?.()) ?? null });
        return;
      case "account.list":
      case "account.add":
      case "account.use":
      case "account.remove": {
        const accounts = this.deps.accounts;
        if (!accounts) return;
        if (msg.type === "account.add") accounts.add(msg.name);
        if (msg.type === "account.use") accounts.use(msg.name);
        if (msg.type === "account.remove") accounts.remove(msg.name);
        this.send({ type: "accounts", ...accounts.state() });
        return;
      }
      case "usage.stats": {
        if (origin === "phone") throw new Error("폰에서 쓸 수 없는 명령입니다");
        const { days } = msg;
        if (days !== 7 && days !== 30 && days !== 90) throw new Error("기간은 7·30·90일입니다");
        this.usageAbort?.abort();
        // 읽는 동안 다른 메시지를 받아야 해서 기다리지 않는다.
        void this.usageStats(days, (this.usageAbort = new AbortController()).signal);
        return;
      }
      case "usage.stats.stop":
        this.usageAbort?.abort();
        return;
      case "usage.get": {
        const claude = await this.deps.usage?.();
        if (claude) this.send({ type: "usage", claude });
        return;
      }
      case "commands.list": {
        const w = this.requireWorkspace(msg.workspaceId);
        this.send({ type: "commands", workspaceId: w.id, list: await listCommands(w.ws, await this.deps.sharedSkills?.list()) });
        return;
      }
      case "worktree.setup.get":
      case "worktree.setup.save": {
        // 여기 저장한 명령은 맥에서 실행된다. 읽고 정하는 것 모두 맥 화면에서만 한다.
        if (origin === "phone") throw new Error("폰에서는 worktree 준비 설정을 쓸 수 없습니다");
        const w = this.requireWorkspace(msg.workspaceId);
        if (w.ws.dir === this.chatDir()) throw new Error("일반 채팅에는 worktree가 없습니다");
        const saving = msg.type === "worktree.setup.save";
        const failed = saving
          ? await this.setups.save(w.ws.dir, { command: msg.command, files: msg.files }).then(
              () => undefined,
              (e: Error) => e.message,
            )
          : undefined;
        const now = await this.setups.get(w.ws.dir);
        const error = failed ?? now.error;
        this.send({ type: "worktree.setup", workspaceId: w.id, setup: now.setup ?? { command: "", files: [] }, ...(saving && !failed && { saved: true as const }), ...(error && { error }) });
        return;
      }
      case "worktree.list":
        return this.sendWorktrees(this.requireWorkspace(msg.workspaceId));
      case "branch.list": {
        const w = this.requireWorkspace(msg.workspaceId);
        this.send({ type: "branches", workspaceId: w.id, list: await listBranches(w.ws.dir) });
        return;
      }
      case "worktree.rename": {
        const w = this.requireWorkspace(msg.workspaceId);
        if (typeof msg.name !== "string" || typeof msg.label !== "string") throw new Error("worktree 이름 바꾸기 요청이 올바르지 않습니다");
        const root = this.deps.worktreeRoot;
        const error = !root ? "worktree 폴더가 정해지지 않았습니다" : await renameWorktree(w.ws.dir, root, msg.name, msg.label).then(
          () => undefined,
          (e: Error) => e.message,
        );
        return this.sendWorktrees(w, error);
      }
      case "worktree.remove": {
        const w = this.requireWorkspace(msg.workspaceId);
        const { name, close } = msg;
        const ids = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");
        if (typeof name !== "string" || (close !== undefined && !(ids(close?.chats) && ids(close?.terms)))) throw new Error("worktree 지우기 요청이 올바르지 않습니다");
        const error = await this.removeWorktreeIn(w, name, close).then(
          () => undefined,
          (e: Error) => e.message,
        );
        return this.sendWorktrees(w, error, close && (error ? { failed: name } : { removed: name }));
      }
      case "git.pr": {
        const w = this.requireWorkspace(msg.workspaceId);
        this.send({ type: "git.pr", workspaceId: w.id, ...(await lookupPr(w.ws.dir, this.deps.gh)) });
        return;
      }
      case "git.issue": {
        const w = this.requireWorkspace(msg.workspaceId);
        this.send({ type: "git.issue", workspaceId: w.id, number: msg.number, issue: await gitIssue(w.ws.dir, msg.number) });
        return;
      }
      case "git.issues": {
        const w = this.requireWorkspace(msg.workspaceId);
        this.send({ type: "git.issues", workspaceId: w.id, issues: await gitIssues(w.ws.dir) });
        return;
      }
      case "stats.get": {
        // 5초마다 다시 묻는다. 맥이 바빠 한 번 못 읽은 것은 사용자가 할 일이 없으므로 오류로 알리지 않고 앞의 수치를 둔다.
        const stats = await appStats().catch(() => undefined);
        if (stats) this.send({ type: "stats", ...stats });
        return;
      }
      case "ports.list": {
        const w = this.requireWorkspace(msg.workspaceId);
        this.send({ type: "ports", workspaceId: w.id, ports: await listPorts(w.ws.dir) });
        return;
      }
      case "git.status": {
        const w = this.requireWorkspace(msg.workspaceId);
        this.send({ type: "git", workspaceId: w.id, status: await gitStatus(w.ws.dir) });
        return;
      }
      case "git.diff": {
        const w = this.requireWorkspace(msg.workspaceId);
        const image = await gitImageDiff(w.ws.dir, msg.path);
        const { diff, discard } = await diffWithDiscard(w.ws.dir, msg.path, () => gitDiff(w.ws.dir, msg.path));
        this.send({ type: "git.diff", workspaceId: w.id, path: msg.path, diff, ...(image && { image }), discard });
        return;
      }
      case "git.diffAll": {
        const w = this.requireWorkspace(msg.workspaceId);
        this.send({ type: "git.diffAll", workspaceId: w.id, ...(await gitDiffAll(w.ws.dir)) });
        return;
      }
      case "git.stage": {
        const w = this.requireWorkspace(msg.workspaceId);
        await gitStage(w.ws.dir, msg.paths, msg.stage);
        this.send({ type: "git", workspaceId: w.id, status: await gitStatus(w.ws.dir) });
        return;
      }
      case "git.commit": {
        const w = this.requireWorkspace(msg.workspaceId);
        const error = await gitCommit(w.ws.dir, msg.message).then(
          () => undefined,
          (e: Error) => e.message,
        );
        this.send(error ? { type: "git.commit", workspaceId: w.id, error } : { type: "git.commit", workspaceId: w.id });
        this.send({ type: "git", workspaceId: w.id, status: await gitStatus(w.ws.dir) });
        return;
      }
      case "git.push": {
        // 원격에 쓰는 일은 맥 화면에서 직접 누를 때만 한다.
        if (origin === "phone") throw new Error("폰에서는 push할 수 없습니다");
        const w = this.requireWorkspace(msg.workspaceId);
        const { branch, confirmMain } = msg;
        if (typeof branch !== "string" || !branch || (confirmMain !== undefined && typeof confirmMain !== "string")) throw new Error("push 요청이 올바르지 않습니다");
        const result = await gitPush(w.ws.dir, { branch, ...(confirmMain !== undefined && { confirmed: confirmMain }) }).then(
          ({ remote, upstreamSet, upstream }) => ({ done: { remote, ...(upstreamSet && { upstreamSet }), ...(upstream && { upstream }) } }),
          (e: Error) => ({ error: e.message }),
        );
        this.send({ type: "git.push", workspaceId: w.id, branch, ...result });
        this.send({ type: "git", workspaceId: w.id, status: await gitStatus(w.ws.dir) });
        return;
      }
      case "git.prDraft": {
        if (origin === "phone") throw new Error("폰에서는 PR을 만들 수 없습니다");
        const w = this.requireWorkspace(msg.workspaceId);
        const result = await prDraft(w.ws.dir, this.deps.gh ?? ghExec(), this.deps.prWriter).then(
          (draft) => ({ draft }),
          (e: Error) => ({ error: e.message }),
        );
        this.send({ type: "git.prDraft", workspaceId: w.id, ...result });
        return;
      }
      case "git.prCreate": {
        // 원격에 쓰는 일은 맥 화면에서 직접 누를 때만 한다.
        if (origin === "phone") throw new Error("폰에서는 PR을 만들 수 없습니다");
        const w = this.requireWorkspace(msg.workspaceId);
        const { branch, base, title, body, draft } = msg;
        if ([branch, base, title, body].some((v) => typeof v !== "string") || (draft !== undefined && draft !== true)) throw new Error("PR 요청이 올바르지 않습니다");
        if (this.creatingPr.has(w.id)) throw new Error("PR을 만드는 중입니다");
        this.creatingPr.add(w.id);
        const gh = this.deps.gh ?? ghExec();
        const result = await prCreate(w.ws.dir, { branch, base, title, body, draft: draft === true }, gh)
          .then(
            (url) => ({ url }),
            (e: Error) => ({ error: e.message }),
          )
          .finally(() => this.creatingPr.delete(w.id));
        this.send({ type: "git.prCreate", workspaceId: w.id, ...result });
        if ("url" in result) this.send({ type: "git.pr", workspaceId: w.id, ...(await lookupPr(w.ws.dir, this.deps.gh)) });
        return;
      }
      case "git.ciLog": {
        if (origin === "phone") throw new Error("폰에서는 CI 로그를 읽을 수 없습니다");
        const w = this.requireWorkspace(msg.workspaceId);
        const result = await ciFailure(w.ws.dir, this.deps.gh ?? ghExec()).then(
          (r) => ({ result: r }),
          (e: Error) => ({ error: e.message }),
        );
        this.send({ type: "git.ciLog", workspaceId: w.id, ...result });
        return;
      }
      case "git.prComments": {
        if (origin === "phone") throw new Error("폰에서는 리뷰 코멘트를 읽을 수 없습니다");
        const w = this.requireWorkspace(msg.workspaceId);
        const result = await prComments(w.ws.dir, this.deps.gh ?? ghExec()).then(
          (r) => ({ result: r }),
          (e: Error) => ({ error: e.message }),
        );
        this.send({ type: "git.prComments", workspaceId: w.id, ...result });
        return;
      }
      case "git.discard": {
        // 파일의 수정을 지우는 일은 맥 화면에서 직접 누를 때만 한다.
        if (origin === "phone") throw new Error("폰에서는 변경을 버릴 수 없습니다");
        const w = this.requireWorkspace(msg.workspaceId);
        const { path: file, hunk, rev } = msg;
        if (typeof file !== "string" || typeof rev !== "string" || !Number.isInteger(hunk) || hunk < 0) throw new Error("버리기 요청이 올바르지 않습니다");
        const error = await this.discard(w, { path: file, hunk, rev }).then(
          () => undefined,
          (e: Error) => e.message,
        );
        this.send({ type: "git.discard", workspaceId: w.id, path: file, ...(error && { error }) });
        this.send({ type: "git", workspaceId: w.id, status: await gitStatus(w.ws.dir) });
        return;
      }
      case "git.suggest": {
        const w = this.requireWorkspace(msg.workspaceId);
        const s = await stagedSummary(w.ws.dir);
        const make = this.deps.commitMessage;
        const reply = !s.diff.trim()
          ? { error: "올린 변경이 없습니다" }
          : !make
            ? { error: "AI 커밋 메시지를 쓸 수 없습니다" }
            : await make(s).then(
                (message) => ({ message }),
                (e: Error) => ({ error: e.message }),
              );
        this.send({ type: "git.suggest", workspaceId: w.id, ...reply });
        return;
      }
      case "tree.list": {
        const w = this.requireWorkspace(msg.workspaceId);
        const at = msg.worktree ? { worktree: msg.worktree } : {};
        try {
          this.send({ type: "tree", workspaceId: w.id, dir: msg.dir, names: await listTree(await this.filesIn(w, msg.worktree), msg.dir), ...at });
        } catch (e) {
          this.send({ type: "tree", workspaceId: w.id, dir: msg.dir, names: [], error: e instanceof Error ? e.message : String(e), ...at });
        }
        return;
      }
      case "file.view": {
        const w = this.requireWorkspace(msg.workspaceId);
        const at = msg.worktree ? { worktree: msg.worktree } : {};
        try {
          this.send({ type: "file.view", workspaceId: w.id, path: msg.path, view: await viewFile(await this.filesIn(w, msg.worktree), msg.path), ...at });
        } catch (e) {
          this.send({ type: "file.view", workspaceId: w.id, path: msg.path, error: e instanceof Error ? e.message : String(e), ...at });
        }
        return;
      }
      case "file.create": {
        const w = this.requireWorkspace(msg.workspaceId);
        try {
          if (w.ws.dir === this.chatDir()) throw new Error("일반 채팅에서는 파일을 만들 수 없습니다");
          this.send({ type: "file.create", workspaceId: w.id, ...(await createMarkdown(w.ws, msg.path)) });
        } catch (e) {
          this.send({ type: "file.create", workspaceId: w.id, path: String(msg.path), error: e instanceof Error ? e.message : String(e) });
        }
        return;
      }
      case "file.save": {
        const w = this.requireWorkspace(msg.workspaceId);
        const at = msg.worktree ? { worktree: msg.worktree } : {};
        try {
          const fws = await this.filesIn(w, msg.worktree);
          await saveFile(fws, msg.path, msg.text, msg.base, msg.force);
          this.send({ type: "file.save", workspaceId: w.id, path: msg.path, view: await viewFile(fws, msg.path), ...at });
        } catch (e) {
          this.send({ type: "file.save", workspaceId: w.id, path: msg.path, error: e instanceof Error ? e.message : String(e), ...at });
        }
        return;
      }
      case "files.all": {
        const w = this.requireWorkspace(msg.workspaceId);
        this.send({ type: "files.all", workspaceId: w.id, ...(await listAllFiles(await this.filesIn(w, msg.worktree))), ...(msg.worktree ? { worktree: msg.worktree } : {}) });
        return;
      }
      case "history.list": {
        const w = this.requireWorkspace(msg.workspaceId);
        const sessions = (await this.deps.history?.list(w.ws.dir, MAKER_INSTRUCTION)) ?? [];
        this.send({ type: "history", workspaceId: w.id, sessions });
        return;
      }
      case "history.search": {
        const w = this.requireWorkspace(msg.workspaceId);
        const hits = (await this.deps.history?.search?.(w.ws.dir, msg.query, MAKER_INSTRUCTION)) ?? [];
        this.send({ type: "history.search", workspaceId: w.id, query: msg.query, hits });
        return;
      }
    }
  }

  private async sendSecrets(workspaceId: string, pack: LoadedPack): Promise<void> {
    const names: string[] = [];
    for (const n of pack.manifest.secrets ?? []) if ((await this.packSecrets(pack).get(n)) !== undefined) names.push(n);
    this.send({ type: "secrets", workspaceId, packId: pack.manifest.id, names });
  }

  private async openChat(harness: string, workspaceId: string | undefined, chatId: string, resume?: string, worktree?: string, fork?: true, branch?: string, fromTerm?: string, origin?: "phone", answer?: SetupAnswer, phone?: { model?: string; effort?: string }, fresh?: { base?: string; label?: string }): Promise<{ setupFailed: string } | void> {
    const w = this.requireWorkspace(workspaceId);
    const { ws } = w;
    if (w.loading) await w.loading;
    // 일반 채팅인지는 화면이 아니라 폴더 경로로 정한다(그 폴더를 직접 열어도 대화 전용).
    const chatOnly = ws.dir === this.chatDir();
    if (chatOnly && worktree) throw new Error("일반 채팅에서는 worktree를 쓸 수 없습니다");
    // worktree 채팅은 저장소의 별도 작업 폴더에서 돌아 다른 채팅의 변경과 섞이지 않는다.
    if (worktree && !this.deps.worktreeRoot) throw new Error("worktree 폴더가 정해지지 않아 worktree 채팅을 열 수 없습니다");
    const wt = worktree ? await ensureWorktree(ws.dir, this.deps.worktreeRoot!, worktree, branch, fresh) : undefined;
    const cwd = wt?.cwd ?? ws.dir;
    // 폰 요청으로는 맥에서 준비 명령이 시작되지 않는다. 열려 있던 채팅을 닫기 전에 거절한다.
    if (wt && origin === "phone") {
      const { setup, error } = await this.setups.get(ws.dir);
      if (error || (setup && !(await isPrepared(ws.dir, cwd, setup)))) throw new PhoneRefusal("이 worktree는 아직 준비되지 않았습니다. 맥에서 준비해 주세요");
    }
    await this.closeChat(w.id, chatId);
    this.transcripts.delete(this.tkey(w.id, chatId));
    let lostSession = false;
    if (fromTerm !== undefined) {
      // 한 세션을 터미널과 채팅이 동시에 쓰지 않게, 터미널의 claude가 끝난 뒤에 잇는다.
      await this.termOpening.get(fromTerm);
      await this.terminals.closeAndWait(fromTerm);
      // 터미널에서 한마디도 하지 않았으면 이어 열 기록이 없다. 그대로 이으면 첫 메시지가 실패한다.
      if (resume && this.deps.history?.has && !(await this.deps.history.has(cwd, resume))) {
        resume = undefined;
        lostSession = true;
      }
    }

    if (wt) {
      // fromTerm의 터미널은 이미 닫았으므로 다시 열 때는 넘기지 않는다.
      const again = (next?: SetupAnswer) => this.openChat(harness, w.id, chatId, resume, worktree, fork, branch, undefined, undefined, next, phone);
      const failed = await this.prepareWorktree(w, chatId, worktree!, wt, origin, again, answer);
      if (failed === "cancelled") return;
      if (failed) return { setupFailed: failed.message };
    }

    const packs = chatOnly ? [] : [...w.packs].flatMap(([id, slot]) => (slot.pack ? [{ id, pack: slot.pack }] : []));
    const reasons: string[] = [];
    for (const { pack } of packs) {
      const exposure = await inspectMcpExposure(ws, pack.manifest.mcp);
      if (!exposure.ok) reasons.push(...exposure.reasons);
    }
    if (reasons.length) {
      this.send({ type: "chat.event", workspaceId: w.id, chatId, event: { type: "error", kind: "refused", message: reasons.join("\n") } });
      return;
    }

    const pools: Pool[] = [];
    let spend: SpendLedger | undefined;
    // 비밀값이 비어 있으면 MCP가 시작하자마자 죽어("Connection closed") 채팅까지 막으므로, 키를 넣기 전의 팩은 도구 없이 둔다.
    // 팩마다 게이트웨이를 따로 연다: 가드·승인 대기열·업스트림 비밀이 팩별이라 섞이면 안 된다.
    try {
      for (const { id, pack } of packs) {
        if (!pack.manifest.mcp || (await this.missingSecrets(pack)).length > 0) continue;
        spend ??= new SpendLedger(ws.settingsDir);
        const ledger = spend;
        // 큐의 execute가 게이트웨이를, 게이트웨이가 큐를 필요로 하는 순환은 클로저로 푼다.
        let gw: GatewayInfo | undefined;
        const guard = getGuard(pack.manifest.guard);
        const queue = new ApprovalQueue({
          guard,
          ws,
          weekSpentKrw: async () => ledger.weekTotal(),
          onChange: (approval) => this.send({ type: "approval.update", approval }),
          refresh: guard.refresh
            ? (req) => {
                if (!gw) throw new Error("게이트웨이가 닫혀 있습니다");
                return guard.refresh!(req, gw.read);
              }
            : undefined,
          // 제출 전에 기록한다: 기록 실패면 주문하지 않고, 제출이 실패해도 예약분은 남겨 한도를 보수적으로 센다.
          reserve: (req) => ledger.record(req.amountKrw),
          execute: async (req) => {
            if (!gw) throw new Error("게이트웨이가 닫혀 있습니다");
            return gw.commitExec(req);
          },
        });
        gw = await this.deps.startGateway({ mcp: pack.manifest.mcp, secrets: this.packSecrets(pack), queue, toRequest: this.deps.toRequest ?? guard.toRequest });
        pools.push({ packId: id, gateway: gw, queue });
      }
    } catch (e) {
      // 일부 팩의 게이트웨이만 열린 채로 남기지 않는다.
      for (const p of pools) await p.gateway.close().catch(() => {});
      throw e;
    }

    // 첫 게이트웨이는 옛 이름("gateway")을, 나머지는 팩 id를 붙인 이름을 쓴다.
    const access = pools.map((p, n) => ({ name: n === 0 ? "gateway" : `gateway-${p.packId}`, url: p.gateway.url, headers: p.gateway.headers, allowedTools: p.gateway.allowedTools }));
    const options = {
      harness,
      cwd,
      mcp: mergeMcp(packs),
      ...(this.deps.userMcp ? { userMcp: this.deps.userMcp.selected() } : {}),
      ...(this.deps.sharedSkills?.plugin() ? { sharedSkills: this.deps.sharedSkills.plugin() } : {}),
      gateway: access[0] && { url: access[0].url, headers: access[0].headers, allowedTools: access[0].allowedTools },
      ...(access.length > 1 ? { gateways: access.slice(1) } : {}),
      ...(chatOnly ? { chatOnly } : {}),
      // 고른 가지로 만든 worktree는 남의 가지일 수 있어 그 안의 .claude 훅·설정을 읽지 않는다. 만들 때 남긴 표시로 정하므로 다시 열 때도 같다.
      ...(wt && !wt.trusted ? { untrusted: true as const } : {}),
      ...(this.deps.limits ? { costs: this.deps.limits.sessions } : {}),
    };
    const db = harness === "claude" && !chatOnly && !(wt && !wt.trusted) ? await this.chatDb(w.id) : undefined;
    if (db) Object.assign(options, { db: db.session() });
    const session = this.deps.harness.open({
      ...options,
      askPermission: (req) => this.askPermission(w.id, chatId, req),
      ...(resume ? { resume } : {}),
      ...(fork ? { fork } : {}),
    });
    // 이어 연 세션은 처음 열 때 이미 안내문을 받았다.
    const opened: Chat = { session, options, cwd, pools, spend, busy: false, instructed: !!resume || chatOnly, harness, settings: {}, ...(db ? { db } : {}), ...(resume ? { sessionId: resume } : {}) };
    w.chats.set(chatId, opened);
    this.waits.delete(this.tkey(w.id, chatId));
    this.openedAt.set(this.tkey(w.id, chatId), Date.now());
    if (resume) {
      const past = await this.deps.history?.read(cwd, resume, MAKER_INSTRUCTION);
      if (past) this.send({ type: "chat.transcript", workspaceId: w.id, chatId, items: past.items });
    }
    const hasGoal = !!(await this.goals?.active(w.id, chatId));
    this.send({ type: "chat.ready", workspaceId: w.id, chatId, ...(wt ? { worktree: wt } : {}), ...(wt && !wt.trusted ? { untrusted: true as const } : {}), ...(hasGoal ? { hasGoal: true as const } : {}), ...(lostSession ? { fresh: true as const } : {}), ...(db ? { db: true as const } : {}) });
    // 폰이 연 채팅의 에이전트와 모델을 맥 화면은 모른다.
    if (phone) this.phoneSettings(w.id, chatId, opened, phone);
    const offered = await session.options?.();
    if (offered?.models.length) this.models.set(harness, offered.models);
    if (offered) this.permissionModes.set(harness, offered.permissionModes);
    if (offered) this.send({ type: "chat.options", workspaceId: w.id, chatId, ...offered });
  }

  /** 조회를 허용한 접속을 묶는 프로젝트 = 워크스페이스의 실제 폴더. */
  private project(workspaceId: string): string {
    return this.realDirs.get(workspaceId) ?? workspaceId;
  }

  /** 이 채팅에 DB 도구를 실을 것인가. 창 없는 호스트의 채팅과 허용한 접속이 없는 프로젝트에는 싣지 않는다. */
  private async chatDb(workspaceId: string): Promise<DbChat | undefined> {
    const { dbs, openDb } = this.deps;
    if (!dbs || this.deps.headless) return;
    const project = this.project(workspaceId);
    if (!(await this.dbAccess.allowed(project, dbs)).length) return;
    return new DbChat({ allowed: () => this.dbAccess.allowed(project, dbs), password: (id) => dbs.password(id) }, openDb);
  }

  /** 폰이 정한 설정을 적용한다. 권한 모드를 보내지 않으면 지금 것을 둔다(보낼 수 있는지는 command.ts가 정한다). */
  private phoneSettings(workspaceId: string, chatId: string, chat: Chat, s: ChatSettings): void {
    const permissionMode = s.permissionMode ?? chat.settings.permissionMode;
    chat.settings = { ...(s.model ? { model: s.model } : {}), ...(s.effort ? { effort: s.effort } : {}), ...(permissionMode ? { permissionMode } : {}) };
    if (Object.keys(chat.settings).length) chat.session.configure?.(chat.settings);
    this.send({ type: "chat.settings", workspaceId, chatId, harness: chat.harness, settings: chat.settings });
  }

  private async usageStats(days: number, signal: AbortSignal): Promise<void> {
    try {
      const { usageReader } = this.deps;
      if (!usageReader) throw new Error("사용량 분석을 쓸 수 없는 서버입니다");
      const [projects, goals] = await Promise.all([this.deps.projects?.list(), this.deps.goals?.all()]);
      let told = 0;
      const stats = await usageReader.read({
        days,
        projects: (projects ?? []).map((p) => p.path),
        worktreeRoot: this.deps.worktreeRoot,
        signal,
        onProgress: (done, total) => {
          if (Date.now() - told < 200) return;
          told = Date.now();
          this.send({ type: "usage.stats", days, progress: { done, total } });
        },
      });
      if (!signal.aborted) this.send({ type: "usage.stats", days, stats: { ...stats, goals: topGoals(goals ?? [], days, Date.now()) } });
    } catch (e) {
      if (!signal.aborted) this.send({ type: "usage.stats", days, error: e instanceof Error ? e.message : String(e) });
    }
  }

  /** 끝난 분업의 하위 작업 하나를 비교하거나 합친다. 합치는 길은 사용자가 보낸 squad.merge 하나뿐이다. */
  private async squadDiff(msg: Extract<ClientMsg, { type: "squad.compare" | "squad.merge" }>): Promise<void> {
    if (!this.squads || !this.deps.worktreeRoot) throw new Error("분업을 쓸 수 없는 서버입니다");
    const { squad, task } = await this.squads.finishedTask(msg.squadId, msg.taskId);
    const w = this.requireWorkspace(squad.workspaceId);
    const target = await worktreeTarget(w.ws.dir, this.deps.worktreeRoot, task.name);
    const squads = this.squads;
    const answer = await compareOrMerge(
      target,
      msg.type === "squad.merge" ? { seen: msg.seen, name: task.name, merged: task.merged, goalIn: (top) => this.goalIn(w, top), mark: (merged) => squads.markMerged(squad.id, task.id, merged) } : undefined,
    );
    this.send({ type: "squad.compare", workspaceId: w.id, squadId: squad.id, taskId: task.id, ...answer });
  }

  /** 저장된 준비를 마친 뒤에 채팅을 연다. 열지 말아야 하면 이유를 돌려준다. */
  private async prepareWorktree(
    w: OpenWorkspace & { id: string },
    chatId: string,
    name: string,
    wt: { cwd: string; branch: string; trusted: boolean },
    origin: "phone" | undefined,
    again: (answer?: SetupAnswer) => Promise<unknown>,
    answer?: SetupAnswer,
  ): Promise<{ message: string } | "cancelled" | undefined> {
    const key = this.tkey(w.id, chatId);
    const tell = (state: "ask" | "running" | "failed" | "skipped" | "done", message?: string, output?: string, ask?: SetupAsk) =>
      this.send({ type: "chat.setup", workspaceId: w.id, chatId, worktree: name, state, ...(message && { message }), ...(output && { output }), ...(ask && { ask }) });
    const abort = new AbortController();
    this.opening.set(key, abort);
    try {
      const { setup, error } = await this.setups.get(w.ws.dir);
      if (abort.signal.aborted) return "cancelled";
      if (!setup && !error) return;
      // 폰에서는 위에서 준비가 끝난 것만 통과시켰다. 그사이 바뀌었어도 실행하지 않고 묻지도 않는다.
      if (origin === "phone") return;
      let commit: string | undefined;
      // 직접 고른 가지는 남의 코드일 수 있다. 설치 명령이 그 가지의 스크립트를 돌리므로 먼저 묻는다.
      if (!wt.trusted) {
        if (!setup) return void tell("skipped", `직접 고른 가지라 준비를 실행하지 않았습니다. ${error}`);
        if (await isPrepared(w.ws.dir, wt.cwd, setup)) return;
        if (answer && !answer.allow) return void tell("skipped", "준비(파일 복사·명령)를 실행하지 않고 열었습니다");
        const top = (await exec(w.ws.dir, ["rev-parse", "--show-toplevel"])).trim();
        commit = await headOf(path.join(this.deps.worktreeRoot!, path.basename(top), name));
        const id = sha(JSON.stringify([wt.cwd, setup.command, setup.files, commit]));
        if (abort.signal.aborted) return "cancelled";
        // 승인은 화면에 보인 내용에만 유효하다. 그사이 명령·파일·커밋이 바뀌었으면 다시 묻는다.
        if (answer?.id !== id) {
          this.asks.set(key, { id, open: again });
          tell("ask", answer ? "승인한 뒤 내용이 바뀌었습니다. 다시 확인해 주세요" : undefined, undefined, { id, command: setup.command, files: setup.files, branch: wt.branch, commit });
          return { message: "직접 고른 가지라 준비를 실행할지 먼저 정해 주세요" };
        }
      }
      let result: { message: string; output: string } | undefined;
      if (error) result = { message: error, output: "" };
      else {
        let shown = 0;
        let later: ReturnType<typeof setTimeout> | undefined;
        let latest = { message: "", output: "" };
        const flush = () => {
          later = undefined;
          shown = Date.now();
          tell("running", latest.message, latest.output);
        };
        const done = await prepare({ source: w.ws.dir, cwd: wt.cwd, setup: setup!, commit, timeoutMs: this.deps.setupTimeoutMs }, abort.signal, (p) => {
          latest = { message: p.step === "copy" ? "파일 복사 중" : "준비 명령 실행 중", output: p.output };
          // 출력이 쏟아져도 화면에는 0.2초에 한 번만 보낸다.
          if (Date.now() - shown >= 200) flush();
          else later ??= setTimeout(flush, 200);
        });
        clearTimeout(later);
        if (abort.signal.aborted) return "cancelled";
        if (!done.ok) result = done;
        else tell("done");
      }
      if (!result) return;
      this.retries.set(key, () => again());
      tell("failed", result.message, result.output);
      return { message: result.message };
    } finally {
      if (this.opening.get(key) === abort) this.opening.delete(key);
    }
  }

  /** 열쇠가 prefix로 시작하는 준비를 취소한다. */
  private cancelOpening(prefix: string): void {
    for (const [key, abort] of this.opening) if (key.startsWith(prefix)) abort.abort();
    for (const map of [this.retries, this.asks]) for (const key of map.keys()) if (key.startsWith(prefix)) map.delete(key);
  }

  private async openTerm(msg: Extract<ClientMsg, { type: "term.open" }>): Promise<void> {
    const w = this.requireWorkspace(msg.workspaceId);
    const { agent } = msg;
    const session = agent?.session;
    // 세션 id는 기록 파일 경로에 들어가므로 agentCommand로 형식부터 확인한다(아니면 거부).
    if (agent) agentCommand(session, false, { settings: agent.settings });
    let run: Command | undefined;
    let cwd = w.ws.dir;
    if (msg.ssh !== undefined) run = sshCommand(msg.ssh, sshHosts(await this.sshConfig()));
    else if (agent && !this.terminals.has(msg.termId)) {
      if (w.loading) await w.loading;
      let untrusted = false;
      if (agent.chat) {
        if (!session) throw new Error("터미널로 볼 세션 id가 없습니다");
        // 일반 채팅은 파일·셸 도구가 없는 대화 전용이라 도구를 다 가진 터미널로 열지 않는다.
        if (w.ws.dir === this.chatDir()) throw new Error("일반 채팅은 터미널로 볼 수 없습니다");
        if (agent.chat.worktree) {
          if (!this.deps.worktreeRoot) throw new Error("worktree 폴더가 정해지지 않아 worktree 채팅을 열 수 없습니다");
          const wt = await ensureWorktree(w.ws.dir, this.deps.worktreeRoot, agent.chat.worktree);
          cwd = wt.cwd;
          untrusted = !wt.trusted;
        }
        await this.closeChat(w.id, agent.chat.chatId);
      }
      // 터미널은 팩 게이트웨이를 거치지 않는다. 사용자가 따로 등록한 같은 MCP로 승인 없이 commit 도구를 부르지 못하게, 채팅을 옮겨 왔거나 전체 허용이면 외부 MCP를 끈다.
      // 승인을 기다리는 팩(pack 없음)은 MCP가 있는지 모르므로 있다고 본다.
      const packMcp = [...w.packs.values()].some((s) => !s.pack || s.pack.manifest.mcp);
      const strictMcp = packMcp && (!!agent.chat || agent.settings?.permissionMode === "bypassPermissions");
      const started = session !== undefined && ((await this.deps.history?.has?.(cwd, session)) ?? false);
      run = agentCommand(session, started, { settings: agent.settings, strictMcp, untrusted });
    }
    const replay = this.terminals.open(msg.termId, w.id, cwd, msg.cols, msg.rows, run);
    if (replay) this.send({ type: "term.data", termId: msg.termId, data: replay, replay: true });
  }

  private async sendChat(w: { id: string } & OpenWorkspace, chatId: string, userText: string, images: ChatImage[] | undefined, origin?: "phone" | "schedule" | "goal", sendId?: string, /** 폰에서 온 말이 섞인 목표의 턴. */ remoteGoal?: boolean): Promise<TurnResult> {
    const chat = w.chats.get(chatId);
    if (!chat) throw new Error("채팅이 열려 있지 않습니다");
    if (chat.busy) throw new Error("이전 응답이 끝나지 않았습니다");
    // 화면은 이미 "응답 중"이므로 던지지 않고 그 채팅의 실패로 알려 끝낸다.
    if (overlaps(activeRewinds, chat.cwd)) {
      this.send({ type: "chat.event", workspaceId: w.id, chatId, event: { type: "error", kind: "failed", message: "이 폴더의 파일을 바꾸는 중입니다. 끝난 뒤에 다시 보내 주세요." } });
      return { reply: "", error: "failed" };
    }
    chat.busy = true;
    chat.busySince = Date.now();
    chat.rewindPreview = undefined;
    chat.interrupted = false;
    // 파일 시각이 조금 이르게 찍히는 것까지 이번 턴으로 본다.
    const startedAt = Date.now() - 1000;
    const turn = { cwd: chat.cwd };
    activeTurns.add(turn);
    const endDb = chat.db?.begin(origin === "phone" || !!remoteGoal);
    let end: Extract<ServerMsg, { type: "chat.event" }>["event"] | undefined;
    try {
      const packIds = [...w.packs].filter(([, s]) => s.pack).map(([k]) => k);
      // 일반 채팅(대화 전용)은 파일을 쓰지 못한다.
      const tools = this.deps.headless || w.ws.dir === this.chatDir() ? "" : toolInstruction(draftDir(chat.cwd, chatId), w.ws.settingsDir);
      const intro = chat.instructed ? "" : MAKER_INSTRUCTION + tools + (packIds.length ? packInstruction(packIds, chat.cwd === w.ws.dir ? "" : w.ws.dir) : "");
      // 맥에서 보낸 글은 화면이 이미 그렸으니 hub(폰)에만 알리고, 폰에서 온 글·예약 실행은 맥 화면에도 알린다.
      const user = { type: "chat.user", workspaceId: w.id, chatId, text: userText } as const;
      if (origin === "phone") this.send({ ...user, from: "phone", ...(sendId ? { sendId } : {}), ...(images?.length ? { images } : {}) });
      else if (origin === "schedule" || origin === "goal") this.send(user);
      else this.observe({ ...user, ...(images?.length ? { images } : {}) });
      let reply = "";
      const result: TurnResult = { reply: "" };
      // `#`로 고른 테이블의 구조. 맥에서 직접 보낸 글에만 붙인다.
      const tables = origin === undefined ? ((await chat.db?.mention(userText).catch(() => "")) ?? "") : "";
      // 읽는 사이에 멈췄거나 닫았으면 보내지 않고 턴을 끝낸다.
      if (chat.interrupted || w.chats.get(chatId) !== chat) {
        if (w.chats.get(chatId) === chat) this.send({ type: "chat.event", workspaceId: w.id, chatId, event: { type: "done" } });
        return result;
      }
      const text = intro + withMentions(userText, tables);
      chat.instructed = true;
      for await (const event of chat.session.send(text, images)) {
        if (event.type === "text") reply += event.text;
        if (event.type === "done" || event.type === "error") result.costUsd = event.costUsd;
        if (event.type === "done" || event.type === "error") chat.costUsd = (chat.costUsd ?? 0) + (event.costUsd ?? 0);
        if (event.type === "error") result.error = event.kind;
        if ((event.type === "done" || event.type === "error") && event.sessionId) chat.sessionId = event.sessionId;
        // 끝 이벤트는 busy를 푼 뒤에 보낸다. 받자마자 다음 글을 보내는 화면(대기열)이 거절당하지 않게.
        if (event.type === "done" || event.type === "error") end = event;
        else this.send({ type: "chat.event", workspaceId: w.id, chatId, event });
      }
      for (const m of parseMarkers(reply)) this.send({ type: "maker.suggest", skill: m.skillSuggest, pack: m.packDraft });
      result.reply = reply;
      if (ranWithoutCost(result.costUsd, result.error)) result.costUnknown = true;
      if (origin !== "goal") await this.goals?.observed(w.id, chatId, reply);
      // 실패하거나 멈춘 응답의 초안은 넣지 않는다.
      if (!this.deps.headless && w.ws.dir !== this.chatDir() && !result.error && !chat.interrupted) await this.oneByOne(() => this.collectTool(w.id, chatId, chat.cwd, startedAt));
      return result;
    } finally {
      endDb?.();
      chat.busy = false;
      activeTurns.delete(turn);
      // 그사이 닫은 채팅에 보내면 화면에 탭이 되살아난다.
      if (end && w.chats.get(chatId) === chat) this.send({ type: "chat.event", workspaceId: w.id, chatId, event: end });
    }
  }

  /** 두 응답이 함께 끝나도 같은 pack.json을 서로 덮어쓰지 않게 도구는 하나씩 넣는다. */
  private placing: Promise<unknown> = Promise.resolve();
  private oneByOne<T>(job: () => Promise<T>): Promise<T> {
    const run = this.placing.then(job);
    this.placing = run.catch(() => {});
    return run;
  }

  /** 이번 응답에서 만든 도구 초안이 있으면 직접 만든 팩에 넣는다. 둘 이상이면 사용자에게 고르게 한다. */
  private async collectTool(workspaceId: string, chatId: string, cwd: string, since: number): Promise<void> {
    try {
      const draft = await readDraft(cwd, draftRel(chatId), since);
      if (!draft) return;
      const { ws } = this.requireWorkspace(workspaceId);
      const mine = await this.ownPackIds(ws);
      if (mine.length < 2) return await this.addTool(workspaceId, draft, mine[0]);
      const id = await parkDraft(ws, draft);
      await this.setPendingIds(ws, [...(await this.pendingIds(ws)), id]);
      await this.sendPending(workspaceId, ws);
      await this.sendChoose(workspaceId, ws, id, draft.tool.title, mine);
    } catch (e) {
      await discardDraft(cwd, chatId);
      this.send({ type: "error", message: e instanceof Error ? e.message : String(e) });
    }
  }

  private async sendChoose(workspaceId: string, ws: Workspace, draftId: string, title: string, mine: string[]): Promise<void> {
    const packs = await Promise.all(mine.map(async (id) => ({ id, name: (await readWorkspacePack(ws, id).catch(() => null))?.manifest.name ?? id })));
    this.send({ type: "tool.choose", workspaceId, draftId, title, packs });
  }

  /**
   * 팩을 고르지 않아 남은 도구. 앱이 옮겨 둔 것만 인정하도록 목록은 워크스페이스 밖(TrustStore)에 둔다:
   * 저장소에 딸려 온 .gaon/pending 폴더는 보이지 않는다.
   */
  private async pendingIds(ws: Workspace): Promise<string[]> {
    const saved = await this.trust.get(`pending::${ws.dir}`);
    return saved ? (JSON.parse(saved) as string[]) : [];
  }

  private setPendingIds(ws: Workspace, ids: string[]): Promise<void> {
    return this.trust.set(`pending::${ws.dir}`, JSON.stringify(ids));
  }

  /** 기록에 있고 지금도 읽히는 도구. */
  private async pendingDraft(ws: Workspace, draftId: unknown): Promise<ToolDraft> {
    const draft = typeof draftId === "string" && (await this.pendingIds(ws)).includes(draftId) ? await readDraft(ws.dir, pendingRel(draftId)) : null;
    if (!draft) throw new Error("넣기를 기다리는 도구가 없습니다");
    return draft;
  }

  private async sendPending(workspaceId: string, ws: Workspace): Promise<void> {
    const items: { id: string; title: string }[] = [];
    for (const id of await this.pendingIds(ws)) {
      const draft = await readDraft(ws.dir, pendingRel(id)).catch(() => null);
      if (draft) items.push({ id, title: draft.tool.title });
    }
    this.send({ type: "tool.pending", workspaceId, items });
  }

  /** 대기 도구를 packId에 넣는다. 실패하면 남겨 두어 다른 팩을 고를 수 있다. */
  private async placePending(workspaceId: string, ws: Workspace, draftId: string, draft: ToolDraft, packId?: string): Promise<void> {
    await this.addTool(workspaceId, draft, packId);
    await this.setPendingIds(ws, (await this.pendingIds(ws)).filter((x) => x !== draftId));
    await this.sendPending(workspaceId, ws);
  }

  /** 사용자가 직접 만든 팩(id가 my-로 시작). */
  private async ownPackIds(ws: Workspace): Promise<string[]> {
    return (await listPackIds(ws)).filter((id) => id.startsWith("my-"));
  }

  /** packId가 없으면 "<폴더 이름> 도구" 팩을 새로 만든다. 새 팩은 신뢰 기록이 없어 reloadPack이 승인을 묻는다. */
  private async addTool(workspaceId: string, draft: ToolDraft, packId?: string): Promise<void> {
    const w = this.workspaces.get(workspaceId)!;
    const placed = await placeTool(w.ws, draft, packId ?? (await this.newPackId(w.ws)), `${path.basename(w.ws.dir)} 도구`);
    this.send({ type: "tool.added", workspaceId, packId: placed.packId, ...(placed.tabId ? { tabId: placed.tabId } : {}) });
    await this.reloadPack(workspaceId, w, placed.packId);
    await this.watch(workspaceId, w, placed.packId);
  }

  /** id는 비밀값 네임스페이스라 다른 팩과 겹치지 않게 시각으로 만든다. 같은 밀리초에 두 번 만들어도 겹치지 않는다. */
  private async newPackId(ws: Workspace): Promise<string> {
    const taken = new Set([...(await listPackIds(ws)), ...this.deps.packs.map((p) => p.manifest.id)]);
    let n = Date.now();
    while (taken.has(`my-${n.toString(36)}`)) n++;
    return `my-${n.toString(36)}`;
  }

  /** 승인된 팩의 새 스킬을 넣고, 이미 열린 채팅이 있으면 알린다. 감시와 겹쳐 불려도 한 번씩 돈다. */
  private installing: Promise<unknown> = Promise.resolve();
  private async addSkills(workspaceId: string, w: OpenWorkspace, packId: string): Promise<void> {
    const run = this.installing.then(async () => this.tellSkills(workspaceId, w, packId, await installSkills(w.ws, packId)));
    this.installing = run.catch(() => {});
    await run;
  }

  private tellSkills(workspaceId: string, w: OpenWorkspace, packId: string, skills: string[]): void {
    if (!skills.length || !w.chats.size) return;
    const chats = [...w.chats.values()];
    const codex = chats.some((c) => c.harness === "codex");
    // worktree에 자체 .claude/skills가 있으면 Claude는 워크스페이스의 스킬을 읽지 않는다.
    const worktree = chats.some((c) => c.cwd !== w.ws.dir);
    this.send({ type: "tool.added", workspaceId, packId, skills, ...(codex ? { codex: true as const } : {}), ...(worktree ? { worktree: true as const } : {}) });
  }

  /** 파일 되돌리기. 하는 동안 이 채팅과 같은 폴더의 전송을 막는다. 거절 사유는 던진다. */
  /** 이 폴더에서 목표가 진행 중인가. 목표는 턴 사이(비서가 판단 중)에도 곧 파일을 고친다. */
  private async goalIn(w: { id: string } & OpenWorkspace, dir: string): Promise<boolean> {
    for (const g of (await this.goals?.list(w.id)) ?? []) {
      if (!["running", "deciding", "waiting-user"].includes(g.status)) continue;
      const cwd = w.chats.get(g.chatId)?.cwd;
      if (cwd === undefined || overlaps(new Set([{ cwd }]), dir)) return true;
    }
    return false;
  }

  /** 되돌리기와 같은 조건: 같은 폴더에서 누가 파일을 고치는 동안에는 버리지 않고, 버리는 동안에는 전송을 막는다. */
  private async discard(w: { id: string } & OpenWorkspace, want: { path: string; hunk: number; rev: string }): Promise<void> {
    const top = await gitRoot(w.ws.dir);
    if (overlaps(activeTurns, top)) throw new Error("이 폴더의 채팅이 응답 중입니다. 끝난 뒤에 버려 주세요");
    if (overlaps(activeRewinds, top)) throw new Error("이 폴더의 파일을 바꾸는 중입니다. 잠시 뒤에 다시 눌러 주세요");
    const lock = { cwd: top };
    activeRewinds.add(lock);
    try {
      if (await this.goalIn(w, top)) throw new Error("이 폴더에서 목표가 진행 중입니다. 목표를 멈춘 뒤에 버려 주세요");
      await discardHunk(w.ws.dir, want);
    } finally {
      activeRewinds.delete(lock);
    }
  }

  private async rewind(w: { id: string } & OpenWorkspace, chatId: string, uuid: string, apply: boolean): Promise<RewindView> {
    const chat = w.chats.get(chatId);
    // 터미널로 보는 동안에는 서버에 채팅이 없다.
    if (!chat) throw new Error("채팅이 열려 있지 않습니다. 터미널로 보는 중이면 채팅으로 바꾼 뒤에 되돌릴 수 있습니다");
    if (!chat.session.rewind) throw new Error(w.ws.dir === this.chatDir() ? "파일을 고치지 않는 채팅이라 되돌릴 것이 없습니다" : "파일 되돌리기는 Claude 채팅에서만 됩니다");
    if (chat.busy) throw new Error("응답이 끝난 뒤에 되돌릴 수 있습니다");
    if (overlaps(activeTurns, chat.cwd)) throw new Error("같은 폴더의 다른 채팅이 응답 중입니다. 끝난 뒤에 되돌려 주세요");
    if (overlaps(activeRewinds, chat.cwd)) throw new Error("이 폴더의 파일을 이미 되돌리는 중입니다");
    const shown = chat.rewindPreview;
    chat.rewindPreview = undefined;
    chat.busy = true;
    const lock = { cwd: chat.cwd };
    activeRewinds.add(lock);
    try {
      if (await this.goalIn(w, chat.cwd)) throw new Error("이 폴더에서 목표가 진행 중입니다. 목표를 멈춘 뒤에 되돌려 주세요");
      const preview = await chat.session.rewind(uuid, true);
      if (!preview.canRewind) return { state: "error", message: rewindError(preview.error) };
      const files = preview.filesChanged ?? [];
      if (touchesActive(files)) throw new Error("바뀔 파일이 응답 중인 다른 채팅의 폴더에 있습니다. 끝난 뒤에 되돌려 주세요");
      const now = await fingerprint(preview);
      const confirmed = apply && shown?.uuid === uuid && shown.fingerprint === now;
      if (!confirmed) {
        chat.rewindPreview = { uuid, fingerprint: now };
        return {
          state: "preview",
          files: files.map((f) => displayPath(chat.cwd, f)),
          insertions: preview.insertions ?? 0,
          deletions: preview.deletions ?? 0,
          ...(apply && shown?.uuid === uuid ? { changed: true as const } : {}),
          ...(this.terminals.usesDir(chat.cwd) ? { terminal: true as const } : {}),
        };
      }
      // 하나도 되돌리지 못하면 CLI는 canRewind false가 아니라 예외를 던지기도 한다.
      const done = await chat.session.rewind(uuid, false).catch((e) => ({ canRewind: false, error: e instanceof Error ? e.message : String(e), skippedLinks: 0 }));
      if (!done.canRewind) return { state: "error", message: rewindError(done.error) };
      // CLI는 건너뛴 링크만 센다. 읽기 전용 등으로 못 되돌린 파일은 성공처럼 보이므로, 다시 미리 봐서 남은 것을 찾는다.
      const left = await chat.session.rewind(uuid, true).then(
        (r) => (r.canRewind ? (r.filesChanged ?? []) : undefined),
        () => undefined,
      );
      const skipped = Math.max(done.skippedLinks ?? 0, left?.length ?? 0);
      return {
        state: "done",
        skipped,
        ...(left?.length ? { files: left.map((f) => displayPath(chat.cwd, f)) } : {}),
        ...(skipped > 0 && skipped >= files.length ? { none: true as const } : {}),
        ...(left ? {} : { unchecked: true as const }),
      };
    } finally {
      chat.busy = false;
      activeRewinds.delete(lock);
    }
  }

  /** 디스크에 있는 스킬의 지금 내용을 승인으로 기록한다. 저장한 직후 읽어 파싱된 값으로 지문을 만든다(저장 전후 줄바꿈 차이를 피한다). */
  private async approveSkill(ws: Workspace, name: string, shownFingerprint?: string): Promise<void> {
    const found = (await listSkills(ws)).filter((s) => s.name === name);
    if (found.length === 0) throw new Error(`없는 스킬: ${name}`);
    // 같은 name을 선언한 SKILL.md가 둘이면 어느 쪽을 승인하는지 알 수 없다.
    if (found.length > 1) throw new Error(`같은 이름의 스킬이 여러 개라 승인할 수 없습니다: ${name}`);
    const fingerprint = skillFingerprint(found[0]!);
    // 사용자가 본 내용과 지금 디스크 내용이 다르면(승인 직전에 바뀜) 승인하지 않는다.
    if (shownFingerprint !== undefined && shownFingerprint !== fingerprint) throw new Error(`스킬 '${name}'이 확인한 뒤 바뀌었습니다. 다시 확인해 주세요.`);
    await this.trust.set(this.skillKey(ws.dir, name), fingerprint);
  }

  /** 열린 워크스페이스에서 schedule이 지금(분 단위)과 맞는 스킬마다 새 채팅을 열어 본문을 보낸다. 앱이 켜져 있을 때만 돈다. */
  async scheduleTick(now: Date): Promise<void> {
    const minute = Math.floor(now.getTime() / 60_000);
    const harness = this.harnessId ?? this.deps.harness.list().find((h) => h.installed)?.id;
    if (!harness) return;
    const runs: Promise<void>[] = [];
    for (const [id, open] of this.workspaces) {
      const w = { id, ...open };
      for (const skill of await listSkills(w.ws)) {
        const key = `${w.id}\0${skill.name}\0${minute}`;
        if (!skill.schedule || !cronMatches(skill.schedule, now) || this.scheduled.has(key)) continue;
        // 저장소가 들고 온 SKILL.md가 열기만 해도 에이전트를 돌리지 못하게, 사용자가 승인한 내용과 지문이 같을 때만 돈다.
        const fingerprint = skillFingerprint(skill);
        if ((await this.trust.get(this.skillKey(w.ws.dir, skill.name))) !== fingerprint) {
          if (!this.skillNotified.has(fingerprint)) {
            this.skillNotified.add(fingerprint);
            this.send({ type: "error", message: `예약 스킬 '${skill.name}'은 승인되지 않아 실행하지 않았습니다. 앱에서 저장한 스킬만 예약 실행되며, 디스크에서 만들거나 바뀐 스킬은 승인이 필요합니다.` });
          }
          continue;
        }
        this.scheduled.add(key);
        const chatId = `sched-${skill.name}-${now.getTime().toString(36)}`;
        runs.push(
          (async () => {
            await this.openChat(harness, w.id, chatId);
            if (!w.chats.has(chatId)) return; // 팩 MCP 노출 검사에 걸려 열리지 않았다(이유는 openChat이 보냈다).
            await this.sendChat(w, chatId, `⏰ 예약 실행: ${skill.name}\n\n${skillPrompt(skill)}`, undefined, "schedule");
          })().catch((e: Error) => this.send({ type: "error", message: `예약 실행 실패(${skill.name}): ${e.message}` })),
        );
      }
    }
    // 지난 분의 기록은 더 쓸 일이 없다.
    for (const k of this.scheduled) if (!k.endsWith(`\0${minute}`)) this.scheduled.delete(k);
    await Promise.all(runs);
  }

  /** 마지막 사용자 글 뒤에 온 답. 목표를 시작할 때 비서에게 맥락으로 준다. */
  /** 분업이 하위 작업마다 worktree 채팅을 열고 목표를 돌리는 방법. */
  private squadHost(): import("./goal/squad").SquadHost {
    const goals = () => {
      if (!this.goals) throw new Error("목표 모드를 쓸 수 없는 서버입니다");
      return this.goals;
    };
    return {
      checkBudget: async (amount) => {
        const refused = await this.deps.limits?.budgetRefusal((await this.deps.goals?.all()) ?? [], amount);
        if (refused) throw new LimitError(refused);
      },
      checkStart: (squad, maxUsd, ahead) =>
        goals().precheck({ text: squad.text, maxUsd }, ahead.map((t) => ({ workspaceId: squad.workspaceId, chatId: squadChat(squad, t), maxUsd }))),
      openTask: async (squad, task) => {
        const chatId = squadChat(squad, task);
        // 준비를 물은 채팅은 답한 뒤에 열려 있다. 다시 열면 또 묻게 되므로 그대로 쓴다.
        const ready = this.workspaces.get(squad.workspaceId)?.chats.get(chatId);
        if (ready) return { chatId, cwd: ready.cwd };
        const opened = await this.openChat("claude", squad.workspaceId, chatId, undefined, task.name);
        if (opened) throw new SetupFailed(opened.setupFailed);
        const chat = this.workspaces.get(squad.workspaceId)?.chats.get(chatId);
        if (!chat) throw new Error("하위 작업 채팅을 열지 못했습니다");
        return { chatId, cwd: chat.cwd };
      },
      startGoal: (squad, task, at, maxUsd) => goals().start({ text: task.text, workspaceId: squad.workspaceId, chatId: at.chatId, cwd: at.cwd, maxUsd, autonomy: squad.autonomy, verify: squad.verify, lastReply: "" }),
      resumeGoal: async (goal, task) => {
        let chat = this.workspaces.get(goal.workspaceId)?.chats.get(goal.chatId);
        // 화면이 아직 다시 열지 않았으면 같은 worktree로 연다(세션은 새로 시작한다).
        if (!chat) {
          const opened = await this.openChat("claude", goal.workspaceId, goal.chatId, undefined, task.name);
          if (opened) throw new SetupFailed(opened.setupFailed);
          chat = this.workspaces.get(goal.workspaceId)?.chats.get(goal.chatId);
        }
        if (!chat) throw new Error("하위 작업 채팅을 열지 못했습니다");
        if (chat.busy) throw new Error("응답이 끝난 뒤에 재개해 주세요");
        await goals().resume(goal.id, this.lastReply(goal.workspaceId, goal.chatId));
      },
      pauseGoal: (id) => goals().pause(id, USER_PAUSE.squad),
      stopGoal: async (id) => {
        const goal = await goals().find(id);
        const running = goal.status === "running" || goal.status === "waiting-user";
        await goals().stop(id);
        const chat = running ? this.workspaces.get(goal.workspaceId)?.chats.get(goal.chatId) : undefined;
        chat?.db?.reader.stopAll();
        await chat?.session.interrupt();
      },
      goal: (id) => goals().find(id).catch(() => undefined),
      takenNames: async (workspaceId) => {
        const w = this.requireWorkspace(workspaceId);
        return this.deps.worktreeRoot ? (await listWorktrees(w.ws.dir, this.deps.worktreeRoot)).map((x) => x.name) : [];
      },
      cancelOpen: (squad, task) => this.opening.get(this.tkey(squad.workspaceId, squadChat(squad, task)))?.abort(),
      takenBranches: async (workspaceId) => {
        const w = this.requireWorkspace(workspaceId);
        return (await exec(w.ws.dir, ["for-each-ref", "--format=%(refname)", "refs/heads/gaon/"])).split("\n").flatMap((ref) => (ref ? [ref.slice("refs/heads/gaon/".length)] : []));
      },
      diffStat: changeSummary,
      changed: (squad) => this.send({ type: "squad.update", squad }),
      usage: async () => (await this.deps.usage?.()) ?? null,
      spent: (usd) => void this.deps.limits?.spend(usd),
      spentUnknown: (id, maxUsd) => void this.deps.limits?.unknown(id, maxUsd),
    };
  }

  /** 비서 대화에서 누른 목표의 채팅을 이 창에 연다. */
  private async showGoalChat(goalId: string): Promise<void> {
    const host = this.deps.host;
    if (!host || !this.screen) throw new Error("비서가 돌린 채팅을 열 수 없는 서버입니다");
    const { dir, chatId } = await host.openGoal(goalId);
    // 폴더를 열면 호스트 채팅이 함께 보인다.
    if (this.screen.idFor(dir) === undefined) await this.dispatch({ type: "workspace.open", dir });
    else host.show(dir, this.screen);
    const workspaceId = this.screen.idFor(dir);
    if (workspaceId !== undefined) this.send({ type: "chief.chat", workspaceId, chatId });
  }

  /** 한도가 풀려 저절로 재개한다. 분업의 하위 작업은 분업 재개와 같은 길(닫힌 채팅 다시 열기)을 쓴다. */
  private async resumeAfterLimit(goalId: string): Promise<void> {
    const goal = await this.goals!.find(goalId);
    const squad = (await this.squads?.list(goal.workspaceId))?.find((s) => s.tasks.some((t) => t.goalId === goalId));
    if (!squad) return this.controlGoal(goalId, "resume");
    if (squad.status !== "running") throw new Error("분업이 멈춰 있습니다");
    await this.squadHost().resumeGoal(goal, squad.tasks.find((t) => t.goalId === goalId)!);
  }

  /** 목표의 일시정지·재개·중단. 화면의 단추와 비서의 명령이 같은 길을 쓴다. 못 하면 던진다. */
  async controlGoal(goalId: string, action: "pause" | "resume" | "stop"): Promise<void> {
    if (!this.goals) return;
    // 다른 창이 돌리는 목표는 그 창이 멈춰야 루프와 턴이 함께 선다.
    const other = action !== "resume" && !this.goals.drives(goalId) ? this.deps.hub?.goalDriver(goalId, this.hubId) : undefined;
    if (other) return other.controlGoal!(goalId, action as "pause" | "stop");
    if (action === "pause") return this.goals.pause(goalId, USER_PAUSE.pause);
    const goal = await this.goals.find(goalId);
    const chat = () => this.workspaces.get(goal.workspaceId)?.chats.get(goal.chatId);
    if (action === "resume") {
      const open = chat();
      if (!open) throw new Error("목표의 채팅을 먼저 열어 주세요");
      if (open.busy || this.stages.busy(goal.id)) throw new Error("응답이 끝난 뒤에 재개해 주세요");
      return this.goals.resume(goal.id, this.lastReply(goal.workspaceId, goal.chatId));
    }
    // 일시정지한 뒤에도 이 목표가 시킨 턴은 돌고 있을 수 있다.
    const running = goal.status === "running" || goal.status === "waiting-user" || this.goals.inTurn(goal.id);
    await this.goals.stop(goal.id);
    if (!running) return;
    chat()?.db?.reader.stopAll();
    // 멈춘 턴이 기다리던 권한은 거절한다.
    for (const [id, p] of this.permissions) {
      if (p.workspaceId !== goal.workspaceId || p.chatId !== goal.chatId) continue;
      this.settle(id, { allow: false });
    }
    if (goal.relay) await this.stages.close(goal.id);
    else await chat()?.session.interrupt();
  }

  /** 호스트: 폴더의 새 Claude 채팅을 열고 목표를 시작한다. worktree를 주면 그 이름의 새 worktree에서 한다. 막히면 채팅도 worktree도 남기지 않고 던진다. */
  async hostStart(dir: string, chatId: string, start: GoalStart, worktree?: string): Promise<Goal> {
    if (!this.goals) throw new Error("목표 모드를 쓸 수 없는 서버입니다");
    const ws = await openWorkspace(dir);
    if (ws.dir !== dir || ws.dir === this.chatDir()) throw new Error("이 폴더에서는 목표를 시작할 수 없습니다");
    await this.addWorkspace(ws);
    // 상한에 막힐 목표로 worktree를 만들고 준비 명령까지 돌리지 않는다. 시작할 때 다시 확인한다.
    if (worktree) await this.goals.precheck(start);
    try {
      const opened = await this.openChat("claude", ws.dir, chatId, undefined, worktree);
      if (opened) throw new SetupFailed(`worktree 준비에 실패했습니다: ${opened.setupFailed}`);
      const chat = this.workspaces.get(ws.dir)?.chats.get(chatId);
      if (!chat) throw new Error("채팅을 열지 못했습니다");
      this.askFirst(chat);
      return await this.goals.start({ ...start, workspaceId: ws.dir, chatId, cwd: chat.cwd, lastReply: "" });
    } catch (e) {
      await this.closeChat(ws.dir, chatId);
      if (worktree) await this.dropWorktree(ws.dir, worktree);
      throw e;
    }
  }

  /** 시작하지 못한 목표의 worktree와 빈 가지를 치운다. 변경이나 새 커밋이 있으면 git이 거절해 남는다. */
  private async dropWorktree(dir: string, name: string): Promise<void> {
    try {
      // 만들기 전에 막혔다(git 저장소가 아님 등).
      if (!(await listWorktrees(dir, this.deps.worktreeRoot!)).some((x) => x.name === name)) return;
      await removeWorktree(dir, this.deps.worktreeRoot!, name);
      await exec(dir, ["branch", "-d", `gaon/${name}`]);
    } catch (e) {
      console.error("시작하지 못한 목표의 worktree를 치우지 못했습니다:", e);
    }
  }

  /** 호스트: 지난 채팅을 다시 연다. 목록에 없는 폴더는 열지 않는다. worktree가 없어졌으면 새로 만들지 않고 던진다(다른 내용에서 이어 가지 않게). */
  async hostOpen(dir: string, chatId: string, sessionId?: string, worktree?: string): Promise<void> {
    const listed = (await this.deps.projects?.list())?.find((p) => p.path === dir);
    if (!listed) throw new Error("목록에 없는 프로젝트의 채팅입니다");
    await this.deps.projects!.resolve(listed.id);
    const ws = await openWorkspace(dir);
    if (ws.dir !== dir || ws.dir === this.chatDir()) throw new Error("이 폴더의 채팅은 열 수 없습니다");
    if (worktree && !this.deps.worktreeRoot) throw new Error("worktree 폴더가 정해지지 않았습니다");
    const cwd = worktree ? await worktreeCwd(ws.dir, this.deps.worktreeRoot!, worktree) : ws.dir;
    await this.addWorkspace(ws);
    const lost = !!sessionId && !!this.deps.history?.has && !(await this.deps.history.has(cwd, sessionId));
    const opened = await this.openChat("claude", ws.dir, chatId, lost ? undefined : sessionId, worktree);
    if (opened) throw new SetupFailed(opened.setupFailed);
    const chat = this.workspaces.get(ws.dir)?.chats.get(chatId);
    if (chat) this.askFirst(chat);
  }

  /** 시작 권한 모드를 비워 두지 않는다(설정의 defaultMode에 맡기지 않는다). 바꾸는 것은 사용자가 그 채팅에서 한다. */
  private askFirst(chat: Chat): void {
    chat.session.configure?.({ permissionMode: "default" });
  }

  /** 호스트 채팅의 지금 상태. 없으면 undefined. */
  hostChat(workspaceId: string, chatId: string): PhoneChat | undefined {
    return this.phoneSnapshot().find((w) => w.workspaceId === workspaceId)?.chats.find((c) => c.chatId === chatId);
  }

  hostSnapshot(): PhoneWorkspace[] {
    return this.phoneSnapshot();
  }

  hasPermission(id: string): boolean {
    return this.permissions.has(id);
  }

  findGoal(id: string): Promise<Goal | undefined> {
    return this.goals?.find(id).catch(() => undefined) ?? Promise.resolve(undefined);
  }

  private async sendLimits(): Promise<void> {
    const limits = this.deps.limits;
    if (!limits) return;
    const settings = await limits.settings();
    const spent = await limits.spentToday().then(
      (spentUsd) => ({ spentUsd }),
      (e: Error) => ({ error: e.message }),
    );
    const left = await limits.leftToday((await this.deps.goals?.all()) ?? []).then(
      (leftUsd) => ({ leftUsd }),
      () => ({}), // 장부를 못 읽으면 spent 쪽의 error가 알린다.
    );
    this.send({ type: "limits", ...settings, ...spent, ...left });
  }

  /** 이 워크스페이스의 이어달리기 목표와 그 회차가 맞는지 본다. */
  private async stageGoal(workspaceId: string, goalId: unknown, run: unknown): Promise<Goal> {
    const goal = typeof goalId === "string" ? await this.goals?.find(goalId).catch(() => undefined) : undefined;
    if (!goal?.relay || goal.workspaceId !== workspaceId || !Number.isInteger(run) || !goal.relay.runs[run as number]) throw new Error("없는 단계입니다");
    return goal;
  }

  /** 채팅 기록에서 도구 하나의 입력과 결과. */
  toolAnswer(workspaceId: string, chatId: string, id: string): ServerMsg {
    return { type: "chat.tool", workspaceId, chatId, id, ...toolDetail(this.transcripts.get(this.tkey(workspaceId, chatId)) ?? [], id) };
  }

  /** 실행 기록 요청의 답. 비서가 돌리는 채팅은 호스트가 부른다. */
  async runlogAnswer(workspaceId: string, msg: Extract<ClientMsg, { type: "runlog.read" | "runlog.result" }>): Promise<ServerMsg> {
    const { chatId } = msg;
    const chat = this.workspaces.get(workspaceId)?.chats.get(chatId);
    if (!chat) throw new Error("채팅이 열려 있지 않습니다");
    if (chat.harness !== "claude") throw new Error("실행 기록은 Claude 채팅에서만 볼 수 있습니다");
    const history = this.deps.history;
    if (!history?.raw) throw new Error("실행 기록을 읽을 수 없는 서버입니다");
    const goal = typeof msg.goalId === "string" ? await this.goals?.find(msg.goalId).catch(() => undefined) : undefined;
    const relay = goal && goal.workspaceId === workspaceId && goal.chatId === chatId ? goal.relay : undefined;
    const own = chat.session.sessionId?.() ?? chat.sessionId;
    // 회차마다의 기록 위치. 이어달리기가 아니면 이 채팅의 세션 하나.
    const sources = relay
      ? relay.runs.map((r, i) => ({ label: `${relay.stages[r.stage]!.name} ${r.round}회차`, cwd: goal!.cwd, id: this.stages.sessionId(goal!.id, i) ?? r.sessionId }))
      : [{ label: undefined, cwd: chat.cwd, id: own }];
    if (msg.type === "runlog.result") {
      if (typeof msg.id !== "string") throw new Error("도구가 올바르지 않습니다");
      const source = sources[msg.run ?? 0];
      if (!source) throw new Error("없는 단계입니다");
      // 그 도구의 줄만 파싱한다(긴 세션은 수백 MB).
      const whole = source.id ? await history.raw(source.cwd, source.id, 0) : null;
      const found = whole && toolDetail(parseTranscript(whole.text.split("\n").filter((l) => l.includes(msg.id)).join("\n")).items, msg.id);
      const { input: _, ...detail } = found ?? {};
      return { type: "runlog.result", workspaceId, chatId, id: msg.id, ...(msg.run === undefined ? {} : { run: msg.run }), ...detail };
    }
    const k = this.tkey(workspaceId, chatId);
    const sections: RunSection[] = [];
    for (const source of sources) {
      const steps = source.id ? await this.runSteps(source.cwd, source.id) : null;
      const label = source.label === undefined ? {} : { label: source.label };
      sections.push(steps === null ? { ...label, missing: true, steps: [] } : { ...label, steps: finishSteps(steps, this.waits.get(k), this.openedAt.get(k)) });
    }
    return { type: "runlog", workspaceId, chatId, sections };
  }

  private async runSteps(cwd: string, id: string): Promise<RunStep[] | null> {
    const key = `${cwd}\0${id}`;
    const from = this.runParsers.get(key)?.next ?? 0;
    const read = await this.deps.history!.raw!(cwd, id, from);
    if (!read) return null;
    let entry = this.runParsers.get(key);
    if (!entry || read.from === 0) {
      entry = { parser: runParser(MAKER_INSTRUCTION), next: 0 };
      this.runParsers.delete(key);
      this.runParsers.set(key, entry);
      // 큰 기록을 여럿 쥐지 않게 오래된 것부터 버린다.
      for (const old of this.runParsers.keys()) if (this.runParsers.size > 8) this.runParsers.delete(old);
    } else if (read.from !== entry.next) return entry.parser.steps; // 겹쳐 온 요청이 이미 읽었다.
    entry.parser.feed(read.text);
    entry.next = read.next;
    return entry.parser.steps;
  }

  private lastReply(workspaceId: string, chatId: string): string {
    const items = this.transcripts.get(this.tkey(workspaceId, chatId)) ?? [];
    const from = items.map((i) => i.type).lastIndexOf("user") + 1;
    return items.slice(from).map((i) => (i.type === "text" ? i.text : "")).join("");
  }

  /** 이어달리기를 시작해도 되는지 보고, 단계와 원래 채팅의 권한 모드를 돌려준다. */
  private checkRelay(chat: Chat, relay: GoalStart["relay"]): NonNullable<GoalStart["relay"]> {
    if (chat.harness !== "claude") throw new Error("이어달리기는 Claude 채팅에서만 됩니다");
    const stages = checkStages(relay?.stages);
    const models = this.models.get("claude") ?? [];
    if (!models.length) throw new Error("모델 목록을 아직 받지 못해 이어달리기를 시작하지 않았습니다");
    for (const stage of stages) {
      const model = models.find((m) => m.id === stage.model);
      if (!model) throw new Error(`'${stage.name}' 단계의 모델 ${stage.model}은(는) 고를 수 없습니다`);
      if (stage.effort && !model.efforts.includes(stage.effort)) throw new Error(`'${stage.name}' 단계의 추론 강도 ${stage.effort}은(는) ${model.label}에서 쓸 수 없습니다`);
    }
    return { stages, permissionMode: chat.settings.permissionMode ?? "default" };
  }

  /** 단계 세션이 원래 채팅에서 물려받는 것. 원래 채팅이 열려 있어야 한다. */
  private stageOrigin(goal: Goal): StageOrigin {
    const w = this.requireWorkspace(goal.workspaceId);
    const chat = w.chats.get(goal.chatId);
    if (!chat) throw new Error("단계를 열지 못했습니다: 목표의 채팅이 열려 있지 않습니다");
    const packIds = [...w.packs].filter(([, s]) => s.pack).map(([k]) => k);
    const stage = goal.relay!.stages[goal.relay!.current]!.name;
    return {
      options: { ...chat.options, askPermission: (req) => this.askPermission(goal.workspaceId, goal.chatId, { ...req, stage }) },
      intro: MAKER_INSTRUCTION + (packIds.length ? packInstruction(packIds) : ""),
    };
  }

  /** 단계의 턴을 멈춘다. 답을 기다리던 권한은 거절해야 턴이 끝난다. */
  private async stopStage(goal: Goal): Promise<void> {
    if (!this.stages.busy(goal.id)) return;
    this.workspaces.get(goal.workspaceId)?.chats.get(goal.chatId)?.db?.reader.stopAll();
    for (const [id, p] of this.permissions) if (p.workspaceId === goal.workspaceId && p.chatId === goal.chatId && p.req.stage) this.settle(id, { allow: false });
    await this.stages.interrupt(goal.id);
  }

  /** 묻고 답받기까지를 적는다(비서가 판단하는 시간 포함). */
  private async askPermission(workspaceId: string, chatId: string, req: PendingPermission["req"]): Promise<PermissionReply> {
    const k = this.tkey(workspaceId, chatId);
    const wait: Wait = { tool: req.tool, input: JSON.stringify(req.input), at: Date.now() };
    this.waits.set(k, [...(this.waits.get(k) ?? []), wait].slice(-MAX_TRANSCRIPT_ITEMS));
    try {
      return await this.decidePermission(workspaceId, chatId, req);
    } finally {
      wait.end = Date.now();
    }
  }

  private async decidePermission(workspaceId: string, chatId: string, req: PendingPermission["req"]): Promise<PermissionReply> {
    if (this.goals) {
      const answer = await this.goals.permission(workspaceId, chatId, req);
      if (answer && "allow" in answer) return answer;
      if (answer) req = { ...req, why: answer.toPerson };
      // 비서가 판단하는 사이에 채팅이 닫혔으면 묻지 않는다.
      if (!this.workspaces.get(workspaceId)?.chats.has(chatId)) return { allow: false };
    }
    const id = randomUUID();
    return new Promise((resolve) => {
      this.permissions.set(id, { resolve, workspaceId, chatId, req });
      this.send({ type: "permission.request", workspaceId, chatId, id, ...req });
    });
  }

  private shared(): SharedSkills {
    if (!this.deps.sharedSkills) throw new Error("모든 곳에서 쓰는 스킬을 쓸 수 없는 서버입니다");
    return this.deps.sharedSkills;
  }

  private async closeChat(workspaceId: string, chatId: string): Promise<void> {
    const key = this.tkey(workspaceId, chatId);
    this.opening.get(key)?.abort();
    this.retries.delete(key);
    this.asks.delete(key);
    const w = this.workspaces.get(workspaceId);
    const chat = w?.chats.get(chatId);
    if (!w || !chat) return;
    await this.goals?.halt(workspaceId, chatId, APP_PAUSE.reopen);
    await this.stages.closeChat(workspaceId, chatId);
    w.chats.delete(chatId);
    chat.db?.reader.stopAll();
    this.transcripts.delete(this.tkey(workspaceId, chatId));
    for (const [id, p] of this.permissions) {
      if (p.workspaceId === workspaceId && p.chatId === chatId) {
        this.settle(id, { allow: false });
      }
    }
    this.chatInfo.delete(key);
    // 맥 화면은 스스로 닫은 탭을 이미 안다. 폰에만 알린다.
    this.observe({ type: "chat.closed", workspaceId, chatId });
    await chat.session.close();
    for (const p of chat.pools) await p.gateway.close();
  }

  /** 워크스페이스의 모든 팩 감시·기록·조회기를 멈춘다. */
  private async closePacks(w: OpenWorkspace): Promise<void> {
    for (const slot of w.packs.values()) {
      slot.unwatch?.();
      slot.unwatch = undefined;
      await this.dropReader(slot);
    }
  }

  /** 파일 탐색기가 볼 폴더: 워크스페이스, 또는 worktree를 주면 그 가온 worktree 안의 같은 자리. 없는 worktree면 throw. */
  private async filesIn(w: OpenWorkspace, worktree?: string): Promise<Workspace> {
    if (!worktree) return w.ws;
    if (!this.deps.worktreeRoot) throw new Error("worktree 폴더가 정해지지 않았습니다");
    return openWorkspace(await worktreeCwd(w.ws.dir, this.deps.worktreeRoot, worktree));
  }

  private async sendWorktrees(w: OpenWorkspace & { id: string }, error?: string, result?: { removed?: string; failed?: string }): Promise<void> {
    const root = this.deps.worktreeRoot;
    const list = root ? await listWorktrees(w.ws.dir, root) : [];
    this.send({ type: "worktrees", workspaceId: w.id, list, ...(error ? { error } : {}), ...result });
  }

  /** close의 탭은 git이 지운 뒤에 닫는다. 지우지 못하면 아무 탭도 닫지 않는다. */
  private async removeWorktreeIn(w: OpenWorkspace & { id: string }, name: string, close?: { chats: string[]; terms: string[] }): Promise<void> {
    const closing = close && { chats: new Set(close.chats), terms: new Set(close.terms) };
    const root = this.deps.worktreeRoot!;
    const wt = await this.removableWorktree(w, name, closing);
    const inside = (dir: string) => dir === wt.path || dir.startsWith(wt.path + path.sep);
    const chats = [...(closing?.chats ?? [])].filter((id) => inside(w.chats.get(id)?.cwd ?? ""));
    const terms = [...(closing?.terms ?? [])].filter((id) => this.terminals.runsIn(id, wt.path));
    // 지우는 사이에 그 폴더에서 새 턴이 돌지 않게 막는다.
    const lock = { cwd: wt.path };
    activeRewinds.add(lock);
    let leftover: Error | undefined;
    try {
      await removeWorktree(w.ws.dir, root, name);
    } catch (e) {
      // 폴더를 지우다 실패하면 git은 worktree 등록을 이미 없앤다. 그 탭은 더 쓸 수 없어 닫고 알린다.
      if ((await listWorktrees(w.ws.dir, root)).some((x) => x.name === name)) throw e;
      leftover = e as Error;
    } finally {
      activeRewinds.delete(lock);
    }
    for (const chatId of chats) {
      await this.goals?.chatClosed(w.id, chatId);
      await this.closeChat(w.id, chatId);
    }
    for (const termId of terms) this.terminals.close(termId);
    if (leftover) this.send({ type: "error", message: `worktree는 없앴지만 폴더에 파일이 남았습니다: ${wt.path} (${leftover.message})` });
  }

  /** 지금 지워도 되는 worktree. 안 되면 이유를 던진다. */
  private async removableWorktree(w: OpenWorkspace & { id: string }, name: string, closing?: { chats: Set<string>; terms: Set<string> }) {
    const root = this.deps.worktreeRoot;
    const wt = root ? (await listWorktrees(w.ws.dir, root)).find((x) => x.name === name) : undefined;
    if (!wt) throw new Error(`worktree를 찾을 수 없습니다: ${name}`);
    const inside = (dir: string) => dir === wt.path || dir.startsWith(wt.path + path.sep);
    const chats = [...this.workspaces].flatMap(([workspaceId, o]) => [...o.chats].map(([chatId, chat]) => ({ chat, closing: workspaceId === w.id && !!closing?.chats.has(chatId) })));
    if (chats.some((x) => x.closing && x.chat.busy && inside(x.chat.cwd))) throw new Error(`응답 중이라 지우지 않았습니다: ${wt.branch}`);
    const inUse = chats.some((x) => !x.closing && inside(x.chat.cwd));
    if (wt.locked) throw new Error(`잠겨 있어 지우지 않았습니다. git worktree unlock 뒤에 지워 주세요: ${wt.branch}`);
    if (overlaps(activeRewinds, wt.path)) throw new Error(`파일을 바꾸는 중이라 지우지 않았습니다: ${wt.branch}`);
    if (preparingIn(wt.path)) throw new Error(`준비 중이라 지우지 않았습니다: ${wt.branch}`);
    // 비서의 목표는 이 창이 아니라 호스트가 연다. 멈춰 있어도 이어서 할 곳이라 지우지 않는다.
    const unfinished = ((await this.deps.goals?.all()) ?? []).filter((g) => !["done", "stopped", "failed"].includes(g.status) && inside(g.cwd));
    if (unfinished.some(byChief)) throw new Error(`비서의 끝나지 않은 목표가 쓰고 있어 지우지 않았습니다: ${wt.branch}`);
    if (unfinished.length) throw new Error(`끝나지 않은 목표가 쓰고 있어 지우지 않았습니다. 목표를 중단한 뒤 지워 주세요: ${wt.branch}`);
    if (inUse || this.deps.host?.usesDir(wt.path)) throw new Error(`채팅이 열려 있어 지우지 않았습니다. 그 채팅을 먼저 닫아 주세요: ${wt.branch}`);
    if (this.terminals.usesDir(wt.path, closing?.terms)) throw new Error(`터미널이 열려 있어 지우지 않았습니다. 그 탭을 먼저 닫아 주세요: ${wt.branch}`);
    return wt;
  }

  private async closeAllChats(): Promise<void> {
    await Promise.all([...this.workspaces].flatMap(([workspaceId, w]) => [...w.chats.keys()].map((chatId) => this.closeChat(workspaceId, chatId))));
  }

  /** 셸 말고 다른 명령이 도는 터미널 수. 앱을 닫기 전에 묻는 데 쓴다. */
  busyTerminals(): number {
    return this.terminals.busyCount();
  }

  private closing?: Promise<void>;
  /** DB 탭들. 처음 쓸 때 만든다. */
  private dbTabs?: DbTabs;
  private dbAi?: DbAi;

  /** ws가 끊길 때와 앱이 끝날 때 둘 다 부른다. 나중에 부른 쪽도 같은 정리를 기다린다. */
  close(): Promise<void> {
    this.usageAbort?.abort();
    return (this.closing ??= this.shutdown());
  }

  private async shutdown(): Promise<void> {
    clearInterval(this.scheduleTimer);
    this.unregister?.();
    this.unchief?.();
    this.unphone?.();
    this.detach?.();
    this.cancelOpening("");
    const terminals = this.terminals.closeAll();
    this.dbAi?.closeAll();
    const dbs = this.dbTabs?.closeAll();
    await this.squads?.closeAll();
    await this.goals?.closeAll(APP_PAUSE.disconnect);
    for (const w of this.workspaces.values()) await this.closePacks(w);
    await this.closeAllChats();
    await terminals;
    await dbs;
  }
}
