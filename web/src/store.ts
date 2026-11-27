import { create } from "zustand";
import { loadLayout, pickLayout, restoreMsgs } from "./layoutSave";
import type { PackConfirmation, SkillDraft } from "../../shared/maker";
import type { PackManifest } from "../../shared/pack";
import type { ApprovalView, ChatImage, CommandInfo, ChatEvent, ChatSettings, ClientMsg, FileDiff, FileView, GitStatus, HarnessInfo, ModelOption, PackDiff, PackSummary, PermissionMode, ServerMsg, SessionSummary, SourceData, UsageLimits } from "../../shared/protocol";
import { composeReview, type DiffComment } from "./review";
import { askNotificationPermission, notificationFor, showNotification } from "./notify";
import { bindTerminalSocket, routeTerminal, useTerminals } from "./terminal/store";
import { connectSocket } from "./ws";

export type NoticeKind = "needs-login" | "not-installed" | "limit" | "refused" | "failed";
export interface Permission {
  id: string;
  tool: string;
  server?: string;
  input?: unknown;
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
}

export interface QueuedMsg {
  text: string;
  images?: ChatImage[];
}

/** 사용자 메시지(+이미지). 이미지가 없으면 키를 두지 않는다. */
const userMsg = (text: string, images?: ChatImage[]): ChatMessage => ({ role: "user", text, ...(images?.length ? { images } : {}) });

/** 채팅 하나의 화면 상태. 워크스페이스·채팅 id 쌍(chatKey)마다 따로 가진다. */
export interface ChatState {
  requested: boolean;
  /** 하네스 세션 id. 연결이 끊겼다 붙으면 이 값으로 이어 연다. */
  sessionId?: string;
  /** 연결이 끊겨 서버 쪽 세션이 사라졌다. 워크스페이스가 다시 열리면 이어 연다. */
  stale?: true;
  ready: boolean;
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
  /** 안 보고 있을 때 응답이 끝났다. 그 채팅을 열면 지운다. */
  unread: boolean;
}
/** 열린 워크스페이스. id는 서버가 정한 workspaceId(폴더 실경로). */
export interface WorkspaceView {
  id: string;
  dir: string;
  /** 이 워크스페이스에서 열린 채팅 id(탭 순서) */
  chats: string[];
  activeChat: string;
}

export const DEFAULT_CHAT = "main";
const EMPTY_CHAT: ChatState = { requested: false, ready: false, streaming: false, messages: [], pendingPermissions: [], notice: null, options: null, settings: {}, context: null, queue: [], unread: false };
export const chatKey = (workspaceId: string, chatId: string) => `${workspaceId}\n${chatId}`;
export const entryKey = (workspaceId: string, entry: string) => `${workspaceId}\n${entry}`;

export interface DataEntry {
  data: SourceData | null;
  error?: string;
}

