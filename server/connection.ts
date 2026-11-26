import { listDir, readSource } from "./data/source";
import { MAKER_INSTRUCTION } from "./maker/instruction";
import { parseMarkers } from "./maker/markers";
import { writePack } from "./maker/packWriter";
import { loadPack } from "./packs/loader";
import { saveSkill } from "./skills/store";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { LoadedPack } from "../shared/pack";
import type { ClientMsg, HarnessInfo, ServerMsg } from "../shared/protocol";
import { ApprovalQueue } from "./approvals/queue";
import { SpendLedger } from "./approvals/spend";
import type { GatewayInfo, SecretStore } from "./gateway/gateway";
import type { startGateway } from "./gateway/gateway";
import { getGuard, type CommitRequest, type Read } from "./guards";
import { inspectMcpExposure } from "./harness/exposure";
import type { ChatSession, OpenSessionOptions } from "./harness/manager";
import { createWorkspace, openWorkspace, type Workspace } from "./workspace/workspace";

export interface ConnectionDeps {
  packs: LoadedPack[];
  secrets: SecretStore;
  harness: { list(): HarnessInfo[]; open(o: OpenSessionOptions): ChatSession };
  startGateway: typeof startGateway;
  /** 마법사로 만든 팩을 저장하는 폴더(팩 id별 하위 폴더). 없으면 pack.write를 거부한다. */
  userPacksDir?: string;
  /** prepare 호출을 승인 요청으로 바꾸는 팩별 변환기(금액 환산). 없으면 게이트웨이 기본값(fail closed). */
  toRequest?: (tool: string, args: Record<string, unknown>, preview: unknown, read: Read) => CommitRequest | Promise<CommitRequest>;
}

/** WebSocket 한 연결의 상태와 메시지 처리. 전송 수단은 send 콜백으로 주입한다. */
export class Connection {
  private pack?: LoadedPack;
  private ws?: Workspace;
  private session?: ChatSession;
  private gateway?: GatewayInfo;
  private busy = false;
  private instructed = false;
  private permissions = new Map<string, (allow: boolean) => void>();
  /** Task 14가 승인 메시지에 연결한다. */
  queue?: ApprovalQueue;
  private spend?: SpendLedger;

  constructor(private send: (m: ServerMsg) => void, private deps: ConnectionDeps) {}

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

  private requireQueue(): ApprovalQueue {
    if (!this.queue) throw new Error("승인 대기열이 없습니다. 채팅을 먼저 여세요");
    return this.queue;
  }

  private requirePack(): LoadedPack {
    if (!this.pack) throw new Error("팩을 먼저 선택하세요");
    return this.pack;
  }

