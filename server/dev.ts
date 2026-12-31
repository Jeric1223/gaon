// 개발용 진입점(`bun run dev`). Electron 쉘(Task 17)은 같은 조립을 실제 토큰·키체인으로 수행한다.
import { SharedSkills } from "./skills/shared";
import { UserMcpStore } from "./userMcp";
import { randomBytes } from "node:crypto";
import { homedir } from "node:os";
import path from "node:path";
import { BRAND } from "../shared/brand";
import { Connection, type AppDeps } from "./connection";
import { DeviceStore } from "./devices/store";
import { createDevSecretStore } from "./devSecrets";
import { DbAccess } from "./db/access";
import { DbConnectionStore } from "./db/store";
import { startGateway } from "./gateway/gateway";
import { listHarnesses, openSession } from "./harness/manager";
import { listPacks } from "./packs/loader";
import { installErrorLog } from "./log";
import { Hub } from "./phone/hub";
import { SentLog } from "./phone/sent";
import { createPhoneService } from "./phone/service";
import { createBotService } from "./bots/service";
import { apnsSendFromEnv, createPush } from "./phone/push";
import { TrustStore } from "./packs/trust";
import { SetupStore } from "./worktreeSetup";
import { suggestCommitMessage, suggestPr, writeSql } from "./git/message";
import { readItermProfile } from "./terminal/itermProfile";
import { fetchClaudeUsage } from "./usage/claude";
import { claudeHistory } from "./history/claude";
import { UsageReader } from "./history/usage";
import { createJudge } from "./goal/judge";
import { refineGoal } from "./goal/refine";
import { AccountStore } from "./accounts";
import { createPlanner, createSynth } from "./goal/squadJudge";
import { GoalStore, SquadStore, TodoStore } from "./goal/store";
import { RuleStore } from "./goal/rules";
import { GoalLimits } from "./chief/limits";
import { ChiefHost } from "./chief/host";
import { ChiefService } from "./chief/service";
import { ProjectStore } from "./chief/projects";

// 처리되지 않은 오류를 ~/.gaon/logs/에 남긴다.
installErrorLog("server", { roots: [path.resolve(import.meta.dirname, "..")] });

// 고정 토큰이면 로컬의 어떤 프로세스든 접속해 승인까지 보낼 수 있다. 실행마다 무작위로 만들고 접속 URL로 알려 준다.
const token = process.env.GAON_DEV_TOKEN ?? randomBytes(32).toString("hex");
// 마법사로 만든 팩은 user-packs/<id>/에 저장된다(개발 중에는 저장소 안이며 .gitignore에 있다).
const userPacksDir = path.resolve("user-packs");
const packs = await listPacks([path.resolve("packs"), userPacksDir]);
// 비밀값은 macOS 키체인에 둔다(재시작해도 유지).
// 격리한 HOME으로 화면을 확인할 때는 키체인이 없어 security가 멈춘다. GAON_DEV_MEMORY_SECRETS=1이면 비밀값을 메모리에만 둔다.
const memory = new Map<string, string>();
const secrets = process.env.GAON_DEV_MEMORY_SECRETS
  ? { get: async (k: string) => memory.get(k), set: async (k: string, v: string) => void memory.set(k, v), delete: async (k: string) => void memory.delete(k) }
  : createDevSecretStore();
// 승인한 팩 지문은 워크스페이스 밖(~/.gaon)에 둔다. 연결마다 새로 만들지 않고 하나를 같이 쓴다.
const setups = new SetupStore(path.join(homedir(), BRAND.settingsDir, "worktree-setup.json"));
const trust = new TrustStore(path.join(homedir(), BRAND.settingsDir, "trusted-packs.json"));

