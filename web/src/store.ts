import { create } from "zustand";
import type { PackConfirmation, SkillDraft } from "../../shared/maker";
import type { PackManifest } from "../../shared/pack";
import type { ApprovalView, ClientMsg, HarnessInfo, PackSummary, ServerMsg, SourceData } from "../../shared/protocol";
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
  /** role이 tool일 때만. */
  status?: "running" | "done" | "failed";
}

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
  entries: Record<string, { html?: string; error?: string }>;
  files: Record<string, { names: string[]; error?: string }>;
  /** source → 마지막 data.get 결과. 키가 없으면 로딩 중. */
  data: Record<string, DataEntry>;
  connected: boolean;
  packs: PackSummary[];
  harnesses: HarnessInfo[];
  harness: string | null;
  pack: PackManifest | null;
  workspaceDir: string | null;
  secretNames: string[];
  chatRequested: boolean;
  chatReady: boolean;
  streaming: boolean;
  messages: ChatMessage[];
  pendingPermissions: Permission[];
  notice: { kind: NoticeKind; message: string } | null;
}

/** 서버가 보내지 않고 웹이 스스로 상태에 반영하는 사건. */
export type LocalMsg =
  | { type: "local.connected"; connected: boolean }
  | { type: "local.permission.answered"; id: string }
  | { type: "local.harness"; id: string }
  | { type: "local.user"; text: string }
  | { type: "local.chatRequested" }
  | { type: "local.approval.close" }
  | { type: "local.suggestion.dismiss" };

export const initialState = (): State => ({
  connected: false,
  packs: [],
  harnesses: [],
  harness: null,
  pack: null,
  workspaceDir: null,
  secretNames: [],
  chatRequested: false,
  chatReady: false,
  streaming: false,
  messages: [],
  pendingPermissions: [],
  notice: null,
  data: {},
  files: {},
  entries: {},
  approvals: [],
  dialog: null,
  suggestion: null,
  saved: null,
});

export function reduce(s: State, m: ServerMsg | LocalMsg): State {
  switch (m.type) {
    case "local.connected":
      return { ...s, connected: m.connected };
    case "local.harness":
      return { ...s, harness: m.id };
    case "local.chatRequested":
      return { ...s, chatRequested: true };
    case "local.user":
      return { ...s, streaming: true, notice: null, messages: [...s.messages, { role: "user", text: m.text }] };
    case "local.permission.answered":
      return { ...s, pendingPermissions: s.pendingPermissions.filter((p) => p.id !== m.id) };
    case "hello":
      return s;
    case "packs":
      return { ...s, packs: m.list };
    case "harnesses":
      return { ...s, harnesses: m.list };
    case "pack":
      // 팩은 열린 워크스페이스에 얹는다. 서버가 세션을 닫으므로 채팅 상태만 새로 시작한다.
      return { ...s, pack: m.manifest, chatRequested: false, chatReady: false, streaming: false, messages: [], pendingPermissions: [], notice: null, data: {}, files: {}, entries: {}, approvals: [], dialog: null };
    case "workspace.ready":
      return { ...s, data: {}, files: {}, approvals: [], dialog: null, workspaceDir: m.dir, chatRequested: false, chatReady: false, messages: [], pendingPermissions: [], notice: null };
    case "data.result":
      return { ...s, data: { ...s.data, [m.source]: m.error ? { data: m.data, error: m.error } : { data: m.data } } };
    case "files.result":
      return { ...s, files: { ...s.files, [m.dir]: m.error ? { names: m.names, error: m.error } : { names: m.names } } };
    case "entry.result":
      return { ...s, entries: { ...s.entries, [m.entry]: m.error ? { error: m.error } : { html: m.html } } };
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
      return { ...s, secretNames: m.names };
    case "chat.ready":
      return { ...s, chatReady: true, notice: null };
    case "permission.request": {
      const { id, tool, server, input } = m;
      return { ...s, pendingPermissions: [...s.pendingPermissions, { id, tool, server, input }] };
    }
    case "error":
      return { ...s, notice: { kind: "failed", message: m.message } };
    case "chat.event": {
      const e = m.event;
      if (e.type === "text") {
        const last = s.messages.at(-1);
        const messages: ChatMessage[] =
          last?.role === "assistant"
            ? [...s.messages.slice(0, -1), { role: "assistant", text: last.text + e.text }]
            : [...s.messages, { role: "assistant", text: e.text }];
        return { ...s, messages };
      }
      if (e.type === "tool") {
        if (e.status === "started") return { ...s, messages: [...s.messages, { role: "tool", text: e.name, status: "running" }] };
        // 같은 이름이 겹치면 먼저 시작한 것부터 끝난다.
        const i = s.messages.findIndex((x) => x.role === "tool" && x.text === e.name && x.status === "running");
        if (i < 0) return s;
        const messages = s.messages.slice();
        messages[i] = { ...messages[i]!, status: e.status === "completed" ? "done" : "failed" };
        return { ...s, messages };
      }
      if (e.type === "done") return { ...s, streaming: false };
      return { ...s, streaming: false, notice: { kind: e.kind, message: e.message } };
    }
  }
}

