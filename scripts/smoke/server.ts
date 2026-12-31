// 점검용 서버: 실제 서버·Connection에 가짜 하네스를 꽂는다. 팩·키체인·봇·사용량 조회는 붙이지 않는다.
// node(tsx)로 띄운다(Connection이 node-pty를 읽는다). HOME은 부르는 쪽이 임시 폴더로 준다.
import { mkdir } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { Connection, type ConnectionDeps } from "../../server/connection";
import { startServer } from "../../server/index";
import type { SpawnPty } from "../../server/terminal/terminals";
import { TrustStore } from "../../server/packs/trust";
import { GoalStore, SquadStore } from "../../server/goal/store";
import { SetupStore } from "../../server/worktreeSetup";
import { UserMcpStore } from "../../server/userMcp";
import { SharedSkills } from "../../server/skills/shared";
import { fakeDb } from "../../server/db/fake.fixture";
import { DbAccess } from "../../server/db/access";
import { DbConnectionStore } from "../../server/db/store";
import { RuleStore } from "../../server/goal/rules";
import { GoalLimits } from "../../server/chief/limits";
import { ProjectStore } from "../../server/chief/projects";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ChiefHost } from "../../server/chief/host";
import { ChiefService } from "../../server/chief/service";
import { chiefReader } from "../../server/chief/tools";
import type { ChatSession, OpenSessionOptions } from "../../server/harness/manager";
import { DeviceStore } from "../../server/devices/store";
import { Hub } from "../../server/phone/hub";
import { createPhoneService } from "../../server/phone/service";
import { BRAND } from "../../shared/brand";
import { history } from "../perf/data";
import { seedBoard } from "./board";
import { UsageReader } from "../../server/history/usage";
import { createFake, REPLY } from "./fake";

/** 점검에서는 진짜 claude나 셸을 띄우지 않는다. 한 줄을 찍고, 죽이면 끝난다. */
const fakePty: SpawnPty = (file) => {
  let exit = (_e: { exitCode?: number }) => {};
  let out = (_data: string) => {};
  return {
    onData: (cb) => {
      out = cb;
      setTimeout(() => cb(`가짜 터미널: ${file}\r\n`), 50);
    },
    onExit: (cb) => (exit = cb),
    // "mouse-on"이 들어오면 마우스를 받는 프로그램(vim·tmux)처럼 마우스 모드를 켠다.
    write: (data) => void (data === "mouse-on" && out("\x1b[?1000h\x1b[?1002h")),
    resize: () => {},
    kill: () => void setTimeout(() => exit({ exitCode: 0 }), 10),
  };
};