  private async dispatch(msg: ClientMsg): Promise<void> {
    switch (msg.type) {
      case "ping":
        return;
      case "pack.select": {
        const pack = this.deps.packs.find((p) => p.manifest.id === msg.packId);
        if (!pack) throw new Error(`없는 팩: ${msg.packId}`);
        await this.closeSession();
        this.pack = pack;
        this.send({ type: "pack", manifest: pack.manifest });
        return this.sendSecrets();
      }
      case "workspace.open":
      case "workspace.create": {
        await this.closeSession();
        this.ws = await (msg.type === "workspace.open" ? openWorkspace(msg.dir) : createWorkspace(msg.dir, this.requirePack()));
        this.send({ type: "workspace.ready", dir: this.ws.dir });
        return;
      }
      case "secret.set": {
        const pack = this.requirePack();
        if (!pack.manifest.secrets?.includes(msg.name)) throw new Error(`이 팩이 선언하지 않은 비밀: ${msg.name}`);
        await this.packSecrets(pack).set(msg.name, msg.value);
        return this.sendSecrets();
      }
      case "data.get": {
        if (!this.ws) throw new Error("워크스페이스를 먼저 여세요");
        try {
          this.send({ type: "data.result", source: msg.source, data: await readSource(this.ws, msg.source) });
        } catch (e) {
          this.send({ type: "data.result", source: msg.source, data: null, error: e instanceof Error ? e.message : String(e) });
        }
        return;
      }
      case "files.list": {
        if (!this.ws) throw new Error("워크스페이스를 먼저 여세요");
        try {
          this.send({ type: "files.result", dir: msg.dir, names: await listDir(this.ws, msg.dir) });
        } catch (e) {
          this.send({ type: "files.result", dir: msg.dir, names: [], error: e instanceof Error ? e.message : String(e) });
        }
        return;
      }
      case "entry.get": {
        const pack = this.requirePack();
        const abs = path.resolve(pack.dir, msg.entry);
        const rel = path.relative(pack.dir, abs);
        if (path.isAbsolute(msg.entry) || rel.startsWith("..") || path.isAbsolute(rel)) {
          this.send({ type: "entry.result", entry: msg.entry, error: `팩 폴더 밖 경로: ${msg.entry}` });
          return;
        }
        try {
          this.send({ type: "entry.result", entry: msg.entry, html: await readFile(abs, "utf8") });
        } catch (e) {
          this.send({ type: "entry.result", entry: msg.entry, error: e instanceof Error ? e.message : String(e) });
        }
        return;
      }
      case "approval.list":
        return this.send({ type: "approval.list", items: this.requireQueue().list() });
      case "approval.open": {
        const { nonce, approval } = this.requireQueue().openDialog(msg.id);
        return this.send({ type: "approval.opened", id: msg.id, nonce, approval, weekSpentKrw: await this.spend!.weekTotal() });
      }
      case "approval.approve":
        await this.requireQueue().approve(msg.id, msg.nonce);
        return;
      case "approval.reject":
        this.requireQueue().reject(msg.id);
        return;
      case "skill.save": {
        if (!this.ws) throw new Error("워크스페이스를 먼저 여세요");
        await saveSkill(this.ws, msg.draft);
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
        return this.openChat(msg.harness);
      case "chat.send": {
        if (!this.session) throw new Error("채팅이 열려 있지 않습니다");
        if (this.busy) throw new Error("이전 응답이 끝나지 않았습니다");
        this.busy = true;
        try {
          const text = this.instructed ? msg.text : MAKER_INSTRUCTION + msg.text;
          this.instructed = true;
          let reply = "";
          for await (const event of this.session.send(text)) {
            if (event.type === "text") reply += event.text;
            this.send({ type: "chat.event", event });
          }
          for (const m of parseMarkers(reply)) this.send({ type: "maker.suggest", skill: m.skillSuggest, pack: m.packDraft });
        } finally {
          this.busy = false;
        }
        return;
      }
      case "chat.interrupt":
        await this.session?.interrupt();
        return;
      case "permission.answer":
        this.permissions.get(msg.id)?.(msg.allow);
        this.permissions.delete(msg.id);
        return;
    }
  }

  private async sendSecrets(): Promise<void> {
    const declared = this.pack?.manifest.secrets ?? [];
    const names: string[] = [];
    for (const n of declared) if ((await this.packSecrets(this.pack!).get(n)) !== undefined) names.push(n);
    this.send({ type: "secrets", names });
  }

  private async openChat(harness: string): Promise<void> {
    const pack = this.pack;
    const ws = this.ws;
    if (!ws) throw new Error("워크스페이스를 먼저 여세요");
    await this.closeSession();

    const exposure = await inspectMcpExposure(ws, pack?.manifest.mcp);
    if (!exposure.ok) {
      this.send({ type: "chat.event", event: { type: "error", kind: "refused", message: exposure.reasons.join("\n") } });
      return;
    }

    if (pack?.manifest.mcp) {
      const spend = new SpendLedger(ws.settingsDir);
      this.spend = spend;
      // 큐의 execute가 게이트웨이를, 게이트웨이가 큐를 필요로 하는 순환은 클로저로 푼다.
      let gw: GatewayInfo | undefined;
      const guard = getGuard(pack.manifest.guard);
      const queue = new ApprovalQueue({
        guard,
        ws,
        weekSpentKrw: async () => spend.weekTotal(),
        onChange: (approval) => this.send({ type: "approval.update", approval }),
        refresh: guard.refresh
          ? (req) => {
              if (!gw) throw new Error("게이트웨이가 닫혀 있습니다");
              return guard.refresh!(req, gw.read);
            }
          : undefined,
        // 제출 전에 기록한다: 기록 실패면 주문하지 않고, 제출이 실패해도 예약분은 남겨 한도를 보수적으로 센다.
        reserve: (req) => spend.record(req.amountKrw),
        execute: async (req) => {
          if (!gw) throw new Error("게이트웨이가 닫혀 있습니다");
          return gw.commitExec(req);
        },
      });
      gw = await this.deps.startGateway({ mcp: pack.manifest.mcp, secrets: this.packSecrets(pack), queue, toRequest: this.deps.toRequest ?? guard.toRequest });
      this.gateway = gw;
      this.queue = queue;
    }

    this.session = this.deps.harness.open({
      harness,
      cwd: ws.dir,
      mcp: pack?.manifest.mcp,
      gateway: this.gateway && { url: this.gateway.url, headers: this.gateway.headers, allowedTools: this.gateway.allowedTools },
      askPermission: (req) => this.askPermission(req),
    });
    this.send({ type: "chat.ready" });
  }

  private askPermission(req: { tool: string; server?: string; input?: unknown }): Promise<boolean> {
    const id = randomUUID();
    return new Promise((resolve) => {
      this.permissions.set(id, resolve);
      this.send({ type: "permission.request", id, ...req });
    });
  }

  private async closeSession(): Promise<void> {
    for (const resolve of this.permissions.values()) resolve(false);
    this.permissions.clear();
    const { session, gateway } = this;
    this.session = undefined;
    this.instructed = false;
    this.gateway = undefined;
    this.queue = undefined;
    this.busy = false;
    await session?.close();
    await gateway?.close();
  }

  async close(): Promise<void> {
    await this.closeSession();
  }
}