export interface State {
  /** 에이전트가 낸 스킬·팩 제안. 사용자가 수락하거나 버릴 때까지 보관한다. */
  suggestion: { skill?: SkillDraft; pack?: PackManifest } | null;
  /** 마지막 저장 결과 안내 문구 */
  saved: string | null;
  approvals: ApprovalView[];
  /** 열린 승인 대화상자. nonce는 열 때마다 서버가 새로 발급한다. */
  dialog: { id: string; nonce: string; weekSpentKrw: number } | null;
  /** entryKey(워크스페이스, entry) → 위젯 HTML */
  entries: Record<string, { html?: string; error?: string }>;
  /** 워크스페이스별 지난 세션 목록(history.list 응답). */
  history: Record<string, SessionSummary[]>;
  /** 워크스페이스별 컴포저 / 메뉴 항목. */
  commands: Record<string, CommandInfo[]>;
  /** 워크스페이스별 git 상태. null = 저장소 아님, 키 없음 = 아직 모름. */
  git: Record<string, GitStatus | null>;
  /** 워크스페이스별 Git 패널에서 열어 본 파일 diff. diff null = 바뀐 게 없거나 바이너리. */
  gitDiff: Record<string, { path: string; diff: FileDiff | null }>;
  /** 워크스페이스별, 아직 채팅에 넣지 않은 diff 줄 코멘트. */
  diffComments: Record<string, DiffComment[]>;
  /** 워크스페이스별 파일 탐색기 폴더 목록(키: 폴더 경로, "" = 루트). */
  tree: Record<string, Record<string, { names: string[]; error?: string }>>;
  /** 워크스페이스별 뷰어에 연 파일. view·error 둘 다 없으면 불러오는 중. */
  fileView: Record<string, { path: string; view?: FileView; error?: string }>;
  /** 워크스페이스별 ⌘P 빠른 열기 파일 목록. */
  allFiles: Record<string, { paths: string[]; truncated?: true }>;
  /** 컴포저에 넣을 글. n이 바뀔 때마다 Chat이 한 번 받아 간다. */
  composerFill: { text: string; n: number } | null;
  files: Record<string, { names: string[]; error?: string }>;
  /** 폴더 선택창(브라우저) 현재 목록. null이면 닫힘. */
  browse: { path: string; parent: string | null; entries: { name: string; kind: "dir" }[]; error?: string } | null;
  /** source → 마지막 data.get 결과. 키가 없으면 로딩 중. */
  data: Record<string, DataEntry>;
  connected: boolean;
  packs: PackSummary[];
  harnesses: HarnessInfo[];
  harness: string | null;
  /** 워크스페이스별로 고른 팩 탭. 없으면 채팅 탭을 보여 준다. */
  packTab: Record<string, string>;
  /** 워크스페이스별로 붙은 팩. error는 pack.json을 못 읽은 경우. */
  wsPacks: Record<string, { manifest: PackManifest | null; error?: string }>;
  /** 워크스페이스별로 승인을 기다리는 팩 변경(서버의 pack.confirm). */
  packConfirm: Record<string, { fingerprint: string; diff: PackDiff }>;
  workspaceDir: string | null;
  /** 워크스페이스별로 저장된 비밀 이름(값은 받지 않는다). */
  secretNames: Record<string, string[]>;
  workspaces: WorkspaceView[];
  activeWorkspace: string | null;
  chats: Record<string, ChatState>;
  /** 채팅과 무관한 서버 오류(폴더 열기 실패 등) */
  notice: { kind: NoticeKind; message: string } | null;
  /** 마지막으로 받은 Claude 요금제 사용량과 받은 시각(ms). 조회할 수 없으면 null. */
  usage: { claude: UsageLimits; at: number } | null;
}

