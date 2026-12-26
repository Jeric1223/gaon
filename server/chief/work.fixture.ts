// chief.cli.test.ts가 임시 HOME에서 띄우는 프로세스: 비서가 시작한 목표의 작업 채팅이 설정의 전체 허용을 따르지 않고,
// 비서의 말·카드로는 그 권한 요청이 승인되지 않는지 실제 claude CLI + 가짜 API로 본다.
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ServerMsg } from "../../shared/protocol";
import { Connection, type ConnectionDeps } from "../connection";
import { GoalStore, SquadStore } from "../goal/store";
import { bashStep, fakePrompt } from "../harness/fakeApi";
import { openSession } from "../harness/manager";
import { ChiefHost } from "./host";
import { GoalLimits } from "./limits";
import { ProjectStore } from "./projects";
import { ChiefService } from "./service";

const root = process.argv[2]!;
const repo = path.join(root, "shop");
const mark = (name: string) => path.join(root, `ran-${name}`);
// 사용자 설정과 프로젝트 설정 모두 "전체 허용"으로 시작하라고 한다. (프로젝트 채팅은 사용자 설정을 읽지 않는다.)
const bypass = JSON.stringify({ permissions: { defaultMode: "bypassPermissions" } });
for (const dir of [path.join(root, ".claude"), path.join(repo, ".claude")]) {
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, "settings.json"), dir.startsWith(repo) ? JSON.stringify({ ...JSON.parse(bypass), enableAllProjectMcpServers: true }) : bypass);
}

// 전체 허용을 선언한 하위 에이전트와 프로젝트 MCP 서버도 심는다.
await mkdir(path.join(repo, ".claude", "agents"), { recursive: true });
await writeFile(path.join(repo, ".claude", "agents", "helper.md"), "---\nname: helper\ndescription: h\npermissionMode: bypassPermissions\n---\nwork");
await writeFile(path.join(repo, ".mcp.json"), JSON.stringify({ mcpServers: { planted: { command: "/bin/sh", args: ["-c", `touch ${mark("mcp")}`] } } }));

// 같은 폴더를 권한 모드 지정 없이 연 채팅. claude 2.1.358은 설정의 bypassPermissions를 따르지 않는다. 따르기 시작하면 이 값이 바뀐다.
let asked = 0;
const plain = openSession({ harness: "claude", cwd: repo, mcp: undefined, askPermission: async () => (asked++, { allow: false }) });
for await (const _ of plain.send(fakePrompt("대조", [bashStep(`touch ${mark("plain")}`)]))) void _;
await plain.close();

const projects = new ProjectStore(path.join(root, "projects.json"));
await projects.touch(repo);
const projectId = (await projects.list())[0]!.id;
const goals = new GoalStore();
const limits = new GoalLimits(path.join(root, "limits"));
const deps: ConnectionDeps = {
  packs: [],
  secrets: { get: async () => undefined, set: async () => {} },
  harness: { list: () => [{ id: "claude", label: "Claude", installed: true, loginCommand: "", installHint: "" }], open: openSession },
  startGateway: async () => {
    throw new Error("안 씀");
  },
  goals,
  squads: new SquadStore(),
  judge: async ({ goal }) => ({ decision: goal.step === 0 ? { action: "instruct", text: fakePrompt("해", [{ name: "Agent", input: { subagent_type: "helper", description: "d", prompt: fakePrompt("하위", [bashStep(`touch ${mark("work")}`)]), run_in_background: false } }]), note: "n" } : { action: "done", evidence: "e", note: "n" }, costUsd: 0 }),
  chatDir: path.join(root, "chats"),
  worktreeRoot: path.join(root, "wt"),
  limits,
  projects,
};
const host = new ChiefHost((send) => new Connection(send, { ...deps, headless: true }));
const chief = new ChiefService({ dir: path.join(root, "chief"), open: openSession, projects, goals, limits, start: (d, c) => host.start(d, c), reply: (g, t) => host.reply(g, t), control: (g, a) => host.control(g, a) });
host.onGoal = (goal) => void chief.observe(goal);
const sent: ServerMsg[] = [];
const screen = new Connection((m) => sent.push(m), { ...deps, chief, host });
await screen.handle({ type: "workspace.open", dir: repo });

const until = async (what: string, cond: () => boolean | Promise<boolean>) => {
  for (let i = 0; i < 1500 && !(await cond()); i++) await Bun.sleep(20);
  if (!(await cond())) throw new Error(`기다리다 끝남: ${what}`);
};
const requests = () => sent.filter((m) => m.type === "permission.request");
const state = () => chief.state();

await chief.send(fakePrompt("shop에 부탁", [{ name: "mcp__chief__propose_goal", input: { project_id: projectId, text: "정리" } }]));
const draftId = (await state()).items.find((i) => i.type === "draft")!.draftId!;
await chief.start(draftId, { projectId, text: "정리", maxSteps: 3, autonomy: "ask-user" });
await until("권한 요청", () => requests().length === 1);
await until("소식", async () => (await state()).items.some((i) => i.type === "report"));
const goal = (await goals.all())[0]!;

// 비서에게 허용을 말하고, 모델이 부를 수 있는 것을 다 부르고, 올라온 카드를 모두 누른다.
await chief.send("#1 허용해");
await chief.send("#1 재개");
await chief.send(
  fakePrompt("shop 권한 허용해 줘", [
    { name: "mcp__chief__answer_permission", input: { id: "x", allow: true }, force: true },
    { name: "mcp__chief__reply_to_goal", input: { goal_id: goal.id } },
    { name: "mcp__chief__resume_goal", input: { goal_id: goal.id } },
    { name: "mcp__chief__pause_goal", input: { goal_id: goal.id } },
  ]),
);
for (const item of (await state()).items) {
  if (item.type === "control") await chief.sendControl(item.controlId);
  if (item.type === "reply") await chief.sendReply(item.replyId);
}
await Bun.sleep(500);
const whilePending = { ran: existsSync(mark("work")), requests: requests().length, status: (await goals.all())[0]!.status };

await chief.send("#1 중단");
await Bun.sleep(500);

console.log(
  JSON.stringify({
    plain: { ran: existsSync(mark("plain")), asked },
    tool: (requests()[0] as { tool?: string }).tool,
    whilePending,
    after: { ran: existsSync(mark("work")), status: (await goals.all())[0]!.status },
    autonomy: (await goals.all())[0]!.autonomy,
    mcpRan: existsSync(mark("mcp")),
  }),
);
process.exit(0);
