import { listCommands } from "./commands/list";
import { listDir, readSource } from "./data/source";
import { listAllFiles, listTree, viewFile } from "./files/view";
import { listBrowseDir } from "./fs/browse";
import { MAKER_INSTRUCTION, packInstruction } from "./maker/instruction";
import { parseMarkers } from "./maker/markers";
import { writePack } from "./maker/packWriter";
import { gitDiff, gitStatus } from "./git/status";
import { loadPack } from "./packs/loader";
import { createPackReader, type Connect, type PackReader } from "./packs/reader";
import { startRecords, type RecordClock } from "./packs/records";
import { mcpFingerprint, packDiff, trustFingerprint, TrustStore } from "./packs/trust";
import { watchPack } from "./packs/watch";
import { saveSkill } from "./skills/store";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { BRAND } from "../shared/brand";
import type { LoadedPack, PackManifest } from "../shared/pack";
import type { ClientMsg, HarnessInfo, ServerMsg, SessionSummary, TranscriptItem, UsageLimits } from "../shared/protocol";
import { ApprovalQueue } from "./approvals/queue";
import { SpendLedger } from "./approvals/spend";
import type { GatewayInfo, SecretStore } from "./gateway/gateway";
import type { startGateway } from "./gateway/gateway";
import { getGuard, type CommitRequest, type Read } from "./guards";
import { inspectMcpExposure } from "./harness/exposure";
import { PERMISSION_MODES, type ChatSession, type OpenSessionOptions, type PermissionReply } from "./harness/manager";
import { Terminals } from "./terminal/terminals";
import { attachPack, createBlankPack, createWorkspace, openWorkspace, packDir, readWorkspacePack, type Workspace } from "./workspace/workspace";

export interface ConnectionDeps {
  packs: LoadedPack[];
  secrets: SecretStore;
  harness: { list(): HarnessInfo[]; open(o: OpenSessionOptions): ChatSession };
  startGateway: typeof startGateway;
  /** 마법사로 만든 팩을 저장하는 폴더(팩 id별 하위 폴더). 없으면 pack.write를 거부한다. */
  userPacksDir?: string;
  /** dir 없이 workspace.open할 때 여는 폴더. 없으면 홈 아래 BRAND.settingsDir 이름(`~/gaon`). */
  defaultWorkspaceDir?: string;
  /** prepare 호출을 승인 요청으로 바꾸는 팩별 변환기(금액 환산). 없으면 게이트웨이 기본값(fail closed). */
  toRequest?: (tool: string, args: Record<string, unknown>, preview: unknown, read: Read) => CommitRequest | Promise<CommitRequest>;
  /** 터미널 셸. 없으면 $SHELL. 테스트에서 rc 파일 영향 없는 셸을 쓰려고 받는다. */
  shell?: string;
  /** Claude 요금제 사용량 조회. 없으면 usage.get을 무시한다. */
  usage?: () => Promise<UsageLimits | null>;
  /** 작업 폴더의 지난 세션 목록과 내용. strip은 첫 메시지 앞의 가온 안내문. */
  history?: {
    list(cwd: string, strip: string): Promise<SessionSummary[]>;
    read(cwd: string, id: string, strip: string): Promise<{ items: TranscriptItem[] } | null>;
  };
  /** 워크스페이스별로 승인한 팩 지문. 없으면 메모리에만 둔다(재시작하면 다시 확인받는다). */
  trust?: TrustStore;
  /** 위젯 tool.read가 쓰는 업스트림 연결. 테스트에서 가짜를 넣는다. */
  connectUpstream?: Connect;
  /** 팩 records의 시계. 테스트에서 가짜를 넣는다. */
  recordClock?: RecordClock;
}

const DEFAULT_CHAT = "main";

