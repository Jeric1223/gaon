import { SharedSkills } from "../server/skills/shared";
import { UserMcpStore } from "../server/userMcp";
import { randomBytes } from "node:crypto";
import { homedir } from "node:os";
import path from "node:path";
import { BRAND } from "../shared/brand";
import { DeviceStore } from "../server/devices/store";
import { Hub } from "../server/phone/hub";
import { SentLog } from "../server/phone/sent";
import { createPhoneService } from "../server/phone/service";
import { createBotService } from "../server/bots/service";
import { apnsSendFromEnv, createPush } from "../server/phone/push";
import { Connection, type AppDeps } from "../server/connection";
import { DbAccess } from "../server/db/access";
import { DbConnectionStore, type ErasableSecretStore } from "../server/db/store";
import { startGateway } from "../server/gateway/gateway";
import { listHarnesses, openSession } from "../server/harness/manager";
import { startServer } from "../server/index";
import { applyLoginPath } from "../server/loginPath";
import { listPacks } from "../server/packs/loader";
import { suggestCommitMessage, suggestPr, writeSql } from "../server/git/message";
import { readItermProfile } from "../server/terminal/itermProfile";
import { fetchClaudeUsage } from "../server/usage/claude";
import { claudeHistory } from "../server/history/claude";
import { UsageReader } from "../server/history/usage";
import { createJudge } from "../server/goal/judge";
import { refineGoal } from "../server/goal/refine";
import { AccountStore } from "../server/accounts";
import { createPlanner, createSynth } from "../server/goal/squadJudge";
import { GoalStore, SquadStore, TodoStore } from "../server/goal/store";
import { TrustStore } from "../server/packs/trust";
import { RuleStore } from "../server/goal/rules";
import { GoalLimits } from "../server/chief/limits";
import { ChiefHost } from "../server/chief/host";
import { ChiefService } from "../server/chief/service";
import { ProjectStore } from "../server/chief/projects";
import { SetupStore } from "../server/worktreeSetup";

/** 서버를 Electron 메인 프로세스 안에서 띄운다. 127.0.0.1의 임의 포트 + 매 실행마다 새 난수 토큰. */
export async function startEmbeddedServer(opts: { packsDirs: string[]; userPacksDir: string; secrets: ErasableSecretStore; onGoals: (moving: number) => void }) {
  applyLoginPath();
  const packs = await listPacks([...opts.packsDirs, opts.userPacksDir]);
  const token = randomBytes(32).toString("hex");
  const settingsDir = path.join(homedir(), BRAND.settingsDir);
  const hub = new Hub(new SentLog(path.join(settingsDir, "phone-sent.json")));
  // 팩·스킬 승인을 파일에 남긴다(개발 서버와 같은 파일). 없으면 연결마다 메모리에만 있어 앱을 켤 때마다 다시 물었다.
  const trust = new TrustStore(path.join(settingsDir, "trusted-packs.json"));
  const setups = new SetupStore(path.join(settingsDir, "worktree-setup.json"));
  const goals = new GoalStore(path.join(settingsDir, "goals.json"));
  // 창이 열지 않은 프로젝트의 목표도 있으므로 창이 아니라 저장소에서 센다.
  goals.watchMoving(opts.onGoals);
  const rules = new RuleStore(path.join(settingsDir, "goal-rules.json"));
  const squads = new SquadStore(path.join(settingsDir, "squads.json"));
  const todos = new TodoStore(path.join(settingsDir, "todos.json"));
  const accounts = new AccountStore(settingsDir);
  const limits = new GoalLimits(path.join(settingsDir, "chief"));
  const projects = new ProjectStore(path.join(settingsDir, "chief", "projects.json"));
  const dbs = new DbConnectionStore(opts.secrets, path.join(settingsDir, "db-connections.json"));
  const bots = createBotService({ hub, secrets: opts.secrets });
  const phone = createPhoneService({
    hub,
    devices: new DeviceStore(settingsDir),
    port: BRAND.phonePort,
    push: createPush({ dir: settingsDir, hub, send: apnsSendFromEnv() }),
  });
  // 이미 페어링된 폰이 있으면 바로 연다. 포트가 막혀 있어도 앱은 떠야 하므로 실패는 기록만 한다.
  phone.start().catch((e) => console.error("폰 연결을 시작하지 못했습니다:", e));
  // 창의 연결과 비서의 호스트 연결이 같은 것을 쓴다.
  const shared = {
    packs,
    userPacksDir: opts.userPacksDir,
    secrets: opts.secrets,
    harness: { list: listHarnesses, open: openSession },
    startGateway,
    usage: fetchClaudeUsage,
    usageReader: new UsageReader(path.join(settingsDir, "usage-cache.json")),
    termProfile: readItermProfile,
    commitMessage: suggestCommitMessage,
    goalRefiner: refineGoal,
    sqlWriter: writeSql,
    prWriter: suggestPr,
    history: claudeHistory,
    goals,
    rules,
    limits,
    projects,
    accounts,
    judge: createJudge(openSession),
    squads,
    todos,
    planner: createPlanner(openSession),
    synth: createSynth(openSession),
    trust,
    setups,
    dbs,
    dbAccess: new DbAccess(path.join(settingsDir, "db-access.json")),
    sharedSkills: new SharedSkills(path.join(settingsDir, "shared-skills")),
    userMcp: new UserMcpStore(path.join(settingsDir, "user-mcp.json")),
    hub,
    phone,
    bots,
    worktreeRoot: path.join(settingsDir, "worktrees"),
  };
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

  // 닫힌 연결은 터미널을 모두 끝냈으므로 0으로 센다.
  const connections: Connection[] = [];
  const s = await startServer({
    port: 0,
    localToken: token,
    makeConnection: (send) => {
      const connection = new Connection(send, { ...shared, chief, host } satisfies AppDeps);
      connections.push(connection);
      return connection;
    },
  });
  const busyTerminals = () => connections.reduce((n, c) => n + c.busyTerminals(), 0);
  return { port: s.port, token, busyTerminals, close: () => Promise.all([...connections.map((c) => c.close()), s.close(), phone.close(), chief.close(), host.close()]).then(() => bots.close()) };
}
