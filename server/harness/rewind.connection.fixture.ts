// rewind.test.ts가 임시 HOME에서 띄우는 프로세스: 실제 Connection·하네스·기록 읽기로 chat.rewind를 거친다.
import { AgentSession } from "@justin06lee/yagami";
import { chmod, link, mkdir, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ClientMsg, RewindView, ServerMsg, TranscriptItem } from "../../shared/protocol";
import { Connection } from "../connection";
import { claudeHistory } from "../history/claude";
import { editStep, fakePrompt, type FakeStep, readStep, writeStep } from "./fakeApi";
import { listHarnesses, openSession } from "./manager";

const cwd = path.join(process.argv[2]!, "work");
const file = (name: string) => path.join(cwd, name);
await mkdir(cwd);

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

const files = async () =>
  Object.fromEntries(
    await Promise.all(
      (await readdir(cwd, { withFileTypes: true }))
        .filter((e) => e.isFile())
        .map((e) => e.name)
        .sort()
        .map(async (n) => [n, await readFile(file(n), "utf8")] as const),
    ),
  );
const events = (chatId: string, from: number) => sent.slice(from).flatMap((m) => (m.type === "chat.event" && m.chatId === chatId ? [m.event] : []));
const open = (chatId: string, extra: { resume?: string; fork?: true } = {}) => c.handle({ type: "chat.open", harness: "claude", workspaceId: cwd, chatId, ...extra } as ClientMsg);

async function turn(chatId: string, text: string, steps: FakeStep[] = []) {
  const from = sent.length;
  await c.handle({ type: "chat.send", workspaceId: cwd, chatId, text: steps.length ? fakePrompt(text, steps) : text });
  const got = events(chatId, from);
  const failed = got.find((e) => e.type === "error");
  if (failed) throw new Error(failed.message);
  return {
    uuid: got.flatMap((e) => (e.type === "checkpoint" ? [e.uuid] : []))[0],
    sessionId: got.flatMap((e) => (e.type === "done" ? [e.sessionId!] : []))[0]!,
    kinds: got.map((e) => e.type),
  };
}
async function rewind(chatId: string, uuid: string, apply = false) {
  await c.handle({ type: "chat.rewind", workspaceId: cwd, chatId, uuid, ...(apply ? { apply: true as const } : {}) });
  return { view: sent.flatMap((m): RewindView[] => (m.type === "chat.rewind" ? [m.result] : [])).at(-1)!, files: await files() };
}

await c.handle({ type: "workspace.open", dir: cwd });
await writeFile(file("a.txt"), "v0\n");

// 새 채팅: 두 턴(고치기 → 새 파일 + 고치기).
await open("main");
const t1 = await turn("main", "t1", [readStep(file("a.txt")), writeStep(file("a.txt"), "v1\n")]);
const t2 = await turn("main", "t2", [writeStep(file("b.txt"), "new\n"), editStep(file("a.txt"), "v1", "v2")]);
const preview = await rewind("main", t2.uuid!);
const applied = await rewind("main", t2.uuid!, true);
/** 되돌리기 전에 읽은 내용을 base로 저장을 시도한다(편집 중이던 탭). */
async function staleSave(name: string, base: string) {
  await c.handle({ type: "file.save", workspaceId: cwd, path: name, base, text: `${base}내 편집\n` });
  const error = sent.flatMap((m) => (m.type === "file.save" ? [m.error] : [])).at(-1);
  await c.handle({ type: "file.view", workspaceId: cwd, path: name });
  const viewed = sent.flatMap((m) => (m.type === "file.view" ? [m] : [])).at(-1)!;
  return { error, view: viewed.view, viewError: viewed.error, files: await files() };
}
const staleChanged = await staleSave("a.txt", "v2\n");
const staleDeleted = await staleSave("b.txt", "new\n");
const unknown = await rewind("main", "00000000-0000-4000-8000-000000000000", true);
// 되돌린 뒤에도 대화가 이어진다.
const t3 = await turn("main", "t3", [writeStep(file("c.txt"), "three\n")]);

// /compact 앞의 메시지.
const compact = await turn("main", "/compact");
const beforeCompact = await rewind("main", t1.uuid!);
const afterCompactApplied = await rewind("main", t1.uuid!, true);

