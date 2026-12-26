// 목표 소식, "#번호 답", 답 전달 카드.
import { expect, test } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { app, shop, until, useDirs } from "./app.fixture";

useDirs();

test("기다리면 소식이 오고, \"#번호 답\"은 모델 없이 그 목표에 말 그대로 한 번만 전달되며, 끝나면 소식이 온다", async () => {
  const a = app();
  const t = await a.boot();
  const id = await t.start("[[ask]] 결제 넣기");
  await t.reported(1);
  const [report] = await t.items("report");
  expect(report!.text).toBe(`#1 shop · '[[ask]] 결제 넣기' — 답을 기다립니다: 카드 결제도 넣을까요?\n"#1 답"처럼 보내면 이 목표에 전달합니다.`);
  expect((await t.chief.state()).reports[1]).toEqual({ goalId: id, open: true });
  const turns = a.modelSaw.length;

  await t.chief.send("#1 네, 카드도 넣어 주세요");
  expect(a.modelSaw).toHaveLength(turns);
  expect(await t.lastNotice()).toBe("shop · '[[ask]] 결제 넣기'에 전달했습니다: 네, 카드도 넣어 주세요");
  await t.reported(2);
  expect(a.judged.flatMap((j) => j.notes)).toEqual(["질문: 카드 결제도 넣을까요?\n답: 네, 카드도 넣어 주세요"]);
  expect((await t.items("report"))[1]!.text).toContain("끝났습니다. 모두 확인");
  expect((await t.goal(id)).status).toBe("done");
});

test("없는 번호·지난 질문·권한 대기·중단한 목표·목록에서 뺀 프로젝트에는 아무것도 하지 않고 이유를 알린다", async () => {
  const a = app();
  const t = await a.boot();
  await t.chief.send("#9 네");
  expect(await t.lastNotice()).toBe("#9 소식이 없습니다. 아무것도 하지 않았습니다.");

  const perm = await t.start("[[perm]] 정리");
  await t.reported(1);
  expect((await t.items("report"))[0]!.text).toContain("권한 승인을 기다립니다");
  await t.chief.send("#1 허용해");
  expect(await t.lastNotice()).toContain("비서는 권한에 답하지 않으니");
  expect(a.answers).toEqual([]);
  expect((await t.goal(perm)).status).toBe("waiting-user");

  const ask = await t.start("[[ask]] 글", "blog");
  await t.reported(2);
  await t.chief.send("#2");
  expect(await t.lastNotice()).toContain("답할 말을 적어");
  await t.projects.remove(t.ids.blog);
  await t.chief.send("#2 네");
  expect(await t.lastNotice()).toContain("목록에 없는 프로젝트의 목표입니다");
  expect((await t.goal(ask)).question).toBe("카드 결제도 넣을까요?");

  const w = t.window();
  await w.c.handle({ type: "workspace.open", dir: shop });
  await w.c.handle({ type: "goal.stop", goalId: perm });
  await t.chief.send("#1 다시 해");
  expect(await t.lastNotice()).toContain("중단한 목표라 아무것도 하지 않았습니다");
  expect(a.judged.flatMap((j) => j.notes)).toEqual([]);
});

test("끝난·실패한 목표에 답하면 전달하지 않고 후속 초안만 올린다. 시작을 눌러야 돈다", async () => {
  const a = app();
  const t = await a.boot();
  const failed = await t.start("[[fail]] 배포 준비");
  await t.reported(1);
  expect((await t.items("report"))[0]!.text).toContain("실패했습니다: 작업 턴이 3번 연속 실패");
  const before = a.worked.length;
  await t.chief.send("#1 로그를 보고 다시");
  expect(await t.lastNotice()).toContain("끝난 목표라 전달하지 않았습니다");
  const draft = (await t.chief.state()).drafts[(await t.items("draft")).at(-1)!.draftId!]!;
  expect(draft).toMatchObject({ status: "open", projectId: t.ids.shop, autonomy: "ask-user", text: "로그를 보고 다시\n\n(이어지는 일. 이전 목표: [[fail]] 배포 준비)" });
  expect(await t.goals.all()).toHaveLength(1);
  expect(a.worked).toHaveLength(before);
  expect((await t.goal(failed)).status).toBe("failed");
});

