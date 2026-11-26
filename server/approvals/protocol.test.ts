import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, mkdir, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { LoadedPack } from "../../shared/pack";
import type { ServerMsg } from "../../shared/protocol";
import { Connection } from "../connection";
import type { CommitRequest } from "../guards";

let tmp: string;
beforeEach(async () => {
  tmp = await mkdtemp(path.join(tmpdir(), "appr-"));
});
afterEach(() => rm(tmp, { recursive: true, force: true }));

const pack: LoadedPack = {
  dir: "",
  manifest: {
    id: "fin", name: "Fin", description: "", onboarding: [], tabs: [], summary: [], guard: "finance",
    mcp: { toss: { command: "npx", args: ["x"], tools: { prepare: "prepare", submit: "commit" } } },
  },
};
const req: CommitRequest = { tool: "toss_prepare_order", args: { symbol: "005930", orderType: "MARKET", orderAmount: 1000 }, symbol: "005930", amountKrw: NaN };

// 재조회(refresh)가 쓰는 read 응답. 금액은 orderAmount(원화)에서 나오므로 환율 외에는 쓰이지 않는다.
const fakeRead = async (tool: string): Promise<unknown> =>
  tool === "toss_get_exchange_rate" ? { rate: 1400 }
  : tool === "toss_get_holdings" ? { totals: { krw: { marketValue: 0 }, usd: { marketValue: 0 } } }
  : [{ currency: "KRW", cashBuyingPower: 0 }, { currency: "USD", cashBuyingPower: 0 }];

async function setup(withRules: boolean) {
  const sent: ServerMsg[] = [];
  let executed = 0;
  const dir = path.join(tmp, "ws");
  await mkdir(path.join(dir, "automation"), { recursive: true });
  if (withRules) {
    await writeFile(path.join(dir, "portfolio.md"), "");
    await writeFile(path.join(dir, "goals.md"), "");
    await writeFile(
      path.join(dir, "automation/rules.json"),
      JSON.stringify({ guardrails: { max_order_krw: 5000, max_week_krw: 10000, never_auto_buy: [], halt_if: [] } }),
    );
    const old = new Date(Date.now() - 60_000);
    await utimes(path.join(dir, "portfolio.md"), old, old);
    await utimes(path.join(dir, "goals.md"), old, old);
  }
  const c = new Connection((m) => sent.push(m), {
    packs: [pack],
    secrets: { get: async () => "v", set: async () => {} },
    harness: {
      list: () => [],
      open: () => ({ async *send() {}, interrupt: async () => {}, close: async () => {} }),
    },
    startGateway: async () => ({
      url: "http://127.0.0.1:1/mcp", headers: {}, allowedTools: [],
      commitExec: async () => void executed++, read: fakeRead, close: async () => {},
    }),
  });
  await c.handle({ type: "workspace.open", dir });
  await c.handle({ type: "pack.attach", workspaceId: dir, packId: "fin" });
  await c.handle({ type: "chat.open", harness: "claude" });
  const approval = c.queue!.add(req, { preview: true });
  const last = (type: string) => sent.filter((m) => m.type === type).at(-1) as never as Record<string, any>;
  return { c, sent, approval, last, executed: () => executed };
}

test("approval.list는 대기 중인 승인을 보낸다", async () => {
  const { c, approval, last } = await setup(true);
  await c.handle({ type: "approval.list" });
  expect(last("approval.list").items.map((a: { id: string }) => a.id)).toEqual([approval.id]);
});

test("nonce 없이(또는 틀린 nonce로) approve하면 에러이고 실행하지 않는다", async () => {
  const { c, approval, last, executed } = await setup(true);
  await c.handle({ type: "approval.approve", id: approval.id, nonce: "forged" });
  expect(last("error").message).toContain("nonce");
  await c.handle({ type: "approval.open", id: approval.id });
  await c.handle({ type: "approval.approve", id: approval.id, nonce: "" });
  expect(executed()).toBe(0);
});

test("open→approve 정상 흐름은 execute를 정확히 1번 부르고 update로 done을 알린다", async () => {
  const { c, approval, last, executed } = await setup(true);
  await c.handle({ type: "approval.open", id: approval.id });
  const { nonce } = last("approval.opened");
  await Promise.all([
    c.handle({ type: "approval.approve", id: approval.id, nonce }),
    c.handle({ type: "approval.approve", id: approval.id, nonce }),
  ]);
  expect(executed()).toBe(1);
  expect(last("approval.update").approval).toMatchObject({ id: approval.id, status: "done" });
});

test("가드가 거부하면 사유가 approval.update로 전달되고 execute는 없다", async () => {
  const { c, approval, last, executed } = await setup(false);
  await c.handle({ type: "approval.open", id: approval.id });
  await c.handle({ type: "approval.approve", id: approval.id, nonce: last("approval.opened").nonce });
  const u = last("approval.update").approval;
  expect(u.status).toBe("failed");
  expect(u.reasons.join()).toContain("rules.json");
  expect(executed()).toBe(0);
});

test("reject는 rejected로 알리고 그 뒤 approve는 실패한다", async () => {
  const { c, approval, last, executed } = await setup(true);
  await c.handle({ type: "approval.open", id: approval.id });
  const { nonce } = last("approval.opened");
  await c.handle({ type: "approval.reject", id: approval.id });
  expect(last("approval.update").approval.status).toBe("rejected");
  await c.handle({ type: "approval.approve", id: approval.id, nonce });
  expect(executed()).toBe(0);
});

test("approval.opened는 이번 주 사용액을 함께 보낸다", async () => {
  const { c, approval, last } = await setup(true);
  await c.handle({ type: "approval.open", id: approval.id });
  expect(last("approval.opened").weekSpentKrw).toBe(0);
});

test("채팅을 열기 전(큐 없음)의 approval 메시지는 에러", async () => {
  const sent: ServerMsg[] = [];
  const c = new Connection((m) => sent.push(m), {
    packs: [pack], secrets: { get: async () => undefined, set: async () => {} },
    harness: { list: () => [], open: () => { throw new Error("x"); } },
    startGateway: async () => { throw new Error("x"); },
  });
  await c.handle({ type: "approval.list" });
  expect(sent.at(-1)).toMatchObject({ type: "error" });
});
