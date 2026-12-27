// "worktree에서 하기": 새 worktree에서 돌고, 다시 켜도 같은 worktree에서 이어지며, 막히면 아무것도 남기지 않는다.
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "bun:test";
import type { ConnectionDeps } from "../connection";
import { app, blog, shop, tmp, until, useDirs } from "./app.fixture";

useDirs();

const git = (dir: string, ...args: string[]) => {
  const r = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: dir });
  if (!r.success) throw new Error(r.stderr.toString());
  return r.stdout.toString().trim();
};
const repo = async (dir = shop) => {
  git(dir, "init", "-q", "-b", "main");
  await writeFile(path.join(dir, "a.txt"), "하나\n");
  git(dir, "add", ".");
  git(dir, "commit", "-qm", "init");
};
const worktrees = (dir = shop) => git(dir, "worktree", "list", "--porcelain").match(/^worktree /gm)!.length - 1;
const branches = (dir = shop) => git(dir, "for-each-ref", "--format=%(refname:short)", "refs/heads").split("\n");
const setups = (command: string) => ({ get: async () => ({ setup: { command, files: [] } }) }) as unknown as ConnectionDeps["setups"];

test("고르면 새 worktree에서 돌고 프로젝트 폴더는 그대로이며, 창에는 그 worktree 채팅으로 보인다", async () => {
  await repo();
  const a = app();
  const t = await a.boot();
  const w = t.window();
  await w.c.handle({ type: "workspace.open", dir: shop });
  const id = await t.start("끝날 일", "shop", { worktree: true });
  await until(async () => (await t.goal(id)).status === "done");
  const goal = await t.goal(id);
  const at = path.join(tmp, "wt", "shop", goal.chatId);
  expect(goal).toMatchObject({ workspaceId: shop, cwd: at });
  expect(a.worked.map((x) => x.cwd)).toEqual([at]);
  expect(await readFile(path.join(at, "a.txt"), "utf8")).toBe("하나\n");
  expect(git(at, "branch", "--show-current")).toBe(`gaon/${goal.chatId}`);
  expect(git(shop, "branch", "--show-current")).toBe("main");
  expect(w.all("chat.ready")).toEqual([expect.objectContaining({ workspaceId: shop, chatId: goal.chatId, hosted: true, worktree: { cwd: at, branch: `gaon/${goal.chatId}` } })]);
  expect(Object.values((await t.chief.state()).drafts)[0]).toMatchObject({ status: "started", worktree: true });
  // 고르지 않은 목표는 전처럼 프로젝트 폴더에서 돈다.
  const plain = await t.start("그냥 할 일");
  expect((await t.goal(plain)).cwd).toBe(shop);
  expect(worktrees()).toBe(1);
});

test("다시 켜면 같은 worktree에서 그 세션을 이어 돌고, 새 worktree를 만들지 않는다", async () => {
  await repo();
  const a = app();
  const first = await a.boot();
  const id = await first.start("끝날 일", "shop", { worktree: true });
  await until(async () => (await first.goal(id)).status === "done");
  const ask = await first.start("[[ask]] 결제", "shop", { worktree: true });
  await until(async () => (await first.goal(ask)).status === "waiting-user");
  const at = (await first.goal(ask)).cwd;
  const old = (await first.goal(id)).cwd;
  await writeFile(path.join(at, "하던 일.txt"), "x");
  await until(async () => (await readFile(path.join(tmp, "hosted.json"), "utf8")).includes(`s-${path.basename(old)}`));
  await first.stop();

  const seen: string[] = [];
  const b = app({ history: { list: async () => [], has: async (cwd) => (seen.push(cwd), true), read: async () => ({ items: [] }) } });
  const t = await b.boot();
  const w = t.window();
  await w.c.handle({ type: "chief.goal.chat", goalId: ask });
  expect(w.all("error")).toEqual([]);
  expect(w.all("chat.ready").at(-1)).toMatchObject({ worktree: { cwd: at } });
  await w.c.handle({ type: "goal.resume", goalId: ask });
  await until(async () => (await t.goal(ask)).status === "waiting-user");
  await w.c.handle({ type: "goal.reply", goalId: ask, text: "네" });
  await until(async () => (await t.goal(ask)).status === "done");
  // 답을 받은 뒤의 작업도 같은 worktree에서 돈다.
  expect(b.worked.map((x) => x.cwd)).toEqual([at]);
  expect(existsSync(path.join(at, "하던 일.txt"))).toBe(true);

  // 끝난 목표의 채팅도 그 worktree에서, 그 worktree에 남은 세션으로 잇는다.
  await w.c.handle({ type: "chief.goal.chat", goalId: id });
  await w.c.handle({ type: "chat.send", workspaceId: shop, chatId: (await t.goal(id)).chatId, text: "이어서" });
  await until(() => b.worked.length === 2);
  expect(b.worked[1]).toMatchObject({ cwd: old, resume: `s-${path.basename(old)}` });
  expect(seen).toEqual([old]);
  expect(worktrees()).toBe(2);
});

test("worktree가 없어졌으면 새로 만들거나 프로젝트 폴더에서 이어 가지 않고 알린다", async () => {
  await repo();
  const a = app();
  const first = await a.boot();
  const id = await first.start("[[ask]] 결제", "shop", { worktree: true });
  await until(async () => (await first.goal(id)).status === "waiting-user");
  const { cwd } = await first.goal(id);
  await first.stop();
  git(shop, "worktree", "remove", "--force", cwd);

  const t = await a.boot();
  const w = t.window();
  await w.c.handle({ type: "chief.goal.chat", goalId: id });
  expect(w.all("error").at(-1)!.message).toContain("worktree를 찾을 수 없습니다");
  await t.chief.send("#1 재개");
  expect(await t.lastNotice()).toContain("worktree를 찾을 수 없습니다");
  expect((await t.goal(id)).status).toBe("paused");
  expect(worktrees()).toBe(0);
});

