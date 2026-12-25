// rewind.test.ts가 임시 HOME에서 띄우는 프로세스(fakeApi.runIsolated). 인자: 임시 폴더. 결과는 마지막 줄의 JSON.
import { AgentSession } from "@justin06lee/yagami";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { readClaudeSession } from "../history/claude";
import { editStep, fakePrompt, type FakeStep, readStep, writeStep } from "./fakeApi";
import { CHECKPOINT, openSession } from "./manager";

const cwd = path.join(process.argv[2]!, "work");
const file = (name: string) => path.join(cwd, name);
await mkdir(cwd);
await writeFile(file("a.txt"), "v0\n");

const open = (extra: { resume?: string; fork?: true } = {}) =>
  openSession({ harness: "claude", cwd, mcp: undefined, askPermission: async () => ({ allow: true }), ...extra });

/** 가온의 채팅 세션으로 한 턴을 돌려 checkpoint uuid와 세션 id를 받는다. */
async function turn(s: ReturnType<typeof open>, label: string, steps: FakeStep[]) {
  const uuids: string[] = [];
  let sessionId = "";
  for await (const e of s.send(fakePrompt(label, steps))) {
    if (e.type === "checkpoint") uuids.push(e.uuid);
    if (e.type === "done") sessionId = e.sessionId!;
    if (e.type === "error") throw new Error(e.message);
  }
  return { uuids, sessionId };
}

const history = async (id: string) =>
  (await readClaudeSession(cwd, id))!.items.flatMap((i) => (i.type === "user" ? [{ label: i.text.split(" ")[0]!, uuid: i.uuid }] : []));

const files = async () =>
  Object.fromEntries(await Promise.all((await readdir(cwd)).sort().map(async (n) => [n, await readFile(file(n), "utf8")] as const)));

/** 되돌리기 화면은 아직 없어 yagami 세션으로 직접 부른다. */
async function rewind(resume: string, uuid: string, fork = false) {
  const s = new AgentSession({ cwd, parity: "project", options: { ...CHECKPOINT, resume, ...(fork ? { forkSession: true } : {}) } });
  try {
    const preview = await s.rewindFiles(uuid, { dryRun: true });
    const before = await files();
    const done = await s.rewindFiles(uuid);
    return { preview, before, done, after: await files() };
  } finally {
    s.close();
  }
}

const first = open();
const t1 = await turn(first, "t1", [readStep(file("a.txt")), writeStep(file("a.txt"), "v1\n")]);
const t2 = await turn(first, "t2", [writeStep(file("b.txt"), "new\n"), editStep(file("a.txt"), "v1", "v2")]);
await first.close();
const sessionId = t1.sessionId;
const saved = await history(sessionId);

const again = open({ resume: sessionId });
const t3 = await turn(again, "t3", [writeStep(file("c.txt"), "three\n")]);
await again.close();
const resumed = await history(sessionId);

const forking = open({ resume: sessionId, fork: true });
const f1 = await turn(forking, "f1", [writeStep(file("d.txt"), "fork\n")]);
await forking.close();
const forked = await history(f1.sessionId);

// 갈라진 채팅에서 갈라지기 전 메시지(t3) 전으로, 이어 연 세션에서 t2 전으로, 갈라 연 직후(턴 없음)에 t1 전으로.
const rewoundFork = await rewind(f1.sessionId, t3.uuids[0]!);
const rewoundResume = await rewind(sessionId, t2.uuids[0]!);
const rewoundFresh = await rewind(sessionId, t1.uuids[0]!, true);

console.log(JSON.stringify({ cwd, t1, t2, t3, f1, saved, resumed, forked, rewoundFork, rewoundResume, rewoundFresh }));
process.exit(0);
