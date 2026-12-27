// 자리를 비운 사이의 목표: 도는 수를 세는 것, 소식의 종류, 안 읽은 수.
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "bun:test";
import { app, shop, tmp, until, useDirs } from "./app.fixture";

useDirs();

test("창이 열지 않은 프로젝트의 목표도 저장소가 세고, 끝나면 뺀다", async () => {
  const t = await app().boot();
  const moving: number[] = [];
  t.goals.watchMoving((n) => moving.push(n));
  const w = t.window();
  await w.c.handle({ type: "workspace.open", dir: shop });
  await t.start("[[ask]] 글 정리", "blog");
  await t.reported(1);
  expect(w.all("goal.update")).toEqual([]);
  expect(moving).toEqual([0, 1]);
  // 창이 연 프로젝트의 목표가 더해져도 목표마다 한 번만 센다.
  await t.start("[[ask]] 결제", "shop");
  await t.reported(2);
  expect(w.all("goal.update").length).toBeGreaterThan(0);
  expect(moving).toEqual([0, 1, 2]);
  await t.chief.send("#1 네");
  await t.reported(3);
  expect(moving).toEqual([0, 1, 2, 1]);
});

test("답 대기·완료·실패·스스로 멈춤은 종류를 적은 소식이 한 번 오고, 사용자가 멈춘 것은 오지 않는다", async () => {
  const t = await app().boot();
  const kinds = async () => (await t.items("report")).map((i) => i.kind);
  await t.start("[[ask]] 하나");
  await t.reported(1);
  await t.chief.send("#1 네");
  await t.reported(2);
  await t.start("[[fail]] 둘");
  await t.reported(3);
  expect(await kinds()).toEqual(["waiting", "done", "failed"]);

  const id = await t.start("[[ask]] 셋");
  await t.reported(4);
  await t.chief.send("#4 일시정지");
  expect((await t.goal(id)).status).toBe("paused");
  expect(await kinds()).toEqual(["waiting", "done", "failed", "waiting"]);

  await t.start("[[work]] 넷", "blog");
  await until(async () => (await t.goals.all()).at(-1)!.status === "running");
  await t.host.close();
  const next = await app().boot();
  expect((await next.items("report")).at(-1)).toMatchObject({ kind: "paused" });
  expect(await next.items("report")).toHaveLength(5);
});

test("안 읽은 수는 모든 창에 같고, 읽은 자리는 다시 켜도 남으며 뒤로 가지 않는다", async () => {
  const t = await app().boot();
  const [a, b] = [t.window(), t.window()];
  await a.c.handle({ type: "chief.open" });
  await b.c.handle({ type: "chief.open" });
  const unread = (w: typeof a) => w.all("chief.state").at(-1)!.unread;
  expect(unread(a)).toBeUndefined();
  await t.start("[[ask]] 하나");
  await t.reported(1);
  await t.start("[[ask]] 둘", "blog");
  await t.reported(2);
  await until(() => unread(a) === 2 && unread(b) === 2);

  await a.c.handle({ type: "chief.seen", report: 1 });
  expect([unread(a), unread(b)]).toEqual([1, 1]);
  await a.c.handle({ type: "chief.seen", report: 0 });
  expect(unread(a)).toBe(1);
  // 아직 오지 않은 소식을 미리 읽지 않는다.
  await a.c.handle({ type: "chief.seen", report: 999 });
  expect(unread(b)).toBeUndefined();
  await t.chief.send("#1 네");
  await t.reported(3);
  await until(() => unread(b) === 1);

  await t.stop();
  const next = await app().boot();
  // #3과, 다시 켜서 멈춘 "둘"의 소식.
  expect((await next.chief.state()).unread).toBe(2);
});

test("이상한 번호와 폰은 거절하고, 읽은 자리가 없는 예전 대화는 모두 읽은 것으로 본다", async () => {
  const t = await app().boot();
  await t.start("[[ask]] 하나");
  await t.reported(1);
  const w = t.window();
  for (const report of ["1", 1.5, -1, null]) await w.c.handle({ type: "chief.seen", report: report as number });
  expect(w.all("error").map((m) => m.message)).toEqual(Array(4).fill("소식 번호가 아닙니다"));
  await w.c.handle({ type: "chief.seen", report: 1 }, "phone");
  expect(w.all("error").at(-1)!.message).toContain("폰에서 쓸 수 없는");
  expect((await t.chief.state()).unread).toBe(1);

  await t.chief.send("#1 네");
  await t.reported(2);
  await t.stop();
  const file = path.join(tmp, "chief", "chat.json");
  const { seen: _, ...old } = JSON.parse(await readFile(file, "utf8"));
  await writeFile(file, JSON.stringify(old));
  expect((await (await app().boot()).chief.state()).unread).toBeUndefined();
});