test("저장한 worktree 이름이 깨졌으면 그 채팅을 프로젝트 폴더에서 열지 않는다", async () => {
  await repo();
  const a = app();
  const first = await a.boot();
  const id = await first.start("[[ask]] 결제", "shop", { worktree: true });
  await until(async () => (await first.goal(id)).status === "waiting-user");
  await first.stop();
  const file = path.join(tmp, "hosted.json");
  await writeFile(file, JSON.stringify(JSON.parse(await readFile(file, "utf8")).map((c: object) => ({ ...c, worktree: "../../blog" }))));
  const t = await a.boot();
  const w = t.window();
  await w.c.handle({ type: "chief.goal.chat", goalId: id });
  expect(w.all("error").at(-1)!.message).toContain("채팅이 없습니다");
  expect(a.opened.length).toBe(1);
});

test("상한에 막히거나 준비가 실패하거나 git 저장소가 아니면 이유를 카드에 적고 worktree도 가지도 남기지 않는다", async () => {
  await repo();
  const ran = path.join(tmp, "ran");
  const a = app({ setups: setups(`echo x >> '${ran}'; exit 3`) });
  const t = await a.boot();
  const failed = async (project: string, over = {}) => {
    await t.start("할 일", project, { worktree: true, ...over });
    const d = Object.values((await t.chief.state()).drafts).at(-1)!;
    expect(d.status).toBe("open");
    return d.error;
  };
  await t.limits.setSettings({ maxConcurrent: 3, dailyUsd: 5 });
  expect(await failed("shop", { maxUsd: 9 })).toContain("설정 → 비서");
  // 막힐 목표로 준비 명령을 돌리지 않는다.
  expect(existsSync(ran)).toBe(false);
  expect(await failed("shop")).toContain("worktree 준비에 실패했습니다");
  expect(existsSync(ran)).toBe(true);
  expect(await failed("blog")).toContain("git 저장소가 아니라");
  expect(worktrees()).toBe(0);
  expect(branches()).toEqual(["main"]);
  expect(await t.goals.all()).toEqual([]);
  expect(t.host.snapshot().flatMap((w) => w.chats)).toEqual([]);
});

test("worktree를 준비하는 동안 다른 초안을 시작할 수 있고, 같은 초안은 두 번 시작되지 않는다", async () => {
  await repo();
  const gate = path.join(tmp, "gate");
  const a = app({ setups: setups(`while [ ! -f '${gate}' ]; do sleep 0.02; done`) });
  const t = await a.boot();
  const slow = t.start("[[ask]] 오래 준비", "shop", { worktree: true });
  await until(async () => Object.values((await t.chief.state()).drafts)[0]?.status === "starting");
  const [draft] = Object.values((await t.chief.state()).drafts);
  await expect(t.chief.start(draft!.id, { projectId: t.ids.shop!, text: "다시", maxSteps: 1 })).rejects.toThrow("이미 시작");
  const other = await t.start("[[ask]] 다른 일", "blog");
  expect((await t.goal(other)).cwd).toBe(blog);
  await writeFile(gate, "");
  expect((await t.goal(await slow)).cwd).toContain(path.join("wt", "shop"));
});

test("비서 모델은 worktree를 고를 수 없고, 이상한 값은 거부한다", async () => {
  await repo();
  const a = app();
  const t = await a.boot();
  await t.chief.send(`shop에 부탁[[t]]${JSON.stringify([["propose_goal", { project_id: t.ids.shop, text: "할 일", worktree: true }]])}`);
  const [draft] = Object.values((await t.chief.state()).drafts);
  expect(draft).not.toHaveProperty("worktree");
  await expect(t.chief.start(draft!.id, { projectId: t.ids.shop!, text: "x", maxSteps: 1, worktree: "../x" })).rejects.toThrow("worktree 여부");
  expect(worktrees()).toBe(0);
});

test("비서의 목표가 쓰는 worktree는 창에서 지울 수 없고, 끝나고 채팅을 닫으면 지울 수 있다", async () => {
  await repo();
  const a = app();
  const first = await a.boot();
  const id = await first.start("[[ask]] 결제", "shop", { worktree: true });
  await until(async () => (await first.goal(id)).status === "waiting-user");
  const { chatId } = await first.goal(id);
  // 다시 켜서 채팅이 아직 열리지 않은 때도 지우지 않는다.
  await first.stop();
  const t = await a.boot();
  const w = t.window();
  await w.c.handle({ type: "workspace.open", dir: shop });
  const remove = async () => {
    await w.c.handle({ type: "worktree.remove", workspaceId: shop, name: chatId });
    return w.all("worktrees").at(-1)!.error;
  };
  expect(await remove()).toContain("끝나지 않은 목표가 쓰고 있어");
  await w.c.handle({ type: "chief.goal.chat", goalId: id });
  await w.c.handle({ type: "goal.stop", goalId: id });
  expect(await remove()).toContain("채팅이 열려 있어");
  await w.c.handle({ type: "chat.close", workspaceId: shop, chatId });
  expect(await remove()).toBeUndefined();
  expect(worktrees()).toBe(0);
});