/** 채팅 하나: 세션과 그 세션 전용 게이트웨이·승인 대기열. */
interface Chat {
  session: ChatSession;
  gateway?: GatewayInfo;
  queue?: ApprovalQueue;
  spend?: SpendLedger;
  busy: boolean;
  instructed: boolean;
}
interface OpenWorkspace {
  ws: Workspace;
  chats: Map<string, Chat>;
  /** 워크스페이스에 붙은 팩(dir = <ws>/.gaon/pack). */
  pack?: LoadedPack;
  /** 승인을 기다리는 팩 변경(pack.confirm을 보냄). 승인 전에는 pack을 그대로 쓴다. */
  pending?: LoadedPack;
  /** .gaon/pack 감시를 멈춘다. */
  unwatch?: () => void;
  /** 위젯 tool.read용 조회기. 처음 조회할 때 만들고, 팩의 mcp가 바뀌거나 워크스페이스를 닫으면 닫는다. */
  reader?: PackReader;
  /** 팩 records 주기 기록을 멈춘다. 팩을 반영할 때마다 새로 시작한다. */
  stopRecords?: () => void;
}
interface PendingPermission {
  resolve: (reply: PermissionReply) => void;
  workspaceId: string;
  chatId: string;
}

/** WebSocket 한 연결의 상태와 메시지 처리. 전송 수단은 send 콜백으로 주입한다. */
export class Connection {
  /** 열린 워크스페이스. 키 = workspace.dir(= 프로토콜의 workspaceId). */
  private workspaces = new Map<string, OpenWorkspace>();
  /** 메시지가 workspaceId를 생략했을 때 쓰는, 마지막으로 연 워크스페이스. */
  private active?: string;
  private permissions = new Map<string, PendingPermission>();
  private terminals: Terminals;
  private trust: TrustStore;

  constructor(private send: (m: ServerMsg) => void, private deps: ConnectionDeps) {
    this.trust = deps.trust ?? new TrustStore();
    this.terminals = new Terminals(
      {
        onData: (termId, data) => this.send({ type: "term.data", termId, data }),
        onExit: (termId) => this.send({ type: "term.exit", termId }),
      },
      deps.shell,
    );
  }

  /** 열려 있는 채팅 중 첫 승인 대기열(팩 채팅이 하나일 때의 편의 접근자). */
  get queue(): ApprovalQueue | undefined {
    return this.queues()[0];
  }

  private queues(): ApprovalQueue[] {
    const out: ApprovalQueue[] = [];
    for (const w of this.workspaces.values()) for (const c of w.chats.values()) if (c.queue) out.push(c.queue);
    return out;
  }

  /** 승인 id가 속한 채팅을 찾는다. 대기열마다 id를 따로 발급하므로 목록으로 찾는다. */
  private chatOfApproval(id: string): Chat {
    for (const w of this.workspaces.values()) for (const c of w.chats.values()) if (c.queue?.list().some((a) => a.id === id)) return c;
    throw new Error("승인 대기열이 없습니다. 채팅을 먼저 여세요");
  }

  /** 비밀값은 팩 id로 이름을 한정한다: 다른 팩이 같은 이름의 비밀을 읽거나 주입받지 못한다. */
  private packSecrets(pack: LoadedPack): SecretStore {
    const key = (n: string) => `${pack.manifest.id}:${n}`;
    return { get: (n) => this.deps.secrets.get(key(n)), set: (n, v) => this.deps.secrets.set(key(n), v) };
  }

  start(): void {
    this.send({ type: "packs", list: this.deps.packs.map(({ manifest: m }) => ({ id: m.id, name: m.name, description: m.description })) });
    this.send({ type: "harnesses", list: this.deps.harness.list() });
  }

  async handle(msg: ClientMsg): Promise<void> {
    try {
      await this.dispatch(msg);
    } catch (e) {
      this.send({ type: "error", message: e instanceof Error ? e.message : String(e) });
    }
  }

  private findPack(id: string): LoadedPack {
    const pack = this.deps.packs.find((p) => p.manifest.id === id);
    if (!pack) throw new Error(`없는 팩: ${id}`);
    return pack;
  }

  private requireWorkspacePack(id?: string): { id: string; pack: LoadedPack } {
    const w = this.requireWorkspace(id);
    if (!w.pack) throw new Error("이 워크스페이스에 붙은 팩이 없습니다");
    return { id: w.id, pack: w.pack };
  }