// 폰 미러링: 연결마다 Connection이 hub에 등록되고, 폰 리스너(별도 포트)는 "폰 연결"을 누르거나 페어링된 기기가 있을 때 연다.
const settingsDir = path.join(homedir(), BRAND.settingsDir);
const hub = new Hub(new SentLog(path.join(settingsDir, "phone-sent.json")));
const goals = new GoalStore(path.join(settingsDir, "goals.json"));
const rules = new RuleStore(path.join(settingsDir, "goal-rules.json"));
const squads = new SquadStore(path.join(settingsDir, "squads.json"));
const accounts = new AccountStore(settingsDir);
const limits = new GoalLimits(path.join(settingsDir, "chief"));
const projects = new ProjectStore(path.join(settingsDir, "chief", "projects.json"));
const dbs = new DbConnectionStore(secrets, path.join(settingsDir, "db-connections.json"));
// 봇 시험용: GAON_BOT_BASE_TELEGRAM 등으로 가짜 서버 주소를 줄 수 있다.
const bots = createBotService({
  hub,
  secrets,
  bases: { telegram: process.env.GAON_BOT_BASE_TELEGRAM, slack: process.env.GAON_BOT_BASE_SLACK, discord: process.env.GAON_BOT_BASE_DISCORD },
});
const phone = createPhoneService({
  hub,
  devices: new DeviceStore(settingsDir),
  port: Number(process.env.GAON_PHONE_PORT ?? BRAND.phonePort),
  push: createPush({ dir: settingsDir, hub, send: apnsSendFromEnv() }),
});
await phone.start();

// 창의 연결과 비서의 호스트 연결이 같은 것을 쓴다.
const shared = { packs, userPacksDir, secrets, harness: { list: listHarnesses, open: openSession }, startGateway, usage: fetchClaudeUsage, usageReader: new UsageReader(path.join(settingsDir, "usage-cache.json")), termProfile: readItermProfile, commitMessage: suggestCommitMessage, goalRefiner: refineGoal, sqlWriter: writeSql, dbAccess: new DbAccess(path.join(settingsDir, "db-access.json")), prWriter: suggestPr, history: claudeHistory, goals, rules, limits, projects, accounts, judge: createJudge(openSession), squads, todos: new TodoStore(path.join(settingsDir, "todos.json")), planner: createPlanner(openSession), synth: createSynth(openSession), trust, setups, dbs, sharedSkills: new SharedSkills(path.join(settingsDir, "shared-skills")), userMcp: new UserMcpStore(path.join(settingsDir, "user-mcp.json")), hub, phone, bots, worktreeRoot: path.join(settingsDir, "worktrees") };
// 호스트는 hub에 올리지 않는다(폰·봇의 대상이 아니다). 분업도 돌리지 않는다.
const host = new ChiefHost((send) => new Connection(send, { ...shared, hub: undefined, planner: undefined, headless: true }), path.join(settingsDir, "chief", "hosted.json"));
const chief = new ChiefService({
  dir: path.join(settingsDir, "chief"), worktreeRoot: path.join(settingsDir, "worktrees"), open: openSession, projects, goals, limits, hasSession: claudeHistory.has,
  hub: { snapshot: () => [...hub.snapshot(), { workspaces: host.snapshot() }] },
  start: (dir, content) => host.start(dir, content),
    reply: (goalId, text) => host.reply(goalId, text),
    control: (goalId, action) => host.control(goalId, action),
});
host.onGoal = (goal) => void chief.observe(goal);
void chief.restore();


const { startServer } = await import("./index");
const s = await startServer({
  // 같은 컴퓨터에서 dev 서버를 둘 띄울 때(다른 worktree) 포트를 바꾼다.
  port: Number(process.env.GAON_SERVER_PORT ?? BRAND.serverPort),
  localToken: token,
  makeConnection: (send) =>
    new Connection(send, { ...shared, chief, host } satisfies AppDeps),
});
console.log(`server on 127.0.0.1:${s.port} (packs: ${packs.map((p) => p.manifest.id).join(", ") || "없음"})`);
console.log(`웹 접속: http://127.0.0.1:${process.env.GAON_WEB_PORT ?? BRAND.webPort}/#port=${s.port}&token=${token}`);