// 갈라 연 채팅: 첫 턴 전에 되돌리고, 그 뒤에 턴을 보낸다.
await writeFile(file("a.txt"), "v0\n");
await open("base");
const p1 = await turn("base", "p1", [readStep(file("a.txt")), writeStep(file("a.txt"), "p1\n")]);
await c.handle({ type: "chat.close", workspaceId: cwd, chatId: "base" });
await open("fork", { resume: p1.sessionId, fork: true });
const transcript = sent.flatMap((m): TranscriptItem[][] => (m.type === "chat.transcript" && m.chatId === "fork" ? [m.items] : [])).at(-1)!;
const forkPreview = await rewind("fork", p1.uuid!);
const forkApplied = await rewind("fork", p1.uuid!, true);
const forkTurn = await turn("fork", "f1", [writeStep(file("f.txt"), "fork\n")]);

// 체크포인트 없이 진행한 세션을 이어 연다.
const plain = new AgentSession({ cwd, parity: "project", options: { permissionMode: "acceptEdits" } });
plain.send(fakePrompt("n1", [writeStep(file("n.txt"), "nocp\n")]));
let plainId = "";
for await (const m of plain) {
  if (m.type !== "result") continue;
  plainId = m.session_id;
  break;
}
plain.close();
await open("plain", { resume: plainId });
const plainItems = sent.flatMap((m): TranscriptItem[][] => (m.type === "chat.transcript" && m.chatId === "plain" ? [m.items] : [])).at(-1)!;
const plainUuid = plainItems.flatMap((i) => (i.type === "user" && i.uuid ? [i.uuid] : []))[0]!;
const noCheckpoint = await rewind("plain", plainUuid, true);

// 사용자 정의 슬래시 명령(.claude/commands)으로 보낸 글.
await mkdir(file(".claude/commands"), { recursive: true });
await writeFile(file(".claude/commands/make.md"), fakePrompt("make", [writeStep(file("m.txt"), "cmd\n")]));
await open("cmd");
// 새 채팅의 첫 글에는 가온 안내문이 앞에 붙어 /명령으로 읽히지 않는다.
await turn("cmd", "hi");
const command = await turn("cmd", "/make");
const commandUndo = await rewind("cmd", command.uuid ?? "00000000-0000-4000-8000-000000000000");
const commandApplied = await rewind("cmd", command.uuid ?? "00000000-0000-4000-8000-000000000000", true);

/** 두 파일을 고친 턴 뒤에 일부를 되돌릴 수 없게 만들고, 미리 보고 확인한다. */
async function skipCase(chatId: string, names: string[], sabotage: (first: string) => Promise<void>) {
  for (const n of names) await writeFile(file(n), "old\n");
  await open(chatId);
  const t = await turn(chatId, chatId, names.flatMap((n) => [readStep(file(n)), writeStep(file(n), "new\n")]));
  await sabotage(file(names[0]!));
  await rewind(chatId, t.uuid!);
  return rewind(chatId, t.uuid!, true);
}
const hardLink = await skipCase("hard", ["h1.txt", "h2.txt"], (f) => link(f, `${f}.link`));
const symLink = await skipCase("soft", ["s1.txt", "s2.txt"], async (f) => {
  await rm(f);
  await writeFile(`${f}.target`, "other\n");
  await symlink(`${f}.target`, f);
});
const readOnly = await skipCase("ro", ["r1.txt", "r2.txt"], (f) => chmod(f, 0o444));
const allSkipped = await skipCase("all", ["o1.txt"], (f) => link(f, `${f}.link`));
// 백업을 지우면 되돌릴 것이 하나도 없다. 다른 경우의 백업도 지워지므로 마지막에 한다.
const noBackup = await skipCase("gone", ["g1.txt"], () => rm(path.join(process.env.CLAUDE_CONFIG_DIR!, "file-history"), { recursive: true }));

await c.close();
console.log(JSON.stringify({ t1, t2, t3, compact, forkTurn, preview, applied, unknown, beforeCompact, afterCompactApplied, forkUuids: transcript.flatMap((i) => (i.type === "user" ? [i.uuid] : [])), p1, forkPreview, forkApplied, noCheckpoint, command, commandUndo, commandApplied, staleChanged, staleDeleted, hardLink, symLink, readOnly, allSkipped, noBackup }));
process.exit(0);