export const activeWorkspaceView = (s: State): WorkspaceView | undefined => s.workspaces.find((w) => w.id === s.activeWorkspace);
/** 활성 워크스페이스에 붙은 팩 매니페스트. */
export const activePack = (s: State): PackManifest | null => (s.activeWorkspace ? s.wsPacks[s.activeWorkspace]?.manifest ?? null : null);
export const activeSecrets = (s: State): string[] => (s.activeWorkspace ? s.secretNames[s.activeWorkspace] ?? [] : []);
/** 지금 보고 있는 채팅. 아직 열지 않았으면 빈 상태. */
export const selectChat = (s: State): ChatState => {
  const w = activeWorkspaceView(s);
  return (w && s.chats[chatKey(w.id, w.activeChat)]) || EMPTY_CHAT;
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
  | { type: "local.harness"; id: string }
  | { type: "local.pack.confirm.dismiss"; workspaceId: string }
  | { type: "local.user"; text: string; images?: ChatImage[] }
  | { type: "local.chatRequested" }
  | { type: "local.workspace.select"; id: string }
  | { type: "local.chat.new"; workspaceId: string; chatId: string }
  | { type: "local.chat.select"; workspaceId: string; chatId: string }
  | { type: "local.packTab"; workspaceId: string; tabId: string | null }
  | { type: "local.chat.closed"; workspaceId: string; chatId: string }
  | { type: "local.chat.configure"; workspaceId: string; chatId: string; settings: ChatSettings }
  | { type: "local.queue.add"; workspaceId: string; chatId: string; text: string; images?: ChatImage[] }
  | { type: "local.queue.remove"; workspaceId: string; chatId: string; index: number }
  /** 대기열 맨 앞을 사용자 메시지로 옮긴다. 실제 전송은 스토어 액션이 한다. */
  | { type: "local.queue.send"; workspaceId: string; chatId: string }
  | { type: "local.approval.close" }
  | { type: "local.suggestion.dismiss" }
  | { type: "local.browse.clear" }
  | { type: "local.comment.add"; workspaceId: string; comment: DiffComment }
  | { type: "local.comment.remove"; workspaceId: string; id: string }
  /** 코멘트를 묶어 컴포저에 채우고 목록을 비운다. 보내는 건 사용자가 한다. */
  | { type: "local.comment.toChat"; workspaceId: string }
  | { type: "local.composerFill.taken" }
  | { type: "local.composerFill"; text: string }
  /** path null = 뷰어 닫기. */
  | { type: "local.file.open"; workspaceId: string; path: string | null };

export const initialState = (): State => ({
  connected: false,
  packs: [],
  harnesses: [],
  harness: null,
  wsPacks: {},
  packConfirm: {},
  packTab: {},
  workspaceDir: null,
  secretNames: {},
  workspaces: [],
  activeWorkspace: null,
  chats: {},
  notice: null,
  usage: null,
  history: {},
  commands: {},
  git: {},
  gitDiff: {},
  diffComments: {},
  tree: {},
  fileView: {},
  allFiles: {},
  composerFill: null,
  data: {},
  files: {},
  browse: null,
  entries: {},
  approvals: [],
  dialog: null,
  suggestion: null,
  saved: null,
});

/** 채팅 상태를 갱신한다. 없으면 만들고, 워크스페이스가 있으면 탭 목록에도 등록한다. */
function withChat(s: State, workspaceId: string, chatId: string, f: (c: ChatState) => ChatState): State {
  const key = chatKey(workspaceId, chatId);
  const workspaces = s.workspaces.map((w) => (w.id === workspaceId && !w.chats.includes(chatId) ? { ...w, chats: [...w.chats, chatId] } : w));
  return { ...s, workspaces, chats: { ...s.chats, [key]: f(s.chats[key] ?? EMPTY_CHAT) } };
}

/** 다시 열린 워크스페이스에서 연결이 끊겼던 채팅을 이어 여는 메시지. */
export function reopenChats(s: State, workspaceId: string, harness: string): Extract<ClientMsg, { type: "chat.open" }>[] {
  const w = s.workspaces.find((x) => x.id === workspaceId);
  if (!w) return [];
  return w.chats.flatMap((chatId) => {
    const c = s.chats[chatKey(workspaceId, chatId)];
    return c?.stale ? [{ type: "chat.open" as const, harness, workspaceId, chatId, ...(c.sessionId ? { resume: c.sessionId } : {}) }] : [];
  });
}

function onChatEvent(c: ChatState, e: ChatEvent): ChatState {
  if (e.type === "text") {
    const last = c.messages.at(-1);
    const messages: ChatMessage[] =
      last?.role === "assistant"
        ? [...c.messages.slice(0, -1), { role: "assistant", text: last.text + e.text }]
        : [...c.messages, { role: "assistant", text: e.text }];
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
    messages[i] = { ...messages[i]!, status: e.status === "completed" ? "done" : "failed" };
    return { ...c, messages };
  }
  if (e.type === "context") return { ...c, context: e.window ? { tokens: e.tokens, window: e.window } : { tokens: e.tokens } };
  if (e.type === "done") return { ...c, streaming: false, ...(e.sessionId ? { sessionId: e.sessionId } : {}) };
  return { ...c, streaming: false, notice: { kind: e.kind, message: e.message } };
}

const omit = <T,>(r: Record<string, T>, k: string): Record<string, T> => {
  const { [k]: _, ...rest } = r;
  return rest;
};

/** 활성 워크스페이스가 바뀌면 팩 화면용 캐시(데이터·파일·승인)는 새 워크스페이스 기준으로 다시 받는다. */
const resetWorkspaceViews: Pick<State, "data" | "files" | "approvals" | "dialog"> = { data: {}, files: {}, approvals: [], dialog: null };

export function reduce(s: State, m: ServerMsg | LocalMsg): State {
  switch (m.type) {
    case "local.file.open": {
      const { [m.workspaceId]: _, ...rest } = s.fileView;
      return { ...s, fileView: m.path === null ? rest : { ...s.fileView, [m.workspaceId]: { path: m.path } } };
    }
    case "local.comment.add":
      return { ...s, diffComments: { ...s.diffComments, [m.workspaceId]: [...(s.diffComments[m.workspaceId] ?? []), m.comment] } };
    case "local.comment.remove":
      return { ...s, diffComments: { ...s.diffComments, [m.workspaceId]: (s.diffComments[m.workspaceId] ?? []).filter((c) => c.id !== m.id) } };
    case "local.comment.toChat": {
      const text = composeReview(s.diffComments[m.workspaceId] ?? []);
      if (!text) return s;
      return { ...s, diffComments: { ...s.diffComments, [m.workspaceId]: [] }, composerFill: { text, n: (s.composerFill?.n ?? 0) + 1 } };
    }
    case "local.composerFill":
      return { ...s, composerFill: { text: m.text, n: (s.composerFill?.n ?? 0) + 1 } };
    case "local.composerFill.taken":
      return { ...s, composerFill: null };
    case "local.connected": {
      if (m.connected) return { ...s, connected: true };
      // 서버는 연결마다 세션을 따로 쥐어서, 끊기면 진행 중인 응답과 승인 요청이 모두 사라진다.
      const chats = Object.fromEntries(
        Object.entries(s.chats).map(([k, c]) => [k, c.ready || c.requested ? { ...c, ready: false, streaming: false, pendingPermissions: [], stale: true as const } : c]),
      );
      return { ...s, connected: false, chats };
    }
    case "local.harness":
      return { ...s, harness: m.id };
    case "local.pack.confirm.dismiss":
      return { ...s, packConfirm: omit(s.packConfirm, m.workspaceId) };
    case "pack.confirm":
      return { ...s, packConfirm: { ...s.packConfirm, [m.workspaceId]: { fingerprint: m.fingerprint, diff: m.diff } } };
    case "local.chatRequested": {
      const w = activeWorkspaceView(s);
      return w ? withChat(s, w.id, w.activeChat, (c) => ({ ...c, requested: true })) : s;
    }
    case "local.user": {
      const w = activeWorkspaceView(s);
      if (!w) return s;
      return withChat({ ...s, notice: null }, w.id, w.activeChat, (c) => ({ ...c, streaming: true, notice: null, messages: [...c.messages, userMsg(m.text, m.images)] }));
    }
    case "local.permission.answered": {
      const chats: Record<string, ChatState> = {};
      for (const [k, c] of Object.entries(s.chats)) chats[k] = { ...c, pendingPermissions: c.pendingPermissions.filter((p) => p.id !== m.id) };
      return { ...s, chats };
    }
    case "local.workspace.select": {
      const w = s.workspaces.find((x) => x.id === m.id);
      return w ? markSeen({ ...s, ...resetWorkspaceViews, activeWorkspace: w.id, workspaceDir: w.dir }) : s;
    }
    case "local.packTab":
      return { ...s, packTab: m.tabId === null ? omit(s.packTab, m.workspaceId) : { ...s.packTab, [m.workspaceId]: m.tabId } };
    case "local.chat.new": {
      const s2 = withChat(s, m.workspaceId, m.chatId, (c) => ({ ...c, requested: true }));
      return { ...s2, packTab: omit(s.packTab, m.workspaceId), workspaces: s2.workspaces.map((w) => (w.id === m.workspaceId ? { ...w, activeChat: m.chatId } : w)) };
    }
    case "local.chat.select":
      return markSeen({ ...s, packTab: omit(s.packTab, m.workspaceId), workspaces: s.workspaces.map((w) => (w.id === m.workspaceId && w.chats.includes(m.chatId) ? { ...w, activeChat: m.chatId } : w)) });
    case "local.chat.configure":
      return withChat(s, m.workspaceId, m.chatId, (c) => ({ ...c, settings: m.settings }));
    case "local.queue.add":
      return withChat(s, m.workspaceId, m.chatId, (c) => ({ ...c, queue: [...c.queue, { text: m.text, ...(m.images?.length ? { images: m.images } : {}) }] }));
    case "local.queue.remove":
      return withChat(s, m.workspaceId, m.chatId, (c) => ({ ...c, queue: c.queue.filter((_, i) => i !== m.index) }));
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
      const wsPacks = { ...s.wsPacks, [m.workspaceId]: m.error ? { manifest: m.manifest, error: m.error } : { manifest: m.manifest } };
      // 깨진 pack.json: 이전 정상본을 계속 보여 주고 확인 요청·캐시도 그대로 둔다.
      if (m.error || !m.manifest) return { ...s, wsPacks };
      const packConfirm = omit(s.packConfirm, m.workspaceId);
      const prefix = `${m.workspaceId}\n`;
      const drop = <T,>(r: Record<string, T>) => Object.fromEntries(Object.entries(r).filter(([k]) => !k.startsWith(prefix)));
      // 같은 팩의 갱신(위젯·탭 수정, 재연결): 채팅은 두고 위젯을 다시 받게 캐시만 비운다.
      if (!m.reset && s.wsPacks[m.workspaceId]?.manifest?.id === m.manifest.id) return { ...s, wsPacks, packConfirm, entries: drop(s.entries) };
      // 새로 붙었거나 서버가 세션을 닫았으면(reset) 그 워크스페이스의 채팅만 새로 시작한다.
      return {
        ...s, wsPacks, packConfirm, approvals: [], dialog: null, entries: drop(s.entries), chats: drop(s.chats),
        workspaces: s.workspaces.map((w) => (w.id === m.workspaceId ? { ...w, chats: [], activeChat: DEFAULT_CHAT } : w)),
      };
    }
    case "workspace.ready": {
      // 이미 열린 폴더를 다시 열면 채팅은 그대로 두고 활성화만 한다.
      const known = s.workspaces.some((w) => w.id === m.workspaceId);
      const workspaces = known ? s.workspaces : [...s.workspaces, { id: m.workspaceId, dir: m.dir, chats: [], activeChat: DEFAULT_CHAT }];
      return { ...s, ...resetWorkspaceViews, workspaces, activeWorkspace: m.workspaceId, workspaceDir: m.dir, notice: null };
    }
    case "workspace.closed": {
      const workspaces = s.workspaces.filter((w) => w.id !== m.workspaceId);
      const chats = Object.fromEntries(Object.entries(s.chats).filter(([k]) => !k.startsWith(`${m.workspaceId}\n`)));
      const gone = { wsPacks: omit(s.wsPacks, m.workspaceId), packConfirm: omit(s.packConfirm, m.workspaceId), secretNames: omit(s.secretNames, m.workspaceId), packTab: omit(s.packTab, m.workspaceId) };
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
      return { ...s, entries: { ...s.entries, [entryKey(m.workspaceId, m.entry)]: m.error ? { error: m.error } : { html: m.html } } };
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
    case "local.suggestion.dismiss":
      return { ...s, suggestion: null };
    case "local.approval.close":
      return { ...s, dialog: null };
    case "secrets":
      return { ...s, secretNames: { ...s.secretNames, [m.workspaceId]: m.names } };
    case "chat.ready":
      return withChat({ ...s, notice: null }, m.workspaceId, m.chatId, ({ stale: _stale, ...c }) => ({ ...c, ready: true, notice: null }));
    case "permission.request": {
      const { id, tool, server, input } = m;
      return withChat(s, m.workspaceId, m.chatId, (c) => ({ ...c, pendingPermissions: [...c.pendingPermissions, { id, tool, server, input }] }));
    }
    case "error":
      return { ...s, notice: { kind: "failed", message: m.message } };
    case "usage":
      return { ...s, usage: { claude: m.claude, at: Date.now() } };
    case "commands":
      return { ...s, commands: { ...s.commands, [m.workspaceId]: m.list } };
    case "git":
      return { ...s, git: { ...s.git, [m.workspaceId]: m.status } };
    case "git.diff":
      return { ...s, gitDiff: { ...s.gitDiff, [m.workspaceId]: { path: m.path, diff: m.diff } } };
    case "tree":
      return { ...s, tree: { ...s.tree, [m.workspaceId]: { ...s.tree[m.workspaceId], [m.dir]: m.error ? { names: m.names, error: m.error } : { names: m.names } } } };
    case "file.view":
      // 응답이 오기 전에 다른 파일을 눌렀으면 늦게 온 이전 응답은 버린다.
      if (s.fileView[m.workspaceId]?.path !== m.path) return s;
      return { ...s, fileView: { ...s.fileView, [m.workspaceId]: m.error ? { path: m.path, error: m.error } : { path: m.path, view: m.view } } };
    case "files.all":
      return { ...s, allFiles: { ...s.allFiles, [m.workspaceId]: m.truncated ? { paths: m.paths, truncated: true } : { paths: m.paths } } };
    case "history":
      return { ...s, history: { ...s.history, [m.workspaceId]: m.sessions } };
    case "chat.transcript":
      return withChat(s, m.workspaceId, m.chatId, (c) =>
        m.items.reduce<ChatState>(
          (acc, it) => (it.type === "user" ? { ...acc, messages: [...acc.messages, { role: "user", text: it.text }] } : onChatEvent(acc, it)),
          { ...c, messages: [] },
        ),
      );
    case "chat.event": {
      const ended = (m.event.type === "done" || m.event.type === "error") && !isVisibleChat(s, m.workspaceId, m.chatId);
      return withChat(s, m.workspaceId, m.chatId, (c) => ({ ...onChatEvent(c, m.event), ...(ended ? { unread: true } : {}) }));
    }
    // 터미널은 terminal/store가 따로 다룬다(dispatch가 넘겨준다).
    case "term.data":
    case "term.exit":
      return s;
  }
}

interface Actions {
  connect(): void;
  /** 활성 워크스페이스에 팩을 붙인다(.gaon/pack으로 복사). */
  attachPack(packId: string): void;
  createPack(name: string): void;
  /** 활성 워크스페이스의 팩 탭을 고른다. null이면 채팅으로 돌아간다. */
  selectPackTab(tabId: string | null): void;
  /** 활성 워크스페이스의 보류 중인 팩 변경을 승인한다 / 이번엔 무시한다(서버는 계속 이전 팩을 쓴다). */
  trustPack(): void;
  dismissPackConfirm(): void;
  chooseHarness(id: string): void;
  /** packId를 주면 빈 폴더에 그 팩 템플릿으로 새로 만들고 팩을 붙인다. */
  openWorkspace(dir: string, packId?: string): void;
  /** 폴더를 묻지 않고 기본 폴더로 시작한다. */
  /** 지난번에 열어 둔 폴더들을 다시 연다(없으면 기본 폴더). */
  restoreWorkspaces(): void;
  closeWorkspace(id: string): void;
  selectWorkspace(id: string): void;
  newChat(): void;
  /** 활성 워크스페이스의 지난 세션 목록을 받는다. */
  loadHistory(): void;
  /** 활성 워크스페이스의 / 메뉴 항목을 받는다. */
  loadCommands(): void;
  /** 활성 워크스페이스의 git 상태를 받는다. */
  loadGit(): void;
  /** 활성 워크스페이스에서 파일 하나의 diff를 받는다. */
  loadGitDiff(path: string): void;
  /** 활성 워크스페이스의 폴더 목록을 받는다("" = 루트). */
  loadTree(dir: string): void;
  /** 활성 워크스페이스의 파일을 뷰어에 연다. null = 닫기. */
  openFile(path: string | null): void;
  /** 활성 워크스페이스의 ⌘P용 전체 파일 목록을 받는다. */
  loadAllFiles(): void;
  /** 지난 세션을 새 탭으로 이어 연다. */
  resumeSession(sessionId: string): void;
  selectChat(chatId: string): void;
  closeChat(chatId: string): void;
  /** 보고 있는 채팅의 설정을 바꾼다. 다음 턴부터 적용된다. */
  configureChat(settings: ChatSettings): void;
  setSecret(name: string, value: string): void;
  openChat(): void;
  sendChat(text: string, images?: ChatImage[]): void;
  /** 응답 중인 채팅의 대기열에 넣는다. */
  queueChat(text: string, images?: ChatImage[]): void;
  unqueueChat(index: number): void;
  interrupt(): void;
  /** answers: 질문 도구에 대한 답(질문 → 답). */
  answerPermission(id: string, allow: boolean, answers?: Record<string, string>): void;
  listApprovals(): void;
  openApproval(id: string): void;
  approve(id: string, nonce: string): void;
  rejectApproval(id: string): void;
  closeApproval(): void;
  saveSkill(draft: SkillDraft): void;
  writePack(draft: PackManifest, confirmed: PackConfirmation): void;
  dismissSuggestion(): void;
  /** 활성 워크스페이스의 diff 코멘트. */
  addComment(comment: Omit<DiffComment, "id">): void;
  removeComment(id: string): void;
  commentsToChat(): void;
  /** Chat이 composerFill을 컴포저에 넣은 뒤 부른다. */
  takeComposerFill(): void;
  /** 컴포저에 글을 채운다(보내지는 않는다). */
  fillComposer(text: string): void;
  getData(source: string): void;
  listFiles(dir: string): void;
  getEntry(entry: string): void;
  /** custom 위젯의 tool.read. 서버가 read 등급·위젯별 10초 간격을 검사하고 결과를 돌려준다. */
  readTool(widget: string, name: string, args: Record<string, unknown>): Promise<unknown>;
  /** 폴더 선택창용. path 생략 = 홈. */
  listBrowse(path?: string): void;
  clearBrowse(): void;
  /** 사용량을 다시 묻는다. 서버가 간격을 제한하므로 자주 불러도 된다. */
  refreshUsage(): void;
}

let socket: { send(m: ClientMsg): void } | undefined;
let chatSeq = 0;
let commentSeq = 0;
let toolSeq = 0;
const toolWaits = new Map<string, { resolve(v: unknown): void; reject(e: Error): void }>();

export const useStore = create<State & Actions>((set, get) => {
  const dispatch = (m: ServerMsg | LocalMsg) => {
    if (m.type === "term.data" || m.type === "term.exit") return routeTerminal(m);
    if (m.type === "tool.result") {
      const w = toolWaits.get(m.requestId);
      toolWaits.delete(m.requestId);
      return m.error === undefined ? w?.resolve(m.result) : w?.reject(new Error(m.error));
    }
    if (m.type === "workspace.closed") useTerminals.getState().forgetWorkspace(m.workspaceId);
    set((s) => reduce(s, m));
    if (m.type === "workspace.ready") {
      useTerminals.getState().workspaceReady(m.workspaceId);
      const { harness } = get();
      if (harness) reopenChats(get(), m.workspaceId, harness).forEach((o) => socket?.send(o));
    }
    if (m.type === "chat.event" || m.type === "permission.request") {
      const note = notificationFor(m, get(), typeof document === "undefined" || (!document.hidden && document.hasFocus()));
      if (note) showNotification(note, () => {
        if (get().activeWorkspace !== note.workspaceId) dispatch({ type: "local.workspace.select", id: note.workspaceId });
        dispatch({ type: "local.chat.select", workspaceId: note.workspaceId, chatId: note.chatId });
      });
    }
    // 응답이 끝난 채팅에 대기열이 있으면 다음 것을 보낸다. 오류로 끝나면 사용자가 보고 결정하도록 멈춘다.
    if (m.type === "chat.event" && m.event.type === "done") {
      socket?.send({ type: "usage.get" });
      const next = get().chats[chatKey(m.workspaceId, m.chatId)]?.queue[0];
      if (next === undefined) return;
      dispatch({ type: "local.queue.send", workspaceId: m.workspaceId, chatId: m.chatId });
      socket?.send({ type: "chat.send", text: next.text, ...(next.images ? { images: next.images } : {}), workspaceId: m.workspaceId, chatId: m.chatId });
    }
  };
  return {
    ...initialState(),
    connect() {
      if (socket) return;
      socket = connectSocket(dispatch, (connected) => {
        dispatch({ type: "local.connected", connected });
        // 다시 붙은 서버는 아무것도 열려 있지 않다. 열어 두었던 워크스페이스를 다시 열고, 채팅은 workspace.ready를 받으면 잇는다.
        if (connected && get().workspaces.length) restoreMsgs(pickLayout(get())).forEach((o) => socket?.send(o));
      });
      bindTerminalSocket(socket.send);
    },
    selectPackTab(tabId) {
      const workspaceId = get().activeWorkspace;
      if (workspaceId) dispatch({ type: "local.packTab", workspaceId, tabId });
    },
    attachPack(packId) {
      const workspaceId = get().activeWorkspace;
      if (workspaceId) socket?.send({ type: "pack.attach", workspaceId, packId });
    },
    createPack(name) {
      const workspaceId = get().activeWorkspace;
      if (workspaceId) socket?.send({ type: "pack.create", workspaceId, name });
    },
    trustPack() {
      const workspaceId = get().activeWorkspace;
      const confirm = workspaceId ? get().packConfirm[workspaceId] : undefined;
      if (workspaceId && confirm) socket?.send({ type: "pack.trust", workspaceId, fingerprint: confirm.fingerprint });
    },
    dismissPackConfirm() {
      const workspaceId = get().activeWorkspace;
      if (workspaceId) dispatch({ type: "local.pack.confirm.dismiss", workspaceId });
    },
    chooseHarness: (id) => dispatch({ type: "local.harness", id }),
    openWorkspace: (dir, packId) => socket?.send(packId ? { type: "workspace.create", dir, packId } : { type: "workspace.open", dir }),
    restoreWorkspaces: () => restoreMsgs(loadLayout()).forEach((m) => socket?.send(m)),
    closeWorkspace: (id) => socket?.send({ type: "workspace.close", workspaceId: id }),
    selectWorkspace: (id) => dispatch({ type: "local.workspace.select", id }),
    newChat() {
      const { harness } = get();
      const w = activeWorkspaceView(get());
      if (!harness || !w) return;
      const chatId = `c${++chatSeq}`;
      dispatch({ type: "local.chat.new", workspaceId: w.id, chatId });
      socket?.send({ type: "chat.open", harness, workspaceId: w.id, chatId });
    },
    loadCommands() {
      const w = activeWorkspaceView(get());
      if (w) socket?.send({ type: "commands.list", workspaceId: w.id });
    },
    loadGit() {
      const w = activeWorkspaceView(get());
      if (w) socket?.send({ type: "git.status", workspaceId: w.id });
    },
    loadGitDiff(path) {
      const w = activeWorkspaceView(get());
      if (w) socket?.send({ type: "git.diff", workspaceId: w.id, path });
    },
    loadTree(dir) {
      const w = activeWorkspaceView(get());
      if (w) socket?.send({ type: "tree.list", workspaceId: w.id, dir });
    },
    openFile(path) {
      const w = activeWorkspaceView(get());
      if (!w) return;
      dispatch({ type: "local.file.open", workspaceId: w.id, path });
      if (path !== null) socket?.send({ type: "file.view", workspaceId: w.id, path });
    },
    loadAllFiles() {
      const w = activeWorkspaceView(get());
      if (w) socket?.send({ type: "files.all", workspaceId: w.id });
    },
    loadHistory() {
      const w = activeWorkspaceView(get());
      if (w) socket?.send({ type: "history.list", workspaceId: w.id });
    },
    resumeSession(sessionId) {
      const { harness } = get();
      const w = activeWorkspaceView(get());
      if (!harness || !w) return;
      const chatId = `c${++chatSeq}`;
      dispatch({ type: "local.chat.new", workspaceId: w.id, chatId });
      socket?.send({ type: "chat.open", harness, workspaceId: w.id, chatId, resume: sessionId });
    },
    selectChat(chatId) {
      const w = activeWorkspaceView(get());
      if (w) dispatch({ type: "local.chat.select", workspaceId: w.id, chatId });
    },
    closeChat(chatId) {
      const w = activeWorkspaceView(get());
      if (!w) return;
      socket?.send({ type: "chat.close", workspaceId: w.id, chatId });
      dispatch({ type: "local.chat.closed", workspaceId: w.id, chatId });
    },
    configureChat(settings) {
      const w = activeWorkspaceView(get());
      if (!w) return;
      dispatch({ type: "local.chat.configure", workspaceId: w.id, chatId: w.activeChat, settings });
      socket?.send({ type: "chat.configure", settings, workspaceId: w.id, chatId: w.activeChat });
    },
    setSecret: (name, value) => socket?.send({ type: "secret.set", name, value, workspaceId: get().activeWorkspace ?? undefined }),
    openChat() {
      const { harness } = get();
      const w = activeWorkspaceView(get());
      if (!harness || !w) return;
      dispatch({ type: "local.chatRequested" });
      socket?.send({ type: "chat.open", harness, workspaceId: w.id, chatId: w.activeChat });
    },
    sendChat(text, images) {
      const w = activeWorkspaceView(get());
      if (!w) return;
      askNotificationPermission();
      dispatch({ type: "local.user", text, images });
      socket?.send({ type: "chat.send", text, ...(images?.length ? { images } : {}), workspaceId: w.id, chatId: w.activeChat });
    },
    queueChat(text, images) {
      const w = activeWorkspaceView(get());
      if (w) dispatch({ type: "local.queue.add", workspaceId: w.id, chatId: w.activeChat, text, images });
    },
    unqueueChat(index) {
      const w = activeWorkspaceView(get());
      if (w) dispatch({ type: "local.queue.remove", workspaceId: w.id, chatId: w.activeChat, index });
    },
    interrupt() {
      const w = activeWorkspaceView(get());
      if (w) socket?.send({ type: "chat.interrupt", workspaceId: w.id, chatId: w.activeChat });
    },
    listApprovals: () => socket?.send({ type: "approval.list" }),
    openApproval: (id) => socket?.send({ type: "approval.open", id }),
    approve: (id, nonce) => socket?.send({ type: "approval.approve", id, nonce }),
    rejectApproval: (id) => socket?.send({ type: "approval.reject", id }),
    closeApproval: () => dispatch({ type: "local.approval.close" }),
    saveSkill: (draft) => socket?.send({ type: "skill.save", draft, workspaceId: get().activeWorkspace ?? undefined }),
    writePack: (draft, confirmed) => socket?.send({ type: "pack.write", draft, confirmed }),
    dismissSuggestion: () => dispatch({ type: "local.suggestion.dismiss" }),
    addComment(comment) {
      const id = get().activeWorkspace;
      if (id) dispatch({ type: "local.comment.add", workspaceId: id, comment: { ...comment, id: `k${++commentSeq}` } });
    },
    removeComment(commentId) {
      const id = get().activeWorkspace;
      if (id) dispatch({ type: "local.comment.remove", workspaceId: id, id: commentId });
    },
    takeComposerFill: () => dispatch({ type: "local.composerFill.taken" }),
    fillComposer: (text) => dispatch({ type: "local.composerFill", text }),
    commentsToChat() {
      const id = get().activeWorkspace;
      if (id) dispatch({ type: "local.comment.toChat", workspaceId: id });
    },
    readTool: (widget, name, args) =>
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
        socket.send({ type: "tool.read", workspaceId, requestId, widget, name, args });
      }),
    getEntry: (entry) => socket?.send({ type: "entry.get", entry, workspaceId: get().activeWorkspace ?? undefined }),
    listFiles: (dir) => socket?.send({ type: "files.list", dir, workspaceId: get().activeWorkspace ?? undefined }),
    getData: (source) => socket?.send({ type: "data.get", source, workspaceId: get().activeWorkspace ?? undefined }),
    listBrowse: (dir) => socket?.send({ type: "fs.list", path: dir }),
    clearBrowse: () => dispatch({ type: "local.browse.clear" }),
    refreshUsage: () => socket?.send({ type: "usage.get" }),
    answerPermission(id, allow, answers) {
      socket?.send({ type: "permission.answer", id, allow, ...(answers ? { answers } : {}) });
      dispatch({ type: "local.permission.answered", id });
    },
  };
});