  private requireWorkspace(id?: string): { id: string } & OpenWorkspace {
    const key = id ?? this.active;
    const w = key === undefined ? undefined : this.workspaces.get(key);
    if (!key || !w) throw new Error("워크스페이스를 먼저 여세요");
    return { id: key, ...w };
  }

  /** 팩을 막 붙였을 때(pack.attach·pack.create). 사용자가 고른 것이므로 그 지문을 승인본으로 둔다. */
  private async afterAttach(id: string, manifest: PackManifest): Promise<void> {
    await this.trust.set(id, trustFingerprint(manifest));
    const open = this.workspaces.get(id)!;
    // 게이트웨이·MCP가 바뀌므로 이 워크스페이스의 세션만 다시 열게 한다.
    for (const chatId of [...open.chats.keys()]) await this.closeChat(id, chatId);
    await this.reloadPack(id, open);
    return this.watch(id, open);
  }

  private async defaultDir(): Promise<string> {
    const dir = this.deps.defaultWorkspaceDir ?? path.join(homedir(), BRAND.settingsDir.slice(1));
    await mkdir(dir, { recursive: true });
    return dir;
  }

  private async addWorkspace(ws: Workspace): Promise<void> {
    const known = this.workspaces.get(ws.dir);
    const w: OpenWorkspace = known ?? { ws, chats: new Map() };
    if (!known) this.workspaces.set(ws.dir, w);
    this.active = ws.dir;
    this.send({ type: "workspace.ready", dir: ws.dir, workspaceId: ws.dir });
    if (known) return this.sendPack(ws.dir, w);
    await this.reloadPack(ws.dir, w);
    await this.watch(ws.dir, w);
  }

  /** .gaon/pack이 있으면 감시를 시작한다. 파일이 바뀌면 reloadPack. */
  private async watch(id: string, w: OpenWorkspace): Promise<void> {
    const dir = packDir(w.ws);
    if (w.unwatch || !(await stat(dir).catch(() => null))) return;
    w.unwatch = watchPack(dir, () => void this.reloadPack(id, w).catch((e) => this.send({ type: "error", message: String(e) })));
  }

  /**
   * .gaon/pack을 다시 읽어 반영한다. 깨졌으면 이전 정상본을 유지하고 error를 보낸다.
   * 승인이 필요한 부분(id·mcp·guard·secrets)이 승인본과 다르면 반영하지 않고 pack.confirm으로 묻는다.
   * 지문을 워크스페이스 밖(TrustStore)에 두므로 에이전트가 pack.json만 고쳐서는 MCP·가드를 바꾸지 못한다.
   */
  private async reloadPack(id: string, w: OpenWorkspace): Promise<void> {
    let next: LoadedPack | null;
    try {
      next = await readWorkspacePack(w.ws);
    } catch (e) {
      this.send({ type: "pack", workspaceId: id, manifest: w.pack?.manifest ?? null, error: e instanceof Error ? e.message : String(e) });
      return;
    }
    if (!next) return;
    // id는 비밀값을 찾는 이름이라, 열린 팩의 id를 바꿔 다른 팩의 비밀값을 받아 가지 못하게 아예 막는다.
    if (w.pack && next.manifest.id !== w.pack.manifest.id) {
      this.send({ type: "pack", workspaceId: id, manifest: w.pack.manifest, error: `팩 id는 바꿀 수 없습니다: ${w.pack.manifest.id} → ${next.manifest.id}` });
      return;
    }
    const fingerprint = trustFingerprint(next.manifest);
    if (fingerprint !== (await this.trust.get(id))) {
      w.pending = next;
      this.send({ type: "pack.confirm", workspaceId: id, fingerprint, diff: packDiff(w.pack?.manifest, next.manifest) });
      return;
    }
    const reset = !!w.pack && mcpFingerprint(w.pack.manifest) !== mcpFingerprint(next.manifest);
    return this.applyPack(id, w, next, reset);
  }