async function main() {
  // GAON_SMOKE_SEED=N이면 메시지 N개짜리 지난 세션 "perf"를 준비한다.
  const seed = Number(process.env.GAON_SMOKE_SEED) || 0;
  const fake = createFake(REPLY, seed ? { perf: history(seed) } : {}, { codex: process.env.GAON_SMOKE_CODEX === "1", options: process.env.GAON_SMOKE_OPTIONS === "1" });
  const secrets = new Map<string, string>();
  const vault = { get: async (k: string) => secrets.get(k), set: async (k: string, v: string) => void secrets.set(k, v), delete: async (k: string) => void secrets.delete(k) };
  const trust = new TrustStore(path.join(homedir(), BRAND.settingsDir, "trusted-packs.json"));
  const setups = new SetupStore(path.join(homedir(), BRAND.settingsDir, "worktree-setup.json"));
  const goals = new GoalStore();
  const squads = new SquadStore();
  const limits = new GoalLimits(path.join(homedir(), BRAND.settingsDir, "chief"));
  const projects = new ProjectStore(path.join(homedir(), BRAND.settingsDir, "chief", "projects.json"));
  const hub = new Hub();
  if (process.env.GAON_SMOKE_BOARD === "1") await seedBoard(goals, squads, projects);
  // 폰 연결은 이 컴퓨터 안에서만, 빈 포트로 연다(실행 중인 가온의 7778과 겹치지 않게).
  const phone = createPhoneService({ hub, devices: new DeviceStore(path.join(homedir(), BRAND.settingsDir)), port: 0, host: "127.0.0.1", addresses: () => ["127.0.0.1"] });
  // 비서 점검용 가짜 모델: 실제 읽기 도구를 부르고 읽은 것을 그대로 옮겨 답한다.
  const source = { projects, goals, hub };
  // 답 카드 점검: "[[reply]]" 앞의 말이 답이라고 보고, 답을 기다리는 첫 목표에 reply_to_goal을 부른다.
  async function replyTool(o: OpenSessionOptions): Promise<void> {
    const [near, far] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "smoke", version: "1" });
    await o.chief!.tools().instance.connect(far);
    await client.connect(near);
    await client.callTool({ name: "reply_to_goal", arguments: { goal_id: (await goals.all()).find((g) => g.status === "waiting-user")!.id } });
    await client.close();
  }
  // 제어 카드 점검: "[[pause]]"면 답을 기다리는 첫 목표에 pause_goal을 부른다.
  async function pauseTool(o: OpenSessionOptions): Promise<void> {
    const [near, far] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "smoke", version: "1" });
    await o.chief!.tools().instance.connect(far);
    await client.connect(near);
    await client.callTool({ name: "pause_goal", arguments: { goal_id: (await goals.all()).find((g) => g.status === "waiting-user")!.id } });
    await client.close();
  }
  // 초안 점검: 실제 propose_goal 도구를 MCP로 부른다. "[[draft]]{…}"의 project는 이름이다.
  async function propose(o: OpenSessionOptions, spec: string): Promise<void> {
    const { project, other, ...args } = JSON.parse(spec) as { project: string; other?: string } & Record<string, unknown>;
    if (other) {
      await mkdir(path.join(homedir(), other), { recursive: true });
      await projects.touch(path.join(homedir(), other));
    }
    const [near, far] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "smoke", version: "1" });
    await o.chief!.tools().instance.connect(far);
    await client.connect(near);
    await client.callTool({ name: "propose_goal", arguments: { ...args, project_id: (await projects.list()).find((p) => p.name === project)!.id } });
    await client.close();
  }
  let host: ChiefHost | undefined;
  const chief = new ChiefService({
    dir: path.join(homedir(), BRAND.settingsDir, "chief"),
    worktreeRoot: path.join(homedir(), BRAND.settingsDir, "worktrees"),
    limits,
    ...source,
    hub: { snapshot: () => [...hub.snapshot(), { workspaces: host?.snapshot() ?? [] }] },
    start: (dir, content) => host!.start(dir, content),
    reply: (goalId, text) => host!.reply(goalId, text),
    control: (goalId, action) => host!.control(goalId, action),
    open: (o): ChatSession => ({
      async *send(text) {
        if (text.endsWith("[[reply]]")) {
          await replyTool(o);
          yield { type: "done", sessionId: "fake-chief", costUsd: 0 };
          return;
        }
        if (text.endsWith("[[pause]]")) {
          await pauseTool(o);
          yield { type: "done", sessionId: "fake-chief", costUsd: 0 };
          return;
        }
        const draft = text.split("[[draft]]")[1];
        if (draft) {
          await propose(o, draft);
          yield { type: "text", text: "초안을 만들었습니다." };
          yield { type: "done", sessionId: "fake-chief", costUsd: 0 };
          return;
        }
        yield { type: "tool", name: "mcp__chief__list_projects", status: "started" };
        const read = await chiefReader(source).listProjects();
        const data = JSON.parse(read.slice(read.indexOf("<자료>\n") + 5, read.lastIndexOf("\n</자료>"))) as { 프로젝트: { 이름: string; 채팅?: { 열림: number } }[] };
        yield { type: "text", text: `“${text}” — ${data.프로젝트.map((p) => `${p.이름}: 열린 채팅 ${p.채팅?.열림 ?? "?"}개`).join(", ")}` };
        yield { type: "done", sessionId: "fake-chief", costUsd: 0 };
      },
      interrupt: async () => {},
      close: async () => {},
    }),
  });
  const shared: ConnectionDeps = {
    ...fake,
    packs: [],
    userPacksDir: path.join(homedir(), BRAND.settingsDir, "user-packs"),
    secrets: vault,
    // 데이터베이스 점검용 가짜 DB. 진짜 DB에 붙지 않는다.
    dbs: new DbConnectionStore(vault, path.join(homedir(), BRAND.settingsDir, "db-connections.json")),
    openDb: fakeDb().open,
    dbAccess: new DbAccess(path.join(homedir(), BRAND.settingsDir, "db-access.json")),
    // 사용량 점검: 칩이 떠야 창을 열 수 있다.
    ...(process.env.GAON_SMOKE_USAGE === "1" ? { usage: async () => ({ fiveHour: 10 }) } : {}),
    usageReader: new UsageReader(path.join(homedir(), BRAND.settingsDir, "usage-cache.json")),
    sharedSkills: new SharedSkills(path.join(homedir(), BRAND.settingsDir, "shared-skills")),
    userMcp: new UserMcpStore(path.join(homedir(), BRAND.settingsDir, "user-mcp.json"), path.join(homedir(), ".claude.json")),
    startGateway: async () => {
      throw new Error("점검에서는 게이트웨이를 쓰지 않습니다");
    },
    trust,
    setups,
    worktreeRoot: path.join(homedir(), BRAND.settingsDir, "worktrees"),
    spawnPty: fakePty,
    // 분업 점검용 가짜 비서: 바로 완료라고 답한다. 모델은 부르지 않는다.
    goals,
    rules: new RuleStore(path.join(homedir(), BRAND.settingsDir, "goal-rules.json")),
    // ⌘I 점검용 가짜 AI: 조각으로 나눠 답한다. 요청에 "느리게"가 있으면 멈출 때까지 끝나지 않고, "설명"이면 설명, "실패"면 오류.
    sqlWriter: async (prompt, { signal, onText }) => {
      const ask = prompt.slice(prompt.lastIndexOf("## 요청"));
      if (ask.includes("실패")) throw new Error("가짜 AI가 실패했습니다");
      const answer = ask.includes("설명") ? "people 테이블에서 이름을 읽는 쿼리입니다." : ask.includes("오류") || prompt.includes("## 실패한 문장") ? "```sql\nSELECT id FROM people\n```" : "```sql\nSELECT name FROM people\n```";
      onText(answer.slice(0, 10));
      if (ask.includes("느리게")) await new Promise<void>((_, reject) => signal.addEventListener("abort", () => reject(new Error("멈춤")), { once: true }));
      await new Promise((r) => setTimeout(r, 200));
      onText(answer.slice(10));
      return answer;
    },
    goalRefiner: async (t) => `## 목표\n${t} (다듬음)\n<<run:relay>> 점검용 이유`,
    squads,
    limits,
    projects,
    // "[[more]]" 목표는 한 번 더 시킨다(비용 상한에 걸려 멈추는 것을 볼 때).
    judge: async (i) => {
          // 이어달리기 점검용: 마지막 단계까지 바통을 넘긴다. "[[back]]" 목표는 마지막 단계에서 한 번 되돌린다.
          const relay = i.goal.relay;
          if (relay) {
            const note = "가짜";
            const baton = (what: string) => `### 정한 것\n${what}\n\n### 바꾼 파일\n없음`;
            if (relay.current < relay.stages.length - 1) return { decision: { action: "next" as const, baton: baton(`${relay.stages[relay.current]!.name} 단계가 끝남`), note }, costUsd: 0.01 };
            if (i.goal.text.includes("[[back]]") && !relay.backs) return { decision: { action: "back" as const, baton: baton("검증에서 찾은 문제를 고친다"), note }, costUsd: 0.01 };
            return { decision: { action: "done" as const, evidence: "가짜", note }, costUsd: 0.01 };
          }
          // "[[repeat]]" 목표는 작업 채팅에 한 번 시킨다.
          if (i.goal.text.includes("[[repeat]]") && i.goal.step < 1) return { decision: { action: "instruct" as const, text: "[[repeat]]", note: "가짜" }, costUsd: 0 };
          // "[[ask]]" 목표는 답을 받을 때까지 묻는다.
          if (i.goal.text.includes("[[ask]]") && !i.userNotes.length) return { decision: { action: "ask_user" as const, question: "카드 결제도 넣을까요?", note: "가짜" }, costUsd: 0 };
          return { decision: i.goal.text.includes("[[more]]") && i.goal.step < 2 ? { action: "instruct" as const, text: "이어서 해", note: "가짜" } : { action: "done" as const, evidence: "가짜", note: "가짜" }, costUsd: 0 };
        },
    planner: async () => ({ tasks: [{ name: "one", text: "첫째" }, { name: "two", text: "둘째" }], costUsd: 0 }),
    synth: async () => ({ verdict: { achieved: true, summary: "가짜 종합: 모두 끝남" }, costUsd: 0 }),
  };
  host = new ChiefHost((send) => new Connection(send, { ...shared, planner: undefined, headless: true }), path.join(homedir(), BRAND.settingsDir, "chief", "hosted.json"));
  host.onGoal = (goal) => void chief.observe(goal);

  const server = await startServer({
    port: 0,
    localToken: process.env.GAON_SMOKE_TOKEN!,
    makeConnection: (send) => new Connection(send, { ...shared, chief, host, hub, phone }),
  });
  console.log(`ready ${server.port}`);
}

void main();
