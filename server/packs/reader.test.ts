import { expect, test } from "bun:test";
import type { PackManifest } from "../../shared/pack";
import type { Upstream } from "../gateway/upstream";
import { createPackReader } from "./reader";

const mcp: NonNullable<PackManifest["mcp"]> = {
  toss: { command: "x", args: [], tools: { get_price: "read", prepare_order: "prepare", submit: "commit" } },
};
const secrets = { get: async () => undefined, set: async () => {} };

function fake() {
  const calls: string[] = [];
  let connects = 0;
  let closed = 0;
  const upstream: Upstream = {
    tools: [],
    callTool: async (name, args) => {
      calls.push(`${name} ${JSON.stringify(args)}`);
      return { content: [{ type: "text", text: JSON.stringify({ price: 100 }) }] };
    },
    close: async () => void closed++,
  };
  return { calls, connect: async () => (connects++, upstream), counts: () => ({ connects, closed }) };
}

test("read 등급 도구를 호출하고 JSON 결과를 돌려준다", async () => {
  const f = fake();
  const r = createPackReader(mcp, secrets, { connect: f.connect });
  expect(await r.read("w.html", "get_price", { symbol: "A" })).toEqual({ price: 100 });
  expect(f.calls).toEqual([`get_price {"symbol":"A"}`]);
});

test("prepare·commit·미선언 도구는 업스트림을 띄우지도 않고 거부한다", async () => {
  const f = fake();
  const r = createPackReader(mcp, secrets, { connect: f.connect });
  for (const name of ["prepare_order", "submit", "nope"]) {
    await expect(r.read("w.html", name, {})).rejects.toThrow("read 등급 도구가 아닙니다");
  }
  expect(f.counts().connects).toBe(0);
});

test("같은 위젯이 같은 도구를 10초 안에 다시 부르면 거부하고, 10초 뒤엔 허용한다", async () => {
  const f = fake();
  let now = 1_000;
  const r = createPackReader(mcp, secrets, { connect: f.connect, now: () => now });
  await r.read("w.html", "get_price", {});
  now += 9_999;
  await expect(r.read("w.html", "get_price", {})).rejects.toThrow("10초");
  await r.read("other.html", "get_price", {});
  now += 1;
  await r.read("w.html", "get_price", {});
  expect(f.calls.length).toBe(3);
});

test("업스트림은 한 번만 띄우고 close에 닫는다", async () => {
  const f = fake();
  const r = createPackReader(mcp, secrets, { connect: f.connect });
  await Promise.all([r.read("a", "get_price", {}), r.read("b", "get_price", {})]);
  await r.close();
  expect(f.counts()).toEqual({ connects: 1, closed: 1 });
});

test("같은 도구라도 인자가 다르면 10초 안에 함께 부를 수 있다", async () => {
  const f = fake();
  const r = createPackReader(mcp, secrets, { connect: f.connect, now: () => 1_000 });
  await Promise.all([r.read("w.html", "get_price", { status: "OPEN" }), r.read("w.html", "get_price", { status: "CLOSED" })]);
  await expect(r.read("w.html", "get_price", { status: "OPEN" })).rejects.toThrow("10초");
  expect(f.calls.length).toBe(2);
});
