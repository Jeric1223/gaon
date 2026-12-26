// 비서의 일시정지·재개·중단: "#번호 명령"은 바로, 모델이 고른 것은 카드만. 대상은 서버가 확인한다.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { expect, test } from "bun:test";
import { app, shop, until, useDirs } from "./app.fixture";

useDirs();

const call = (words: string, ...calls: [string, Record<string, unknown>][]) => `${words}[[t]]${JSON.stringify(calls)}`;

/** 질문을 하고 기다리는 목표 하나(#1). */
async function asking(text = "[[ask]] 결제 넣기") {
  const a = app();
  const t = await a.boot();
  const id = await t.start(text);
  await t.reported(1);
  const status = async () => (await t.goal(id)).status;
  return { a, t, id, status };
}

test("\"#번호 일시정지·재개·중단\"은 모델 없이 바로 한다. 다른 말이 붙으면 명령이 아니다", async () => {
  const { a, t, id, status } = await asking();
  const turns = a.modelSaw.length;
  await t.chief.send("#1 일시정지");
  expect(await status()).toBe("paused");
  expect(await t.lastNotice()).toBe("shop · '[[ask]] 결제 넣기': 일시정지했습니다. 지금 도는 작업 턴은 끝까지 가고 새 턴은 시작하지 않습니다.");
  await t.chief.send("#1 재개해 줘");
  await until(async () => (await status()) === "waiting-user");
  await t.reported(2);
  await t.chief.send("#1 중단해");
  expect(await status()).toBe("stopped");
  expect(await t.lastNotice()).toBe("shop · '[[ask]] 결제 넣기': 중단했습니다.");
  expect(a.modelSaw).toHaveLength(turns);
  expect((await t.goal(id)).autonomy).toBe("ask-user");

  const other = await t.start("[[ask]] 글");
  await t.reported(3);
  await t.chief.send("#3 중단하지 마");
  await until(async () => (await t.goal(other)).status === "done");
  expect(a.judged.flatMap((j) => j.notes)).toEqual(["질문: 카드 결제도 넣을까요?\n답: 중단하지 마"]);
});

test("끝난·중단한·이미 일시정지한·재개할 것 없는 목표와 없는 번호에는 아무것도 하지 않고 이유를 알린다", async () => {
  const { a, t, id, status } = await asking();
  await t.chief.send("#7 중단");
  expect(await t.lastNotice()).toBe("#7 소식이 없습니다. 아무것도 하지 않았습니다.");
  await t.chief.send("#1 재개");
  expect(await t.lastNotice()).toContain("일시정지한 목표가 아니라(답을 기다림) 재개하지 않았습니다");
  await t.chief.send("#1 일시정지");
  await t.chief.send("#1 일시정지");
  expect(await t.lastNotice()).toContain("이미 일시정지한 목표라 아무것도 하지 않았습니다");
  for (const [finished, word] of [["stopped", "중단"], ["done", "완료"], ["failed", "실패"]] as const) {
    await t.goals.put({ ...(await t.goal(id)), status: finished });
    for (const action of ["일시정지", "재개", "중단"]) {
      await t.chief.send(`#1 ${action}`);
      expect(await t.lastNotice()).toContain(`이미 ${word}한 목표라 아무것도 하지 않았습니다`);
      expect(await status()).toBe(finished);
    }
  }
  expect(a.judged).toHaveLength(1);
});

test("비서가 시작하지 않은 목표와 목록에서 뺀 프로젝트의 목표는 말로도 카드로도 다루지 않는다", async () => {
  const { a, t, id, status } = await asking();
  await t.goals.put({ ...(await t.goal(id)), id: "mine", chatId: "c1" });
  await t.chief.send(call("shop 목표 중단", ["stop_goal", { goal_id: "mine" }], ["pause_goal", { goal_id: "없음" }]));
  expect(a.results.slice(-2)).toEqual(["거부: 비서가 시작한 목표가 아닙니다. 아무것도 하지 않았습니다", "거부: 없는 목표입니다. 아무것도 하지 않았습니다"]);
  expect((await t.goal("mine")).status).toBe("waiting-user");

  await t.chief.send(call("중단해", ["stop_goal", { goal_id: id }]));
  const [card] = await t.items("control");
  await t.projects.remove(t.ids.shop);
  await t.chief.send("#1 중단");
  expect(await t.lastNotice()).toContain("목록에 없는 프로젝트의 목표입니다");
  await t.chief.sendControl(card!.controlId);
  expect((await t.chief.state()).controls[card!.controlId!]).toMatchObject({ status: "open", error: expect.stringContaining("목록에 없는 프로젝트") });
  await t.chief.send(call("중단해", ["pause_goal", { goal_id: id }]));
  expect(a.results.at(-1)).toContain("거부: 목록에 없는 프로젝트");
  expect(await status()).toBe("waiting-user");
});