  /** 팩을 반영한다. reset이면 MCP·게이트웨이가 바뀌므로 그 워크스페이스의 채팅을 닫는다. */
  private async applyPack(id: string, w: OpenWorkspace, pack: LoadedPack, reset: boolean): Promise<void> {
    w.pending = undefined;
    const prev = w.pack;
    // 기다리는 사이에 온 tool.read가 이전 팩으로 조회기를 만들지 않게 팩을 먼저 바꾸고 이전 조회기를 닫는다.
    w.pack = pack;
    if (!prev || mcpFingerprint(prev.manifest) !== mcpFingerprint(pack.manifest)) await this.dropReader(w);
    this.restartRecords(id, w);
    if (reset) for (const chatId of [...w.chats.keys()]) await this.closeChat(id, chatId);
    this.send({ type: "pack", workspaceId: id, manifest: pack.manifest, ...(reset ? { reset: true as const } : {}) });
    return this.sendSecrets(id, pack);
  }

  private async dropReader(w: OpenWorkspace): Promise<void> {
    w.stopRecords?.();
    w.stopRecords = undefined;
    const r = w.reader;
    w.reader = undefined;
    await r?.close();
  }

  /** 팩의 records를 (다시) 시작한다. 조회기는 위젯과 같이 쓰고, 위젯 이름 대신 "records:<이름>"으로 간격을 따로 센다. */
  private restartRecords(id: string, w: OpenWorkspace): void {
    w.stopRecords?.();
    w.stopRecords = undefined;
    const { records, mcp } = w.pack!.manifest;
    if (!records?.length || !mcp) return;
    w.stopRecords = startRecords(w.ws.dir, records, (tool, args, name) => {
      w.reader ??= createPackReader(mcp, this.packSecrets(w.pack!), { connect: this.deps.connectUpstream });
      return w.reader.read(`records:${name}`, tool, args);
    }, { ...this.deps.recordClock, onError: (message) => this.send({ type: "error", message: `[${id}] ${message}` }) });
  }

  /** 팩이 붙은 워크스페이스면 매니페스트와 저장된 비밀 이름을 보낸다. */
  private async sendPack(workspaceId: string, w: OpenWorkspace): Promise<void> {
    if (!w.pack) return;
    this.send({ type: "pack", workspaceId, manifest: w.pack.manifest });
    return this.sendSecrets(workspaceId, w.pack);
  }