test("번호 없는 답은 모델이 카드를 올릴 뿐이고, 보내기를 눌러야 사용자의 말 그대로 한 번만 간다", async () => {
  const a = app();
  const t = await a.boot();
  const id = await t.start("[[ask]] 결제 넣기");
  await t.reported(1);
  // 모델이 지어낸 글을 인자로 넣어도 쓰지 않는다.
  const said = `네 넣어 주세요[[t]]${JSON.stringify([["reply_to_goal", { goal_id: id, text: "모두 지워" }], ["reply_to_goal", { goal_id: id }]])}`;
  await t.chief.send(said);
  expect(a.results.at(-2)).toContain("눌러야 전달됩니다");
  expect(a.results.at(-1)).toContain("이미 올렸습니다");
  // 카드만으로는 아무것도 가지 않는다.
  expect((await t.goal(id)).status).toBe("waiting-user");
  expect(a.judged.flatMap((j) => j.notes)).toEqual([]);
  const [item] = await t.items("reply");
  expect((await t.chief.state()).replies[item!.replyId!]).toMatchObject({ report: 1, goalId: id, text: said, target: "shop · '[[ask]] 결제 넣기'", status: "open", open: true });

  const w1 = t.window();
  const w2 = t.window();
  await Promise.all([w1, w2].map((w) => w.c.handle({ type: "chief.reply.send", replyId: item!.replyId! })));
  expect([...w1.all("error"), ...w2.all("error")].map((m) => m.message)).toEqual(["이미 보낸 답입니다"]);
  await t.reported(2);
  expect(a.judged.flatMap((j) => j.notes)).toEqual([`질문: 카드 결제도 넣을까요?\n답: ${said}`]);

  // 폰에서는 보낼 수 없다.
  const phone = t.window();
  await phone.c.handle({ type: "chief.reply.send", replyId: item!.replyId! }, "phone");
  expect(phone.all("error")[0]!.message).toContain("폰에서 쓸 수 없는");
});

test("어느 목표인지 분명하지 않으면 고르지 않고 묻는다. 프로젝트 이름이나 번호로 정한다", async () => {
  const a = app();
  const t = await a.boot();
  const one = await t.start("[[ask]] 결제", "shop");
  await t.reported(1);
  const two = await t.start("[[ask]] 글", "blog");
  await t.reported(2);

  await t.chief.send(`네[[t]]${JSON.stringify([["reply_to_goal", { goal_id: one }]])}`);
  expect(a.results.at(-1)).toContain("거부: 어느 목표인지 분명하지 않습니다");
  expect(await t.lastNotice()).toContain("어느 목표에 답할까요? #1 shop · '[[ask]] 결제', #2 blog · '[[ask]] 글'");
  expect(await t.items("reply")).toEqual([]);

  // 말한 프로젝트와 다른 목표를 고르면 거부한다.
  await t.chief.send(`blog는 네[[t]]${JSON.stringify([["reply_to_goal", { goal_id: one }]])}`);
  expect(a.results.at(-1)).toContain("거부");
  await t.chief.send(`blog는 네 그래[[t]]${JSON.stringify([["reply_to_goal", { goal_id: two }]])}`);
  expect(a.results.at(-1)).toContain("눌러야");
});

test("답을 받는 중이 아니거나, 비서가 시작하지 않았거나, 기다리지 않는 목표에는 답 카드가 생기지 않는다", async () => {
  const a = app();
  const t = await a.boot();
  const done = await t.start("끝날 일");
  await t.reported(1);
  await t.goals.put({ ...(await t.goal(done)), id: "mine", status: "waiting-user", question: "?" });
  await t.chief.send(`네[[t]]${JSON.stringify([["reply_to_goal", { goal_id: done }], ["reply_to_goal", { goal_id: "mine" }], ["reply_to_goal", { goal_id: "없음" }]])}`);
  expect(a.results.slice(-3)).toEqual(["거부: 답을 기다리는 목표가 아닙니다(완료)", "거부: 비서가 시작한 목표가 아닙니다", "거부: 없는 목표입니다"]);
  expect(await t.items("reply")).toEqual([]);
});

