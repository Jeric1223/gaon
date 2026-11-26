import { expect, test } from "bun:test";
import type { CommitGuard, CommitRequest, GuardResult } from "../guards";
import type { Workspace } from "../workspace/workspace";
import { ApprovalQueue } from "./queue";

const ws = {} as Workspace;
const req: CommitRequest = { tool: "toss_prepare_order", args: { a: 1 }, symbol: "VOO", amountKrw: 100000 };

function make(opts: { guard?: GuardResult; execute?: (r: CommitRequest) => Promise<unknown> } = {}) {
  const calls: CommitRequest[] = [];
  const guard: CommitGuard = { check: async () => opts.guard ?? { ok: true } };
  const q = new ApprovalQueue({
    guard,
    ws,
    execute: async (r) => {
      calls.push(r);
      return opts.execute ? opts.execute(r) : { orderId: "x" };
    },
    weekSpentKrw: async () => 0,
  });
  return { q, calls };
}

test("add는 pending 승인을 만들고 list에 보인다", () => {
  const { q } = make();
  const a = q.add(req, { p: 1 });
  expect(a.status).toBe("pending");
  expect(q.list().map((x) => x.id)).toEqual([a.id]);
});

test("틀린 nonce로 approve하면 거부되고 실행 없음", async () => {
  const { q, calls } = make();
  const a = q.add(req, {});
  q.openDialog(a.id);
  await expect(q.approve(a.id, "wrong")).rejects.toThrow();
  expect(calls.length).toBe(0);
  expect(q.list()[0].status).toBe("pending");
});

test("dialog를 열지 않고 approve해도 거부", async () => {
  const { q, calls } = make();
  const a = q.add(req, {});
  await expect(q.approve(a.id, "")).rejects.toThrow();
  expect(calls.length).toBe(0);
});

test("가드 거부 시 execute 0회, failed + 사유", async () => {
  const { q, calls } = make({ guard: { ok: false, reasons: ["한도 초과"] } });
  const a = q.add(req, {});
  const { nonce } = q.openDialog(a.id);
  const r = await q.approve(a.id, nonce);
  expect(r.status).toBe("failed");
  expect(r.reasons).toEqual(["한도 초과"]);
  expect(calls.length).toBe(0);
});

test("정상 승인은 execute 1회, done", async () => {
  const { q, calls } = make();
  const a = q.add(req, {});
  const { nonce } = q.openDialog(a.id);
  const r = await q.approve(a.id, nonce);
  expect(r.status).toBe("done");
  expect(calls).toEqual([req]);
});

test("같은 승인을 동시에 두 번 approve해도 execute는 정확히 1회", async () => {
  let release!: () => void;
  const gate = new Promise<void>((res) => (release = res));
  const { q, calls } = make({ execute: () => gate });
  const a = q.add(req, {});
  const { nonce } = q.openDialog(a.id);
  const results = Promise.allSettled([q.approve(a.id, nonce), q.approve(a.id, nonce)]);
  release();
  const settled = await results;
  expect(calls.length).toBe(1);
  expect(settled.filter((s) => s.status === "fulfilled").length).toBe(1);
  expect(settled.filter((s) => s.status === "rejected").length).toBe(1);
});

test("done 이후 approve는 에러", async () => {
  const { q } = make();
  const a = q.add(req, {});
  const { nonce } = q.openDialog(a.id);
  await q.approve(a.id, nonce);
  await expect(q.approve(a.id, nonce)).rejects.toThrow();
});

test("reject 후 approve 불가", async () => {
  const { q, calls } = make();
  const a = q.add(req, {});
  const { nonce } = q.openDialog(a.id);
  expect(q.reject(a.id).status).toBe("rejected");
  await expect(q.approve(a.id, nonce)).rejects.toThrow();
  expect(calls.length).toBe(0);
});

test("openDialog는 호출마다 새 nonce, 이전 nonce는 무효", async () => {
  const { q, calls } = make();
  const a = q.add(req, {});
  const first = q.openDialog(a.id).nonce;
  const second = q.openDialog(a.id).nonce;
  expect(second).not.toBe(first);
  await expect(q.approve(a.id, first)).rejects.toThrow();
  expect(calls.length).toBe(0);
  expect((await q.approve(a.id, second)).status).toBe("done");
});