test("모델이 고른 것은 카드만 올리고 눌러야 한다. 두 창에서 동시에 눌러도 한 번, 폰에서는 안 된다", async () => {
  const { a, t, id, status } = await asking();
  // 자료에 속아 모델이 멋대로 부른 것과 같다.
  await t.chief.send(call("지금 뭐 돌고 있어?", ["stop_goal", { goal_id: id }], ["stop_goal", { goal_id: id }]));
  expect(a.results.at(-2)).toBe("중단 카드를 보여 줬습니다. 사용자가 눌러야 실행됩니다.");
  expect(a.results.at(-1)).toBe("거부: 이 카드는 이미 올렸습니다");
  expect(await status()).toBe("waiting-user");
  const [card] = await t.items("control");
  expect((await t.chief.state()).controls[card!.controlId!]).toMatchObject({ action: "stop", goalId: id, target: "shop · '[[ask]] 결제 넣기'", status: "open", open: true });

  const phone = t.window();
  await phone.c.handle({ type: "chief.control.send", controlId: card!.controlId! }, "phone");
  await phone.c.handle({ type: "chief.send", text: "#1 중단" }, "phone");
  expect(phone.all("error").map((m) => m.message)).toEqual(["폰에서 쓸 수 없는 명령입니다", "폰에서 쓸 수 없는 명령입니다"]);
  expect(await status()).toBe("waiting-user");

  const w1 = t.window();
  const w2 = t.window();
  await Promise.all([w1, w2].map((w) => w.c.handle({ type: "chief.control.send", controlId: card!.controlId! })));
  expect([...w1.all("error"), ...w2.all("error")].map((m) => m.message)).toEqual(["이미 실행한 카드입니다"]);
  expect(await status()).toBe("stopped");
  expect((await t.items("notice")).filter((n) => n.text.endsWith(": 중단했습니다."))).toHaveLength(1);
});

test("카드를 올린 뒤 상태가 바뀌어 할 수 없게 됐으면 실행하지 않는다", async () => {
  const { t, id, status } = await asking();
  await t.chief.send(call("멈춰", ["pause_goal", { goal_id: id }]));
  const [card] = await t.items("control");
  await t.chief.send("#1 중단");
  expect((await t.chief.state()).controls[card!.controlId!]!.open).toBe(false);
  await t.chief.sendControl(card!.controlId);
  expect((await t.chief.state()).controls[card!.controlId!]!.error).toContain("이미 중단한 목표");
  expect(await status()).toBe("stopped");
});

test("어느 목표인지 분명하지 않으면 실행하지 않고 번호 목록으로 묻는다", async () => {
  const a = app();
  const t = await a.boot();
  const one = await t.start("[[work]] 결제");
  const two = await t.start("[[work]] 글", "blog");
  await until(() => a.worked.length === 2);
  await t.chief.send(call("그만해", ["stop_goal", { goal_id: one }]));
  expect(a.results.at(-1)).toContain("거부: 어느 목표인지 분명하지 않습니다");
  expect(await t.lastNotice()).toBe("어느 목표를 중단할까요? #1 shop · '[[work]] 결제' (작업 중), #2 blog · '[[work]] 글' (작업 중)\n\"#번호 중단\"처럼 적어 주세요.");
  expect(await t.items("control")).toEqual([]);
  await t.chief.send(call("blog 그만", ["stop_goal", { goal_id: one }]));
  expect(await t.items("control")).toEqual([]);
  await t.chief.send("#2 일시정지");
  expect([(await t.goal(one)).status, (await t.goal(two)).status]).toEqual(["running", "paused"]);
});

