// 비서가 시작한 목표의 채팅으로 가기: 닫았거나 다시 켠 뒤에도 열리고, 재개에도 상한이 걸리고 한 번만 돈다.
import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { app, shop, tmp, until, useDirs } from "./app.fixture";

useDirs();

test("다시 켠 뒤 눌러서 그 채팅을 열고, 두 창에서 동시에 재개해도 한 번만 돈다", async () => {
  const a = app();
  const first = await a.boot();
  const id = await first.start("[[ask]] 결제 넣기");
  await until(async () => (await first.goal(id)).status === "waiting-user");
  await first.stop();

  const t = await a.boot();
  expect((await t.goal(id)).status).toBe("paused");
  const w1 = t.window();
  const w2 = t.window();
  await w1.c.handle({ type: "chief.goal.chat", goalId: id });
  const chat = w1.all("chief.chat")[0]!;
  expect(chat).toEqual({ type: "chief.chat", workspaceId: shop, chatId: (await t.goal(id)).chatId });
  expect(w1.all("chat.ready")).toContainEqual(expect.objectContaining({ chatId: chat.chatId, hosted: true }));
  await w2.c.handle({ type: "workspace.open", dir: shop });
  expect(w2.all("chat.ready")).toContainEqual(expect.objectContaining({ chatId: chat.chatId, hosted: true }));

  const judged = a.judged.length;
  await Promise.all([w1, w2].map((w) => w.c.handle({ type: "goal.resume", goalId: id })));
  await until(async () => (await t.goal(id)).status === "waiting-user");
  await Bun.sleep(30);
  // 판단은 한 번만 돌았다(답이 없어 다시 묻는다).
  expect(a.judged.length - judged).toBe(1);
  await w1.c.handle({ type: "goal.reply", goalId: id, text: "네" });
  await until(async () => (await t.goal(id)).status === "done");
  expect(a.worked).toEqual([{ cwd: shop, text: expect.any(String) }]);
});

test("채팅 열기: 닫았거나 다시 켠 채팅은 저장한 세션으로 잇고, 없는 목표·뺀 프로젝트·폰에서는 열지 않는다", async () => {
  const a = app();
  const first = await a.boot();
  const id = await first.start("끝날 일");
    await until(async () => (await readFile(path.join(tmp, "hosted.json"), "utf8").catch(() => "")).includes("s-shop"));
  await first.stop();

  const t = await a.boot();
  const w = t.window();
  await w.c.handle({ type: "chief.goal.chat", goalId: id });
  const { chatId } = w.all("chief.chat")[0]!;
  expect(w.all("chat.transcript").at(-1)!.items).toContainEqual({ type: "user", text: "지난 기록 s-shop" });
  await w.c.handle({ type: "chat.send", workspaceId: shop, chatId, text: "이어서" });
  await until(() => a.worked.length === 2);
  expect(a.worked[1]!.resume).toBe("s-shop");

  // 닫아도 비서 대화에서 다시 열 수 있다.
  await w.c.handle({ type: "chat.close", workspaceId: shop, chatId });
  await w.c.handle({ type: "chief.goal.chat", goalId: id });
  expect(w.all("chief.chat")).toHaveLength(2);
  expect(w.all("error")).toEqual([]);

  const phone = t.window();
  await phone.c.handle({ type: "chief.goal.chat", goalId: id }, "phone");
  expect(phone.all("chief.chat")).toEqual([]);
  await w.c.handle({ type: "chief.goal.chat", goalId: "없음" });
  expect(w.all("error").at(-1)!.message).toContain("채팅이 없습니다");

  // 목록에서 뺀 프로젝트의 채팅은 다시 열지 않는다.
  await w.c.handle({ type: "chat.close", workspaceId: shop, chatId });
  await t.projects.remove(t.ids.shop);
  await w.c.handle({ type: "chief.goal.chat", goalId: id });
  expect(w.all("error").at(-1)!.message).toContain("목록에 없는 프로젝트");
  expect(w.all("chief.chat")).toHaveLength(2);
});

test("다시 켠 뒤의 재개에도 동시 수와 하루 비용 상한이 걸린다", async () => {
  const a = app();
  const first = await a.boot();
  const id = await first.start("[[ask]] 결제 넣기");
  await until(async () => (await first.goal(id)).status === "waiting-user");
  await first.stop();

  const t = await a.boot();
  await t.limits.setSettings({ maxConcurrent: 1, dailyUsd: 5 });
  await t.start("[[work]] 다른 일", "blog");
  const w = t.window();
  await w.c.handle({ type: "workspace.open", dir: shop });
  await w.c.handle({ type: "chief.goal.chat", goalId: id });
  const judged = a.judged.filter((j) => j.text.includes("결제")).length;
  await w.c.handle({ type: "goal.resume", goalId: id });
  await until(async () => (await t.goal(id)).pauseReason?.includes("동시에 도는 목표") ?? false);
  await t.limits.setSettings({ maxConcurrent: 3, dailyUsd: 5 });
  await t.limits.spend(5);
  await w.c.handle({ type: "goal.resume", goalId: id });
  await until(async () => (await t.goal(id)).pauseReason?.includes("하루 상한") ?? false);
  expect((await t.goal(id)).status).toBe("paused");
  expect(a.judged.filter((j) => j.text.includes("결제"))).toHaveLength(judged);
});

test("이미 답한 권한 요청에 다른 창이 다시 답해도 한 번만 적용된다", async () => {
  const a = app();
  const t = await a.boot();
  const w1 = t.window();
  const w2 = t.window();
  await w1.c.handle({ type: "workspace.open", dir: shop });
  await w2.c.handle({ type: "workspace.open", dir: shop });
  const id = await t.start("[[perm]] 정리");
  await until(() => w1.all("permission.request").length === 1 && w2.all("permission.request").length === 1);
  const request = w1.all("permission.request")[0]!;
  await w1.c.handle({ type: "permission.answer", id: request.id, allow: false });
  await w2.c.handle({ type: "permission.answer", id: request.id, allow: true });
  await until(async () => (await t.goal(id)).status === "done");
  expect(a.answers).toEqual([false]);
  expect([...w1.all("error"), ...w2.all("error")]).toEqual([]);
});

test("창의 goal.add는 비서가 돌리는 목표를 실행하는 쪽에 전해, 그 폴더를 연 모든 창이 본다", async () => {
  const a = app();
  const t = await a.boot();
  const id = await t.start("[[ask]] 결제 넣기");
  await until(async () => (await t.goal(id)).status === "waiting-user");
  const windows = [t.window(), t.window()];
  for (const w of windows) await w.c.handle({ type: "workspace.open", dir: shop });
  await windows[0]!.c.handle({ type: "goal.add", goalId: id, text: "환불도" });
  expect((await t.goal(id)).added).toEqual(["환불도"]);
  for (const w of windows) expect(w.all("goal.update").at(-1)?.goal).toMatchObject({ id, added: ["환불도"], status: "waiting-user" });
});