interface Actions {
  connect(): void;
  selectPack(packId: string): void;
  chooseHarness(id: string): void;
  openWorkspace(dir: string, create: boolean): void;
  setSecret(name: string, value: string): void;
  openChat(): void;
  sendChat(text: string): void;
  interrupt(): void;
  answerPermission(id: string, allow: boolean): void;
  listApprovals(): void;
  openApproval(id: string): void;
  approve(id: string, nonce: string): void;
  rejectApproval(id: string): void;
  closeApproval(): void;
  saveSkill(draft: SkillDraft): void;
  writePack(draft: PackManifest, confirmed: PackConfirmation): void;
  dismissSuggestion(): void;
  getData(source: string): void;
  listFiles(dir: string): void;
  getEntry(entry: string): void;
}

let socket: { send(m: ClientMsg): void } | undefined;

export const useStore = create<State & Actions>((set, get) => {
  const dispatch = (m: ServerMsg | LocalMsg) => set((s) => reduce(s, m));
  return {
    ...initialState(),
    connect() {
      if (socket) return;
      socket = connectSocket(dispatch, (connected) => dispatch({ type: "local.connected", connected }));
    },
    selectPack: (packId) => socket?.send({ type: "pack.select", packId }),
    chooseHarness: (id) => dispatch({ type: "local.harness", id }),
    openWorkspace: (dir, create) => socket?.send({ type: create ? "workspace.create" : "workspace.open", dir }),
    setSecret: (name, value) => socket?.send({ type: "secret.set", name, value }),
    openChat() {
      const { harness } = get();
      if (!harness) return;
      dispatch({ type: "local.chatRequested" });
      socket?.send({ type: "chat.open", harness });
    },
    sendChat(text) {
      dispatch({ type: "local.user", text });
      socket?.send({ type: "chat.send", text });
    },
    interrupt: () => socket?.send({ type: "chat.interrupt" }),
    listApprovals: () => socket?.send({ type: "approval.list" }),
    openApproval: (id) => socket?.send({ type: "approval.open", id }),
    approve: (id, nonce) => socket?.send({ type: "approval.approve", id, nonce }),
    rejectApproval: (id) => socket?.send({ type: "approval.reject", id }),
    closeApproval: () => dispatch({ type: "local.approval.close" }),
    saveSkill: (draft) => socket?.send({ type: "skill.save", draft }),
    writePack: (draft, confirmed) => socket?.send({ type: "pack.write", draft, confirmed }),
    dismissSuggestion: () => dispatch({ type: "local.suggestion.dismiss" }),
    getEntry: (entry) => socket?.send({ type: "entry.get", entry }),
    listFiles: (dir) => socket?.send({ type: "files.list", dir }),
    getData: (source) => socket?.send({ type: "data.get", source }),
    answerPermission(id, allow) {
      socket?.send({ type: "permission.answer", id, allow });
      dispatch({ type: "local.permission.answered", id });
    },
  };
});