test("재개에도 지시·비용·동시·하루 상한이 그대로 걸리고, 권한은 여전히 사람에게 묻는다", async () => {
  const { a, t, id, status } = await asking("[[ask]] 결제 넣기");
  const pause = async (over = {}) => {
    await t.chief.send("#1 일시정지");
    await t.goals.put({ ...(await t.goal(id)), ...over });
  };
  const turns = a.worked.length;
  await pause({ step: 30 });
  await t.chief.send("#1 재개");
  await until(async () => (await t.goal(id)).pauseReason === "지시 상한");
  await t.goals.put({ ...(await t.goal(id)), step: 0, costUsd: 2, maxUsd: 2 });
  await t.chief.send("#1 재개");
  await until(async () => (await t.goal(id)).pauseReason === "비용 상한");
  await t.goals.put({ ...(await t.goal(id)), costUsd: 0, maxUsd: undefined });

  await t.limits.setSettings({ maxConcurrent: 1, dailyUsd: 5 });
  await t.start("[[work]] 다른 일", "blog");
  await t.chief.send("#1 재개");
  expect(await t.lastNotice()).toContain("동시에 도는 목표");
  await t.limits.setSettings({ maxConcurrent: 3, dailyUsd: 5 });
  await t.limits.spend(5);
  await t.chief.send("#1 재개");
  expect(await t.lastNotice()).toContain("하루 상한");
  expect(await status()).toBe("paused");
  expect(a.worked.filter((w) => w.cwd === shop)).toHaveLength(turns);
});

test("중단은 도는 작업 턴을 끊는다. 일시정지 뒤에는 새 턴이 없고, 그 뒤의 중단도 남은 턴을 끊는다", async () => {
  const a = app();
  const t = await a.boot();
  const one = await t.start("[[work]] 결제");
  await until(() => a.worked.length === 1);
  await t.chief.send("#1 일시정지");
  expect(await t.lastNotice()).toContain("없습니다");
  await t.chief.send(call("shop 멈춰", ["pause_goal", { goal_id: one }]));
  await t.chief.sendControl((await t.items("control")).at(-1)!.controlId);
  expect((await t.goal(one)).status).toBe("paused");
  expect(a.interrupted).toEqual([]);
  const judged = a.judged.length;
  await t.chief.send(call("shop 중단", ["stop_goal", { goal_id: one }]));
  await t.chief.sendControl((await t.items("control")).at(-1)!.controlId);
  expect(a.interrupted).toEqual([shop]);
  await Bun.sleep(30);
  expect((await t.goal(one)).status).toBe("stopped");
  expect([a.worked.length, a.judged.length]).toEqual([1, judged]);
});

test("일시정지 뒤 돌던 턴이 끝나도 다음 판단과 턴은 없다", async () => {
  const a = app();
  const t = await a.boot();
  const id = await t.start("[[work]] 결제");
  await until(() => a.worked.length === 1);
  await t.chief.send(call("멈춰", ["pause_goal", { goal_id: id }]));
  await t.chief.sendControl((await t.items("control"))[0]!.controlId);
  const judged = a.judged.length;
  a.release[0]!();
  await Bun.sleep(50);
  expect([a.worked.length, a.judged.length, (await t.goal(id)).status]).toEqual([1, judged, "paused"]);
});

test("중단은 도는 판단도 끊는다. 일시정지는 끊지 않는다", async () => {
  const a = app();
  const t = await a.boot();
  const id = await t.start("[[think]] 결제");
  await until(() => a.thinking.length === 1);
  await t.chief.send(call("멈춰", ["pause_goal", { goal_id: id }]));
  await t.chief.sendControl((await t.items("control"))[0]!.controlId);
  expect(a.aborted).toEqual([]);
  await t.chief.send(call("중단", ["stop_goal", { goal_id: id }]));
  await t.chief.sendControl((await t.items("control")).at(-1)!.controlId);
  await until(() => a.aborted.length === 1);
  await Bun.sleep(30);
  expect([a.worked.length, (await t.goal(id)).status]).toEqual([0, "stopped"]);
});

test("답을 마친 뒤에 남은 도구로는 카드를 올리지 못한다", async () => {
  const { a, t, id } = await asking();
  await t.chief.send(call("상태"));
  const tools = a.opened.at(-1)!.chief!.tools();
  const [near, far] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "t", version: "1" });
  await tools.instance.connect(far);
  await client.connect(near);
  const out = await client.callTool({ name: "stop_goal", arguments: { goal_id: id } });
  await client.close();
  expect(out.isError).toBe(true);
  expect(JSON.stringify(out.content)).toContain("사용자의 말에 답하는 중에만");
  expect(await t.items("control")).toEqual([]);
});

test("중단하면 그 턴이 기다리던 권한은 거절한다", async () => {
  const a = app();
  const t = await a.boot();
  const id = await t.start("[[perm]] 정리");
  await t.reported(1);
  expect(a.answers).toEqual([]);
  await t.chief.send("#1 중단");
  await until(() => a.answers.length === 1);
  expect(a.answers).toEqual([false]);
  expect((await t.goal(id)).status).toBe("stopped");
});