  private async dispatch(msg: ClientMsg): Promise<void> {
    switch (msg.type) {
      case "ping":
        return;
      case "pack.attach": {
        const w = this.requireWorkspace(msg.workspaceId);
        const pack = this.findPack(msg.packId);
        await attachPack(w.ws, pack);
        return this.afterAttach(w.id, pack.manifest);
      }
      case "pack.create": {
        const w = this.requireWorkspace(msg.workspaceId);
        const name = msg.name.trim();
        if (!name) throw new Error("팩 이름을 입력하세요");
        // id는 비밀값 네임스페이스라 다른 팩과 겹치지 않게 시각으로 만든다.
        return this.afterAttach(w.id, await createBlankPack(w.ws, `my-${Date.now().toString(36)}`, name));
      }
      case "pack.trust": {
        const w = this.workspaces.get(msg.workspaceId);
        if (!w?.pending) throw new Error("승인을 기다리는 팩 변경이 없습니다");
        const fingerprint = trustFingerprint(w.pending.manifest);
        if (fingerprint !== msg.fingerprint) throw new Error("확인 창을 띄운 뒤 팩이 다시 바뀌었습니다. 새 확인 창을 보고 승인하세요");
        await this.trust.set(msg.workspaceId, fingerprint);
        return this.applyPack(msg.workspaceId, w, w.pending, true);
      }
      case "workspace.open":
        return this.addWorkspace(await openWorkspace(msg.dir ?? (await this.defaultDir())));
      case "workspace.create": {
        const pack = this.findPack(msg.packId);
        const ws = await createWorkspace(msg.dir, pack);
        await attachPack(ws, pack);
        await this.trust.set(ws.dir, trustFingerprint(pack.manifest));
        return this.addWorkspace(ws);
      }
      case "workspace.close": {
        const w = this.workspaces.get(msg.workspaceId);
        if (!w) return;
        for (const chatId of [...w.chats.keys()]) await this.closeChat(msg.workspaceId, chatId);
        this.terminals.closeWorkspace(msg.workspaceId);
        w.unwatch?.();
        await this.dropReader(w);
        this.workspaces.delete(msg.workspaceId);
        if (this.active === msg.workspaceId) this.active = [...this.workspaces.keys()].at(-1);
        this.send({ type: "workspace.closed", workspaceId: msg.workspaceId });
        return;
      }
      case "secret.set": {
        const { id, pack } = this.requireWorkspacePack(msg.workspaceId);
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
        const { id: workspaceId, pack } = this.requireWorkspacePack(msg.workspaceId);
        const abs = path.resolve(pack.dir, msg.entry);
        const rel = path.relative(pack.dir, abs);
        if (path.isAbsolute(msg.entry) || rel.startsWith("..") || path.isAbsolute(rel)) {
          this.send({ type: "entry.result", workspaceId, entry: msg.entry, error: `팩 폴더 밖 경로: ${msg.entry}` });
          return;
        }
        try {
          this.send({ type: "entry.result", workspaceId, entry: msg.entry, html: await readFile(abs, "utf8") });
        } catch (e) {
          this.send({ type: "entry.result", workspaceId, entry: msg.entry, error: e instanceof Error ? e.message : String(e) });
        }
        return;
      }
      case "tool.read": {
        // requireWorkspace는 사본을 돌려주므로 reader를 남기려면 원본을 꺼낸다.
        const w = this.workspaces.get(this.requireWorkspace(msg.workspaceId).id)!;
        try {
          const mcp = w.pack?.manifest.mcp;
          if (!mcp) throw new Error("이 워크스페이스의 팩에 MCP가 없습니다");
          // 브리지(클라이언트)의 검사와 별개로, 신뢰한 매니페스트에서 위젯이 tool.read와 이 도구를 선언했는지 본다.
          const widget = w.pack!.manifest.tabs.flatMap((t) => t.widgets).find((x) => x.type === "custom" && x.entry === msg.widget);
          if (widget?.type !== "custom" || !widget.permissions.includes("tool.read") || !widget.tools?.includes(msg.name)) {
            throw new Error(`위젯 ${msg.widget}이 선언하지 않은 도구입니다: ${msg.name}`);
          }
          w.reader ??= createPackReader(mcp, this.packSecrets(w.pack!), { connect: this.deps.connectUpstream });
          this.send({ type: "tool.result", requestId: msg.requestId, result: await w.reader.read(msg.widget, msg.name, msg.args ?? {}) });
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
        const chat = this.chatOfApproval(msg.id);
        const { nonce, approval } = chat.queue!.openDialog(msg.id);
        return this.send({ type: "approval.opened", id: msg.id, nonce, approval, weekSpentKrw: await chat.spend!.weekTotal() });
      }
      case "approval.approve":
        await this.chatOfApproval(msg.id).queue!.approve(msg.id, msg.nonce);
        return;
      case "approval.reject":
        this.chatOfApproval(msg.id).queue!.reject(msg.id);
        return;
      case "skill.save": {
        const { ws } = this.requireWorkspace(msg.workspaceId);
        await saveSkill(ws, msg.draft);
        this.send({ type: "skill.saved", name: msg.draft.name });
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
        return this.openChat(msg.harness, msg.workspaceId, msg.chatId ?? DEFAULT_CHAT, msg.resume);
      case "chat.send": {
        const w = this.requireWorkspace(msg.workspaceId);
        const chatId = msg.chatId ?? DEFAULT_CHAT;
        const chat = w.chats.get(chatId);
        if (!chat) throw new Error("채팅이 열려 있지 않습니다");
        if (chat.busy) throw new Error("이전 응답이 끝나지 않았습니다");
        chat.busy = true;
        try {
          const text = chat.instructed ? msg.text : MAKER_INSTRUCTION + (w.pack ? packInstruction() : "") + msg.text;
          chat.instructed = true;
          let reply = "";
          for await (const event of chat.session.send(text, msg.images)) {
            if (event.type === "text") reply += event.text;
            this.send({ type: "chat.event", workspaceId: w.id, chatId, event });
          }
          for (const m of parseMarkers(reply)) this.send({ type: "maker.suggest", skill: m.skillSuggest, pack: m.packDraft });
        } finally {
          chat.busy = false;
        }
        return;
      }
      case "chat.interrupt": {
        const w = this.requireWorkspace(msg.workspaceId);
        await w.chats.get(msg.chatId ?? DEFAULT_CHAT)?.session.interrupt();
        return;
      }
      case "chat.close": {
        const w = this.requireWorkspace(msg.workspaceId);
        return this.closeChat(w.id, msg.chatId ?? DEFAULT_CHAT);
      }
      case "chat.configure": {
        const w = this.requireWorkspace(msg.workspaceId);
        const mode = msg.settings.permissionMode;
        // 웹소켓 값을 그대로 SDK에 넘기지 않는다.
        if (mode && !PERMISSION_MODES.includes(mode)) throw new Error(`알 수 없는 권한 모드: ${mode}`);
        w.chats.get(msg.chatId ?? DEFAULT_CHAT)?.session.configure?.(msg.settings);
        return;
      }
      case "permission.answer": {
        const { answers } = msg;
        if (answers !== undefined && (typeof answers !== "object" || answers === null || Object.values(answers).some((v) => typeof v !== "string"))) {
          throw new Error("answers는 질문 → 문자열 맵이어야 합니다");
        }
        this.permissions.get(msg.id)?.resolve(answers ? { allow: msg.allow, answers } : { allow: msg.allow });
        this.permissions.delete(msg.id);
        return;
      }
      case "term.open": {
        const w = this.requireWorkspace(msg.workspaceId);
        const replay = this.terminals.open(msg.termId, w.id, w.ws.dir, msg.cols, msg.rows);
        if (replay) this.send({ type: "term.data", termId: msg.termId, data: replay, replay: true });
        return;
      }
      case "term.input":
        if (typeof msg.data === "string") this.terminals.write(msg.termId, msg.data);
        return;
      case "term.resize":
        return this.terminals.resize(msg.termId, msg.cols, msg.rows);
      case "term.close":
        return this.terminals.close(msg.termId);
      case "usage.get": {
        const claude = await this.deps.usage?.();
        if (claude) this.send({ type: "usage", claude });
        return;
      }
      case "commands.list": {
        const w = this.requireWorkspace(msg.workspaceId);
        this.send({ type: "commands", workspaceId: w.id, list: await listCommands(w.ws) });
        return;
      }
      case "git.status": {
        const w = this.requireWorkspace(msg.workspaceId);
        this.send({ type: "git", workspaceId: w.id, status: await gitStatus(w.ws.dir) });
        return;
      }
      case "git.diff": {
        const w = this.requireWorkspace(msg.workspaceId);
        this.send({ type: "git.diff", workspaceId: w.id, path: msg.path, diff: await gitDiff(w.ws.dir, msg.path) });
        return;
      }
      case "tree.list": {
        const w = this.requireWorkspace(msg.workspaceId);
        try {
          this.send({ type: "tree", workspaceId: w.id, dir: msg.dir, names: await listTree(w.ws, msg.dir) });
        } catch (e) {
          this.send({ type: "tree", workspaceId: w.id, dir: msg.dir, names: [], error: e instanceof Error ? e.message : String(e) });
        }
        return;
      }
      case "file.view": {
        const w = this.requireWorkspace(msg.workspaceId);
        try {
          this.send({ type: "file.view", workspaceId: w.id, path: msg.path, view: await viewFile(w.ws, msg.path) });
        } catch (e) {
          this.send({ type: "file.view", workspaceId: w.id, path: msg.path, error: e instanceof Error ? e.message : String(e) });
        }
        return;
      }
      case "files.all": {
        const w = this.requireWorkspace(msg.workspaceId);
        this.send({ type: "files.all", workspaceId: w.id, ...(await listAllFiles(w.ws)) });
        return;
      }
      case "history.list": {
        const w = this.requireWorkspace(msg.workspaceId);
        const sessions = (await this.deps.history?.list(w.ws.dir, MAKER_INSTRUCTION)) ?? [];
        this.send({ type: "history", workspaceId: w.id, sessions });
        return;
      }
    }
  }

  private async sendSecrets(workspaceId: string, pack: LoadedPack): Promise<void> {
    const names: string[] = [];
    for (const n of pack.manifest.secrets ?? []) if ((await this.packSecrets(pack).get(n)) !== undefined) names.push(n);
    this.send({ type: "secrets", workspaceId, names });
  }

  private async openChat(harness: string, workspaceId: string | undefined, chatId: string, resume?: string): Promise<void> {
    const w = this.requireWorkspace(workspaceId);
    const { pack } = w;
    const { ws } = w;
    await this.closeChat(w.id, chatId);

    const exposure = await inspectMcpExposure(ws, pack?.manifest.mcp);
    if (!exposure.ok) {
      this.send({ type: "chat.event", workspaceId: w.id, chatId, event: { type: "error", kind: "refused", message: exposure.reasons.join("\n") } });
      return;
    }

    let gateway: GatewayInfo | undefined;
    let queue: ApprovalQueue | undefined;
    let spend: SpendLedger | undefined;
    if (pack?.manifest.mcp) {
      spend = new SpendLedger(ws.settingsDir);
      const ledger = spend;
      // 큐의 execute가 게이트웨이를, 게이트웨이가 큐를 필요로 하는 순환은 클로저로 푼다.
      let gw: GatewayInfo | undefined;
      const guard = getGuard(pack.manifest.guard);
      queue = new ApprovalQueue({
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
      gateway = gw;
    }

    const session = this.deps.harness.open({
      harness,
      cwd: ws.dir,
      mcp: pack?.manifest.mcp,
      gateway: gateway && { url: gateway.url, headers: gateway.headers, allowedTools: gateway.allowedTools },
      askPermission: (req) => this.askPermission(w.id, chatId, req),
      ...(resume ? { resume } : {}),
    });
    // 이어 연 세션은 처음 열 때 이미 안내문을 받았다.
    w.chats.set(chatId, { session, gateway, queue, spend, busy: false, instructed: !!resume });
    if (resume) {
      const past = await this.deps.history?.read(ws.dir, resume, MAKER_INSTRUCTION);
      if (past) this.send({ type: "chat.transcript", workspaceId: w.id, chatId, items: past.items });
    }
    this.send({ type: "chat.ready", workspaceId: w.id, chatId });
    const options = await session.options?.();
    if (options) this.send({ type: "chat.options", workspaceId: w.id, chatId, ...options });
  }

  private askPermission(workspaceId: string, chatId: string, req: { tool: string; server?: string; input?: unknown }): Promise<PermissionReply> {
    const id = randomUUID();
    return new Promise((resolve) => {
      this.permissions.set(id, { resolve, workspaceId, chatId });
      this.send({ type: "permission.request", workspaceId, chatId, id, ...req });
    });
  }

  private async closeChat(workspaceId: string, chatId: string): Promise<void> {
    const w = this.workspaces.get(workspaceId);
    const chat = w?.chats.get(chatId);
    if (!w || !chat) return;
    w.chats.delete(chatId);
    for (const [id, p] of this.permissions) {
      if (p.workspaceId === workspaceId && p.chatId === chatId) {
        p.resolve({ allow: false });
        this.permissions.delete(id);
      }
    }
    await chat.session.close();
    await chat.gateway?.close();
  }

  private async closeAllChats(): Promise<void> {
    for (const [workspaceId, w] of this.workspaces) for (const chatId of [...w.chats.keys()]) await this.closeChat(workspaceId, chatId);
  }

  async close(): Promise<void> {
    this.terminals.closeAll();
    for (const w of this.workspaces.values()) {
      w.unwatch?.();
      await this.dropReader(w);
    }
    await this.closeAllChats();
  }
}