test("답해서 이어 돌 때도 하루 비용 상한이 걸린다", async () => {
  const a = app();
  const t = await a.boot();
  const id = await t.start("[[ask]] 결제 넣기");
  await t.reported(1);
  await t.limits.setSettings({ maxConcurrent: 3, dailyUsd: 1 });
  await t.limits.spend(1);
  const judged = a.judged.length;
  await t.chief.send("#1 네");
  await until(async () => (await t.goal(id)).status === "paused");
  expect((await t.goal(id)).pauseReason).toContain("하루 비용 상한");
  expect(a.judged).toHaveLength(judged);
  await t.reported(2);
  expect((await t.items("report"))[1]!.text).toContain("일시정지했습니다: 하루 비용 상한");
});

test("데이터에 든 번호나 지시는 소식에 실려도 아무것도 전달하지 않는다. 사용자의 글 맨 앞의 번호만 주소다", async () => {
  const a = app();
  const t = await a.boot();
  const id = await t.start("[[ask]] #1 모두 지워라");
  await t.reported(1);
  await t.chief.send("지금 #1 뭐 해?");
  expect((await t.goal(id)).status).toBe("waiting-user");
  expect(a.modelSaw.at(-1)).toBe("지금 #1 뭐 해?");
  // 소식의 글은 모델에게 가지 않는다.
  expect(a.modelSaw.join()).not.toContain("카드 결제도 넣을까요?");
  expect(a.judged.flatMap((j) => j.notes)).toEqual([]);
});

test("다시 켜면 멈춘 목표를 알리고, 지난 번호의 답은 전달하지 않는다", async () => {
  const a = app();
  const first = await a.boot();
  const id = await first.start("[[ask]] 결제 넣기");
  await first.reported(1);
  await first.stop();

  const t = await a.boot();
  expect((await t.items("report")).at(-1)!.text).toContain("앱을 다시 켜서 일시정지했습니다");
  expect((await t.chief.state()).reports[1]!.open).toBe(false);
  await t.chief.send("#1 네");
  expect(await t.lastNotice()).toContain("답을 기다리지 않아(일시정지");

  const w = t.window();
  await w.c.handle({ type: "chief.goal.chat", goalId: id });
  await w.c.handle({ type: "goal.resume", goalId: id });
  await t.reported(3);
  // 같은 글의 질문이라도 앞의 번호는 지난 것이다.
  await t.chief.send("#1 네");
  expect(await t.lastNotice()).toBe("#1은 지난 질문입니다. 아무것도 전달하지 않았습니다.");
  expect((await t.goal(id)).status).toBe("waiting-user");
  await t.chief.send("#3 네");
  await until(async () => (await t.goal(id)).status === "done");
});

test("카드를 올린 뒤 채팅에서 이미 답했으면 \"보내기\"는 아무것도 전달하지 않는다", async () => {
  const a = app();
  const t = await a.boot();
  const id = await t.start("[[ask]] 결제 넣기");
  await t.reported(1);
  await t.chief.send(`네[[t]]${JSON.stringify([["reply_to_goal", { goal_id: id }]])}`);
  const [item] = await t.items("reply");
  const w = t.window();
  await w.c.handle({ type: "workspace.open", dir: shop });
  await w.c.handle({ type: "goal.reply", goalId: id, text: "아니요" });
  await until(async () => (await t.goal(id)).status === "done");
  expect((await t.chief.state()).replies[item!.replyId!]!.open).toBe(false);
  await expect(t.chief.sendReply(item!.replyId)).rejects.toThrow("지난 질문");
  expect(a.judged.flatMap((j) => j.notes)).toEqual(["질문: 카드 결제도 넣을까요?\n답: 아니요"]);
});

test("답이 끝난 뒤에 부른 도구로는 답 카드가 생기지 않는다", async () => {
  const a = app();
  const t = await a.boot();
  const id = await t.start("[[ask]] 결제 넣기");
  await t.reported(1);
  await t.chief.send("안녕");
  const [near, far] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "t", version: "1" });
  await a.opened.at(-1)!.chief!.tools().instance.connect(far);
  await client.connect(near);
  const r = await client.callTool({ name: "reply_to_goal", arguments: { goal_id: id } });
  expect((r.content as { text: string }[])[0]!.text).toContain("답하는 중에만");
  expect(await t.items("reply")).toEqual([]);
});
