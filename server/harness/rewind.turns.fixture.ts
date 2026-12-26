// rewind.test.ts가 임시 HOME에서 띄우는 프로세스: 여러 턴의 되돌리기를 chat.rewind로 거치며 폴더 전체를 바이트로 찍는다.
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import type { ClientMsg, RewindView, ServerMsg } from "../../shared/protocol";
import { Connection } from "../connection";
import { claudeHistory } from "../history/claude";
import { editStep, fakePrompt, type FakeStep, readStep, writeStep } from "./fakeApi";
import { listHarnesses, openSession } from "./manager";

const root = process.argv[2]!;
const cwd = path.join(root, "work");
const file = (name: string) => path.join(cwd, name);

const sent: ServerMsg[] = [];
const c = new Connection((m) => {
  sent.push(m);
  if (m.type === "permission.request") void c.handle({ type: "permission.answer", id: m.id, allow: true });
  if (m.type === "error") throw new Error(m.message);
}, {
  packs: [],
  secrets: { get: async () => undefined, set: async () => {} },
  startGateway: async () => {
    throw new Error("unused");
  },
  harness: { list: listHarnesses, open: openSession },
  history: claudeHistory,
});

/** 폴더 안 모든 파일의 내용(base64)과, 다시 쓰였는지 알 수 있는 표시(inode·수정 시각). */
async function snapshot() {
  const names = (await readdir(cwd, { recursive: true, withFileTypes: true }))
    .filter((e) => e.isFile())
    .map((e) => path.relative(cwd, path.join(e.parentPath, e.name)))
    .sort();
  const bytes: Record<string, string> = {};
  const marks: Record<string, string> = {};
  for (const n of names) {
    bytes[n] = (await readFile(file(n))).toString("base64");
    const s = await stat(file(n));
    marks[n] = `${s.ino}:${s.mtimeMs}`;
  }
  return { bytes, marks };
}

let sessionId = "";
async function turn(chatId: string, label: string, steps: FakeStep[]) {
  const from = sent.length;
  await c.handle({ type: "chat.send", workspaceId: cwd, chatId, text: fakePrompt(label, steps) });
  const got = sent.slice(from).flatMap((m) => (m.type === "chat.event" && m.chatId === chatId ? [m.event] : []));
  const failed = got.find((e) => e.type === "error");
  if (failed) throw new Error(failed.message);
  for (const e of got) if (e.type === "done") sessionId = e.sessionId!;
  return got.flatMap((e) => (e.type === "checkpoint" ? [e.uuid] : []))[0]!;
}

/** 미리보기와 실행을 차례로 보내고, 그 앞뒤의 폴더를 함께 돌려준다. */
async function rewind(chatId: string, uuid: string) {
  const ask = async (apply: boolean) => {
    await c.handle({ type: "chat.rewind", workspaceId: cwd, chatId, uuid, ...(apply ? { apply: true as const } : {}) });
    return sent.flatMap((m): RewindView[] => (m.type === "chat.rewind" ? [m.result] : [])).at(-1)!;
  };
  const before = await snapshot();
  const preview = await ask(false);
  const afterPreview = await snapshot();
  const done = await ask(true);
  return { before, preview, afterPreview, done, after: await snapshot() };
}

await mkdir(file("sub"), { recursive: true });
await writeFile(file("a.txt"), "\uFEFF머리\r\nalpha\r\n끝줄(줄바꿈 없음)");
await writeFile(file("b.txt"), "bee\n");
await writeFile(file("sub/c.txt"), "\tsee  \n\n");
await writeFile(file("untouched.bin"), Buffer.from([0, 255, 13, 10, 128, 0]));
await c.handle({ type: "workspace.open", dir: cwd });
const open = (chatId: string) => c.handle({ type: "chat.open", harness: "claude", workspaceId: cwd, chatId } as ClientMsg);

// 있던 파일만 고친 한 턴.
await open("one");
const oneStart = await snapshot();
const u = await turn("one", "u", [readStep(file("sub/c.txt")), writeStep(file("sub/c.txt"), "changed\n")]);
const one = { start: oneStart, ...(await rewind("one", u)) };

// 네 턴: 고치기 → 새 파일+고치기 → 같은 파일 다시 고치기 → 새 파일+같은 파일 고치기.
await open("many");
const s0 = await snapshot();
const t1 = await turn("many", "t1", [readStep(file("a.txt")), editStep(file("a.txt"), "alpha", "one")]);
const s1 = await snapshot();
const t2 = await turn("many", "t2", [writeStep(file("new.txt"), "new\n"), writeStep(file("deep/dir/n.txt"), "deep\n"), readStep(file("b.txt")), editStep(file("b.txt"), "bee", "two")]);
const s2 = await snapshot();
const t3 = await turn("many", "t3", [editStep(file("a.txt"), "one", "three"), editStep(file("new.txt"), "new", "newer")]);
const s3 = await snapshot();
await turn("many", "t4", [writeStep(file("t4.txt"), "four\n"), editStep(file("a.txt"), "three", "four")]);
const s4 = await snapshot();
const toThird = await rewind("many", t3);
const toFirst = await rewind("many", t1);
const manySession = sessionId;

await c.close();
console.log(JSON.stringify({ root, home: homedir(), config: process.env.CLAUDE_CONFIG_DIR, sessionId: manySession, projects: await readdir(path.join(process.env.CLAUDE_CONFIG_DIR!, "projects")), backups: await readdir(path.join(process.env.CLAUDE_CONFIG_DIR!, "file-history", manySession)), one, s0, s1, s2, s3, s4, toThird, toFirst, t: [t1, t2, t3] }));
process.exit(0);