test("execute가 던지면 failed, 사유 기록", async () => {
  const { q } = make({ execute: async () => { throw new Error("토스 오류"); } });
  const a = q.add(req, {});
  const { nonce } = q.openDialog(a.id);
  const r = await q.approve(a.id, nonce);
  expect(r.status).toBe("failed");
  expect(r.reasons?.join(" ")).toContain("토스 오류");
});

test("refresh가 있으면 guard.check·execute는 갱신된 요청을 쓴다", async () => {
  const seen: CommitRequest[] = [];
  const executed: CommitRequest[] = [];
  const guard: CommitGuard = { check: async (r) => (seen.push(r), { ok: true }) };
  const q = new ApprovalQueue({
    guard,
    ws,
    execute: async (r) => void executed.push(r),
    weekSpentKrw: async () => 0,
    refresh: async (r) => ({ ...r, amountKrw: 777, toss: { ok: true, netWorthKrw: 1 } }),
  });
  const a = q.add({ ...req, amountKrw: NaN }, {});
  const { nonce } = q.openDialog(a.id);
  const done = await q.approve(a.id, nonce);
  expect(done.status).toBe("done");
  expect(seen[0]).toMatchObject({ amountKrw: 777, toss: { ok: true } });
  expect(executed[0]?.amountKrw).toBe(777);
});

test("refresh가 throw하면 failed이고 guard·execute는 호출되지 않는다", async () => {
  let checked = 0;
  const calls: CommitRequest[] = [];
  const q = new ApprovalQueue({
    guard: { check: async () => (checked++, { ok: true }) },
    ws,
    execute: async (r) => void calls.push(r),
    weekSpentKrw: async () => 0,
    refresh: async () => {
      throw new Error("조회 실패");
    },
  });
  const a = q.add(req, {});
  const { nonce } = q.openDialog(a.id);
  const done = await q.approve(a.id, nonce);
  expect(done.status).toBe("failed");
  expect(done.reasons).toEqual(["조회 실패"]);
  expect(checked + calls.length).toBe(0);
});

// I4: 지출은 제출 전에 예약하고, 승인은 한 건씩 처리해야 주간 한도가 지켜진다.
test("예약(reserve)에 실패하면 제출하지 않고 failed", async () => {
  const calls: CommitRequest[] = [];
  const q = new ApprovalQueue({
    guard: { check: async () => ({ ok: true }) },
    ws,
    weekSpentKrw: async () => 0,
    reserve: async () => { throw new Error("디스크 오류"); },
    execute: async (r) => { calls.push(r); return {}; },
  });
  const a = q.add(req, {});
  const { nonce } = q.openDialog(a.id);
  const done = await q.approve(a.id, nonce);
  expect(done.status).toBe("failed");
  expect(done.reasons?.join(" ")).toContain("디스크 오류");
  expect(calls).toEqual([]);
});

test("동시에 승인해도 주간 한도를 합산해 두 번째는 막는다", async () => {
  let spent = 0;
  const tick = () => new Promise((r) => setTimeout(r, 5));
  const executed: number[] = [];
  const q = new ApprovalQueue({
    guard: { check: async (r, _ws, week) => (week + r.amountKrw <= 150_000 ? { ok: true } : { ok: false, reasons: ["주간 한도"] }) },
    ws,
    weekSpentKrw: async () => { await tick(); return spent; },
    reserve: async (r) => { await tick(); spent += r.amountKrw; },
    execute: async (r) => { executed.push(r.amountKrw); return {}; },
  });
  const a = q.add(req, {});
  const b = q.add(req, {});
  const na = q.openDialog(a.id).nonce;
  const nb = q.openDialog(b.id).nonce;
  const [ra, rb] = await Promise.all([q.approve(a.id, na), q.approve(b.id, nb)]);
  expect([ra.status, rb.status].sort()).toEqual(["done", "failed"]);
  expect(executed).toEqual([100_000]);
});
