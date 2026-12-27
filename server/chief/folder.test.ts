// 같은 폴더에서 도는 목표가 있으면 비서의 목표를 시작하지 않는다. 서버에서 막으므로 창이 여럿이어도 같다.
import { symlink } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "bun:test";
import { app, blog, shop, tmp, until, useDirs } from "./app.fixture";

useDirs();

type T = Awaited<ReturnType<ReturnType<typeof app>["boot"]>>;
const git = (...args: string[]) => expect(Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: shop }).success).toBe(true);
const content = (t: T, text: string, over = {}) => ({ projectId: t.ids.shop!, text, maxSteps: 30, autonomy: "ask-user" as const, ...over });
const draft = async (t: T, text: string) => {
  await t.chief.send(`shop에 부탁[[t]]${JSON.stringify([["propose_goal", { project_id: t.ids.shop, text }]])}`);
  return (await t.items("draft")).at(-1)!.draftId!;
};
/** 창이 연 폴더의 채팅에서 사용자가 직접 거는 목표. */
const chatIn = async (t: T, dir: string, chatId = "mine") => {
  const w = t.window();
  await w.c.handle({ type: "workspace.open", dir });
  const { workspaceId } = w.all("workspace.ready")[0]!;
  await w.c.handle({ type: "chat.open", harness: "claude", workspaceId, chatId });
  return { w, goal: (text: string) => w.c.handle({ type: "goal.start", workspaceId, chatId, text }) };
};

test("두 창에서 서로 다른 초안을 동시에 눌러도 하나만 시작하고, 막힌 카드에는 이유와 worktree 선택지가 남는다", async () => {
  git("init", "-q", "-b", "main");
  git("commit", "-q", "--allow-empty", "-m", "init");
  const t = await app().boot();
  const ids = [await draft(t, "[[ask]] 하나"), await draft(t, "[[ask]] 둘")];
  const [a, b] = [t.window(), t.window()];
  await Promise.all([a.c.handle({ type: "chief.draft.start", draftId: ids[0]!, content: content(t, "[[ask]] 하나") }), b.c.handle({ type: "chief.draft.start", draftId: ids[1]!, content: content(t, "[[ask]] 둘") })]);
  expect(await t.goals.all()).toHaveLength(1);
  const [goal] = await t.goals.all();
  const { drafts } = await t.chief.state();
  const started = ids.find((id) => drafts[id]!.status === "started")!;
  const blocked = ids.find((id) => id !== started)!;
  expect(drafts[started]).not.toHaveProperty("folderBusy");
  expect(drafts[blocked]).toMatchObject({ status: "open", folderBusy: true, error: expect.stringContaining(`이미 도는 목표가 있어 시작하지 않았습니다: '${goal!.text}'`) });
  expect(t.host.snapshot().flatMap((w) => w.chats)).toHaveLength(1);
  // 다시 눌러도 막힌다.
  await t.chief.start(blocked, content(t, "다시"));
  expect(await t.goals.all()).toHaveLength(1);

  await t.chief.start(blocked, content(t, "[[ask]] 둘", { worktree: true }));
  const after = (await t.chief.state()).drafts[blocked]!;
  expect(after).toMatchObject({ status: "started", worktree: true });
  expect(after).not.toHaveProperty("folderBusy");
  expect((await t.goal(after.goalId!)).cwd).toStartWith(path.join(tmp, "wt", "shop"));
});

test("사용자가 창에서 건 목표와도 겹치지 않는다. 링크로 연 폴더도 같은 폴더이고, 동시에 시작해도 하나만 돈다", async () => {
  const t = await app().boot();
  await symlink(shop, path.join(tmp, "link"));
  const mine = await chatIn(t, path.join(tmp, "link"));
  await mine.goal("[[ask]] 내 목표");
  expect((await t.goals.all())[0]!.cwd).toBe(path.join(tmp, "link"));
  const id = await draft(t, "x");
  await t.chief.start(id, content(t, "비서 목표"));
  expect((await t.chief.state()).drafts[id]).toMatchObject({ status: "open", folderBusy: true });
  await mine.w.c.handle({ type: "goal.stop", goalId: (await t.goals.all())[0]!.id });

  await Promise.all([t.chief.start(id, content(t, "[[ask]] 비서 목표")), mine.goal("[[ask]] 다시")]);
  expect((await t.goals.all()).filter((g) => g.status !== "stopped")).toHaveLength(1);

  // 비서의 목표가 도는 폴더에서는 창의 목표도 막고 이유를 보인다.
  const u = await app().boot();
  await u.start("[[ask]] 비서 일", "blog");
  const other = await chatIn(u, blog);
  await other.goal("내 일");
  expect(other.w.all("error").at(-1)!.message).toContain("이미 도는 목표가 있어");
});

test("다른 폴더의 목표와, 사용자가 여러 채팅에 직접 건 목표끼리는 막지 않는다", async () => {
  const t = await app().boot();
  const one = await chatIn(t, shop, "a");
  const two = await chatIn(t, shop, "b");
  await one.goal("[[ask]] 하나");
  await two.goal("[[ask]] 둘");
  expect((await t.goals.all()).map((g) => g.chatId)).toEqual(["a", "b"]);
  await t.start("[[ask]] 셋", "blog");
  expect(await t.goals.all()).toHaveLength(3);
});

test("재개도 막고 이유를 남기며, 먼저 돌던 목표가 끝나면 재개된다", async () => {
  const t = await app().boot();
  const first = await t.start("[[ask]] 하나");
  await t.reported(1);
  await t.chief.send("#1 일시정지");
  const second = await t.start("[[ask]] 둘");
  await t.reported(2);
  await t.chief.send("#1 재개");
  expect(await t.lastNotice()).toContain("이미 도는 목표가 있어");
  expect(await t.goal(first)).toMatchObject({ status: "paused", pauseReason: expect.stringContaining("[[ask]] 둘") });
  await t.chief.send("#2 네");
  await until(async () => (await t.goal(second)).status === "done");
  await t.chief.send("#1 재개");
  await until(async () => (await t.goal(first)).status === "waiting-user");
});

test("일시정지했어도 시킨 턴이 아직 돌면 그 폴더에서 시작하지 않는다", async () => {
  const a = app();
  const t = await a.boot();
  await t.start("[[work]] 오래");
  await until(() => a.release.length === 1);
  const [goal] = await t.goals.all();
  await t.host.control(goal!.id, "pause");
  const id = await draft(t, "x");
  await t.chief.start(id, content(t, "[[ask]] 다음"));
  expect((await t.chief.state()).drafts[id]).toMatchObject({ status: "open", folderBusy: true });
  a.release[0]!();
  await until(async () => {
    await t.chief.start(id, content(t, "[[ask]] 다음")).catch(() => {});
    return (await t.chief.state()).drafts[id]!.status === "started";
  });
});
