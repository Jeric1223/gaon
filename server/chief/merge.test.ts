// 끝난 worktree 목표의 비교·합치기: 사용자가 비교 창에서 눌러야만 합치고, 못 합치면 합치기 전 그대로다. 임시 저장소만 쓴다.
import { existsSync } from "node:fs";
import { chmod, readFile, rm, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { beforeEach, expect, test } from "bun:test";
import type { ClientMsg, SquadCompare } from "../../shared/protocol";
import { app, blog, shop, tmp, until, useDirs } from "./app.fixture";

useDirs();

/** 테스트마다 git을 수십 번 띄운다. 전체 검사를 4묶음으로 함께 돌리면 기본 5초를 넘길 수 있다. */
const SLOW = 20_000;

const git = (dir: string, ...args: string[]) => {
  const r = Bun.spawnSync(["git", ...args], { cwd: dir });
  if (!r.success) throw new Error(r.stderr.toString());
  return r.stdout.toString();
};
const head = () => git(shop, "rev-parse", "HEAD").trim();
const read = (dir: string, file: string) => readFile(path.join(dir, file), "utf8");
const hook = async (name: string, body: string) => {
  const file = path.join(shop, ".git", "hooks", name);
  await writeFile(file, `#!/bin/sh\n${body}\n`);
  await chmod(file, 0o755);
};
/** 합치기 전과 같아야 하는 것. */
const now = async () => ({
  head: head(),
  branch: git(shop, "branch", "--show-current"),
  status: git(shop, "status", "--porcelain", "--untracked-files=all"),
  a: await read(shop, "a.txt"),
  mine: await read(shop, "내 파일.txt"),
  merging: existsSync(path.join(shop, ".git", "MERGE_HEAD")),
});

beforeEach(async () => {
  git(shop, "init", "-q", "-b", "main");
  git(shop, "config", "user.name", "t");
  git(shop, "config", "user.email", "t@t");
  await writeFile(path.join(shop, "a.txt"), "하나\n");
  git(shop, "add", ".");
  git(shop, "commit", "-qm", "init");
  // 커밋하지 않은 새 파일은 합쳐도, 되돌려도 그대로여야 한다.
  await writeFile(path.join(shop, "내 파일.txt"), "그대로\n");
});

type App = Awaited<ReturnType<ReturnType<typeof app>["boot"]>>;
function screen(t: App) {
  const w = t.window();
  const answers = () => w.all("chief.compare");
  const compare = async (goalId: string) => {
    await w.c.handle({ type: "chief.compare", goalId });
    return answers().at(-1)!;
  };
  const merge = async (goalId: string, view: SquadCompare, origin?: "phone") => {
    await w.c.handle({ type: "chief.merge", goalId, seen: { into: view.into, head: view.head, tip: view.tip, tree: view.tree } }, origin);
    return answers().at(-1)!;
  };
  return { ...w, answers, compare, merge };
}
/** worktree에서 끝난 목표. 가짜 작업 채팅은 파일을 고치지 않으므로 결과를 여기서 만든다. */
async function finished(t: App, files: Record<string, string> = { "new.txt": "새것\n" }, text = "결제 넣기") {
  const id = await t.start(text, "shop", { worktree: true });
  await until(async () => (await t.goal(id)).status === "done");
  await until(async () => !!(await t.chief.state()).compares?.[id]);
  const at = (await t.goal(id)).cwd;
  for (const [name, body] of Object.entries(files)) await writeFile(path.join(at, name), body);
  return { id, at };
}

test("누르기 전에는 합쳐지지 않는다: 끝나도, 비교를 봐도, 비서에게 합치라고 해도, 도구를 불러도, 다시 켜도", async () => {
  const before = await now();
  const a = app();
  const t = await a.boot();
  const { id, at } = await finished(t);
  const w = screen(t);
  const seen = await w.compare(id);
  expect(seen.view).toMatchObject({ into: "main", branch: `gaon/${path.basename(at)}`, conflicts: [], files: [{ status: "A", path: "new.txt", uncommitted: true }] });
  const n = Object.entries((await t.chief.state()).reports).find(([, r]) => r.goalId === id)![0];
  await t.chief.send(`#${n} 합치기`);
  await t.chief.send(`#${n} 합쳐 줘`);
  await t.chief.send(`shop 것 합쳐 줘[[t]]${JSON.stringify([["merge_goal", { goal_id: id }], ["compare_goal", { goal_id: id }], ["resume_goal", { goal_id: id }]])}`);
  expect(a.results.slice(-3).every((r) => r.startsWith("거부: "))).toBe(true);
  await t.stop();

  const again = await app().boot();
  await screen(again).compare(id);
  await Bun.sleep(50);
  expect(await now()).toEqual(before);
  expect((await again.chief.state()).compares![id]).not.toHaveProperty("merged");
  expect(git(at, "log", "--format=%s").trim()).toBe("init");
}, SLOW);

test("누르면 그 목표만 현재 가지에 합치고 대화와 모든 창에 남기며, 다시 켜도 합쳤다고 안다", async () => {
  const t = await app().boot();
  const one = await finished(t, { "new.txt": "새것\n" });
  const two = await finished(t, { "two.txt": "둘\n" }, "다른 일");
  const w = screen(t);
  const other = screen(t);
  await other.c.handle({ type: "chief.open" });
  const { view } = await w.compare(one.id);
  const before = head();
  const answer = await w.merge(one.id, view!);
  expect(answer.error).toBeUndefined();
  expect(answer.notice).toBe("main에 합쳤습니다");
  expect(await read(shop, "new.txt")).toBe("새것\n");
  expect(existsSync(path.join(shop, "two.txt"))).toBe(false);
  expect(git(shop, "log", "--format=%s", `${before}..HEAD`).trim().split("\n")).toEqual([`비서 합치기: 결제 넣기 (gaon/${path.basename(one.at)})`, "비서: 결제 넣기"]);
  expect(await read(shop, "내 파일.txt")).toBe("그대로\n");
  const merged = { into: "main", commit: head(), tree: view!.tree };
  // 비교의 답은 누른 창에만, 합친 기록은 모든 창에 간다.
  expect(other.answers()).toEqual([]);
  expect(other.all("chief.state").at(-1)!.compares![one.id]!.merged).toEqual(merged);
  expect(await t.lastNotice()).toContain("shop · '결제 넣기': main에 합쳤습니다");
  await t.stop();

  const again = await app().boot();
  const s = (await again.chief.state()).compares!;
  expect([s[one.id]!.merged, s[two.id]!.merged]).toEqual([merged, undefined]);
  expect((await screen(again).merge(one.id, view!)).error).toContain("이미 main에 합쳤습니다");
  expect(head()).toBe(merged.commit);
}, SLOW);

test("충돌하면 어느 파일인지 알리고, 눌러도 프로젝트 폴더와 worktree 모두 원래대로다", async () => {
  const t = await app().boot();
  const { id, at } = await finished(t, { "a.txt": "비서\n" });
  await writeFile(path.join(shop, "a.txt"), "나\n");
  git(shop, "commit", "-qam", "mine");
  const w = screen(t);
  const { view } = await w.compare(id);
  expect(view!.conflicts).toEqual(["a.txt"]);
  const before = await now();
  const tip = git(at, "rev-parse", "HEAD");
  const answer = await w.merge(id, view!);
  expect(answer.notice).toBeUndefined();
  expect(answer.error).toContain("충돌이 나서 합치지 않았습니다");
  expect(await now()).toEqual(before);
  expect([git(at, "rev-parse", "HEAD"), git(at, "status", "--porcelain"), await read(at, "a.txt")]).toEqual([tip, " M a.txt\n", "비서\n"]);
  expect((await t.chief.state()).compares![id]).not.toHaveProperty("merged");
}, SLOW);

test("합치다가 막히면(훅) 합치기를 거두고 원래대로 되돌린다. 목표가 고친 것은 그 가지에 남는다", async () => {
  const t = await app().boot();
  const { id, at } = await finished(t, { "a.txt": "비서\n" });
  await hook("pre-merge-commit", "echo 막음 >&2; exit 1");
  const w = screen(t);
  const { view } = await w.compare(id);
  const before = await now();
  const { error } = await w.merge(id, view!);
  expect(error).toContain("합치기가 실패해 원래 상태로 되돌렸습니다");
  expect(error).toContain(`gaon/${path.basename(at)}에 커밋해 두었고`);
  expect(await now()).toEqual(before);
  expect(git(at, "show", "HEAD:a.txt")).toBe("비서\n");
  expect((await t.chief.state()).compares![id]).not.toHaveProperty("merged");
}, SLOW);

test("본 뒤에 바뀌었으면 합치지 않는다", async () => {
  const t = await app().boot();
  const { id, at } = await finished(t);
  const w = screen(t);
  const { view } = await w.compare(id);
  await writeFile(path.join(at, "new.txt"), "본 뒤에 바뀜\n");
  const before = await now();
  expect((await w.merge(id, view!)).error).toBe("확인한 뒤 현재 가지나 목표의 worktree가 바뀌었습니다. 다시 확인해 주세요");
  expect(await now()).toEqual(before);
}, SLOW);

test.each([
  ["없음", undefined],
  ["글", "x"],
  ["빈 것", {}],
  ["글이 아닌 값", { into: "main", head: 1, tip: {}, tree: [] }],
])("화면이 본 것을 바르게 보내지 않으면 합치지 않는다: %s", async (_, seen) => {
  const t = await app().boot();
  const { id } = await finished(t);
  const w = screen(t);
  const before = await now();
  await w.c.handle({ type: "chief.merge", goalId: id, seen } as unknown as ClientMsg);
  expect(w.answers().at(-1)!.error).toBe("확인한 내용이 없습니다. 다시 비교해 주세요");
  expect(await now()).toEqual(before);
}, SLOW);

test("두 창에서 함께 눌러도 한 번만 합친다", async () => {
  const t = await app().boot();
  const { id } = await finished(t);
  const [w, other] = [screen(t), screen(t)];
  const { view } = await w.compare(id);
  const before = head();
  await Promise.all([w.merge(id, view!), other.merge(id, view!), w.merge(id, view!)]);
  expect(git(shop, "rev-list", "--count", "--merges", `${before}..HEAD`).trim()).toBe("1");
  expect([...w.answers(), ...other.answers()].filter((x) => x.notice)).toHaveLength(1);
}, SLOW);

test("합치는 동안에는 다른 창의 합치기와 그 폴더들의 채팅 전송을 거절한다", async () => {
  const a = app();
  const t = await a.boot();
  const { id } = await finished(t);
  const [w, other] = [screen(t), screen(t)];
  const { view } = await w.compare(id);
  await w.c.handle({ type: "chief.goal.chat", goalId: id });
  await w.c.handle({ type: "chat.open", workspaceId: shop, chatId: "here", harness: "claude" });
  const [started, go] = [path.join(tmp, "started"), path.join(tmp, "go")];
  await hook("pre-merge-commit", `touch '${started}'; while [ -f '${started}' ] && [ ! -f '${go}' ]; do sleep 0.05; done`);
  const first = w.merge(id, view!);
  await until(() => existsSync(started));
  const worked = a.worked.length;
  expect((await other.merge(id, view!)).error).toBe("이 폴더의 파일을 바꾸는 중입니다. 잠시 뒤에 다시 눌러 주세요");
  const chatId = (await t.goal(id)).chatId;
  for (const c of ["here", chatId]) await w.c.handle({ type: "chat.send", workspaceId: shop, chatId: c, text: "지금" });
  await until(() => w.all("chat.event").filter((m) => m.event.type === "error" && m.event.message.includes("이 폴더의 파일을 바꾸는 중입니다")).length === 2);
  expect(a.worked).toHaveLength(worked);
  await writeFile(go, "");
  await first;
  expect(w.answers().at(-1)!.notice).toBe("main에 합쳤습니다");
}, SLOW);

test("폰에서는 비교도 합치기도 못 하고, 끝나지 않았거나 worktree가 아니거나 비서가 시작하지 않은 목표는 거절한다", async () => {
  const t = await app().boot();
  const { id } = await finished(t);
  const w = screen(t);
  const { view } = await w.compare(id);
  const before = await now();
  const count = w.answers().length;
  await w.merge(id, view!, "phone");
  await w.c.handle({ type: "chief.compare", goalId: id }, "phone");
  expect(w.answers()).toHaveLength(count);
  expect(w.all("error").map((e) => e.message)).toEqual(["폰에서 쓸 수 없는 명령입니다", "폰에서 쓸 수 없는 명령입니다"]);

  const asking = await t.start("[[ask]] 묻는 일", "shop", { worktree: true });
  await until(async () => (await t.goal(asking)).status === "waiting-user");
  const plain = await t.start("그냥 할 일");
  await until(async () => (await t.goal(plain)).status === "done");
  await t.goals.put({ ...(await t.goal(id)), id: "mine" });
  for (const [goal, why] of [[asking, "목표가 끝난 뒤에"], [plain, "worktree에서 한 목표가 아니라"], ["mine", "비서가 시작한 목표가 아닙니다"], ["없음", "없는 목표입니다"], [{ id }, "없는 목표입니다"]] as [string, string][]) {
    expect((await w.compare(goal)).error).toContain(why);
    expect((await w.merge(goal, view!)).error).toContain(why);
  }
  // 화면의 "비교"도 할 수 있는 목표에만 있다.
  expect(Object.keys((await t.chief.state()).compares!)).toEqual([id]);
  await t.projects.remove(t.ids.shop!);
  expect((await w.merge(id, view!)).error).toContain("목록에 없는 프로젝트");
  expect((await t.chief.state()).compares).toBeUndefined();
  expect(await now()).toEqual(before);
}, SLOW);

test("프로젝트 폴더에서 목표가 돌면(링크를 거친 경로여도) 합치지 않고, 끝나면 합친다", async () => {
  const t = await app().boot();
  const { id } = await finished(t);
  const w = screen(t);
  const { view } = await w.compare(id);
  const link = path.join(tmp, "link");
  await symlink(shop, link);
  const busy = { ...(await t.goal(id)), id: "busy", chatId: "window", cwd: link, workspaceId: link, status: "waiting-user" as const };
  await t.goals.put(busy);
  const before = await now();
  expect((await w.merge(id, view!)).error).toContain("이 폴더에서 목표가 진행 중입니다");
  expect(await now()).toEqual(before);
  // 다른 프로젝트에서 도는 목표는 상관없다.
  await t.goals.put({ ...busy, cwd: blog, workspaceId: blog });
  expect((await w.merge(id, view!)).notice).toBe("main에 합쳤습니다");
}, SLOW);

test("프로젝트 폴더의 채팅이 응답하는 중이면 합치지 않는다", async () => {
  const a = app();
  const t = await a.boot();
  const { id } = await finished(t);
  const w = screen(t);
  await w.c.handle({ type: "workspace.open", dir: shop });
  await w.c.handle({ type: "chat.open", workspaceId: shop, chatId: "c", harness: "claude" });
  const turn = w.c.handle({ type: "chat.send", workspaceId: shop, chatId: "c", text: "멈춰 있기" });
  await until(() => a.release.length > 0);
  const { view } = await w.compare(id);
  const before = await now();
  expect((await w.merge(id, view!)).error).toBe("현재 폴더나 목표의 채팅이 응답 중입니다. 끝난 뒤에 합쳐 주세요");
  expect(await now()).toEqual(before);
  a.release.splice(0).forEach((r) => r());
  await turn;
  expect((await w.merge(id, view!)).notice).toBe("main에 합쳤습니다");
}, SLOW);

test("중단한 목표도 비교하고 합칠 수 있고, worktree를 지웠으면 가지에 커밋한 것만 합친다", async () => {
  const t = await app().boot();
  const id = await t.start("[[ask]] 하다 만 일", "shop", { worktree: true });
  await t.reported(1);
  await t.chief.send("#1 중단");
  const at = (await t.goal(id)).cwd;
  await writeFile(path.join(at, "half.txt"), "반\n");
  git(at, "add", ".");
  git(at, "commit", "-qm", "half");
  git(shop, "worktree", "remove", at);
  await rm(at, { recursive: true, force: true });
  expect((await t.chief.state()).compares![id]).toMatchObject({ status: "stopped" });
  const w = screen(t);
  const { view } = await w.compare(id);
  expect(view!.files.map((f) => f.path)).toEqual(["half.txt"]);
  expect((await w.merge(id, view!)).notice).toBe("main에 합쳤습니다");
  expect(await read(shop, "half.txt")).toBe("반\n");
}, SLOW);
