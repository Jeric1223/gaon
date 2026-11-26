import { expect, test } from "bun:test";
import { createBridgeHandler } from "./bridge";

function setup(grants: Parameters<typeof createBridgeHandler>[0], tools: string[] = []) {
  const calls: string[] = [];
  const handle = createBridgeHandler(grants, {
    read: async (p) => (calls.push(`read:${p}`), "data"),
    tool: async (n, a) => (calls.push(`tool:${n}:${JSON.stringify(a)}`), { v: 1 }),
    runSkill: async (n) => void calls.push(`skill:${n}`),
    openChat: () => void calls.push("chat"),
  }, tools);
  return { handle, calls };
}

test("tool.read: 위젯이 선언한 도구만 부른다", async () => {
  const { handle, calls } = setup(["tool.read"], ["get_price"]);
  expect(await handle({ id: "1", method: "tool.read", name: "get_price", args: { s: "A" } })).toEqual({ id: "1", ok: true, result: { v: 1 } });
  expect(await handle({ id: "2", method: "tool.read", name: "get_holdings" })).toEqual({ id: "2", ok: false, error: "permission denied: get_holdings" });
  expect(calls).toEqual([`tool:get_price:{"s":"A"}`]);
});

test("tool.read 권한이 없으면 tools에 있어도 거부한다", async () => {
  const { handle, calls } = setup(["workspace.read"], ["get_price"]);
  expect(await handle({ id: "3", method: "tool.read", name: "get_price" })).toMatchObject({ ok: false, error: "permission denied: tool.read" });
  expect(calls).toEqual([]);
});

test("선언한 권한의 method는 통과한다", async () => {
  const { handle, calls } = setup(["workspace.read"]);
  expect(await handle({ id: "1", method: "workspace.read", path: "a/b.md" })).toEqual({ id: "1", ok: true, result: "data" });
  expect(calls).toEqual(["read:a/b.md"]);
});

test("권한이 workspace.read뿐이면 skill.run은 거부하고 실행하지 않는다", async () => {
  const { handle, calls } = setup(["workspace.read"]);
  const r = await handle({ id: "2", method: "skill.run", name: "x" });
  expect(r).toMatchObject({ id: "2", ok: false });
  expect(calls).toEqual([]);
});

test("workspace.read의 상위 경로·절대 경로는 거부한다", async () => {
  const { handle, calls } = setup(["workspace.read"]);
  for (const path of ["../../x", "a/../../x", "/etc/passwd", "a\\..\\x"]) {
    expect(await handle({ id: "3", method: "workspace.read", path })).toMatchObject({ ok: false });
  }
  expect(calls).toEqual([]);
});

test("알 수 없는 method(approve 포함)는 unknown method", async () => {
  const { handle, calls } = setup(["workspace.read", "skill.run", "chat.open"]);
  for (const method of ["approval.approve", "approve", "commit", "nope"]) {
    expect(await handle({ id: "4", method })).toEqual({ id: "4", ok: false, error: "unknown method" });
  }
  expect(calls).toEqual([]);
});

test("형식이 틀린 메시지는 예외 없이 에러 응답", async () => {
  const { handle } = setup(["workspace.read"]);
  for (const bad of [null, undefined, 1, "x", [], {}, { id: 1, method: "chat.open" }, { id: "5", method: "workspace.read" }, { id: "5", method: "workspace.read", path: 3 }]) {
    const r = await handle(bad);
    expect(r.ok).toBe(false);
  }
});

test("ws 쪽 예외는 error 응답으로 바뀐다", async () => {
  const handle = createBridgeHandler(["workspace.read"], {
    read: async () => { throw new Error("boom"); },
    tool: async () => ({}),
    runSkill: async () => {},
    openChat: () => {},
  });
  expect(await handle({ id: "6", method: "workspace.read", path: "a" })).toEqual({ id: "6", ok: false, error: "boom" });
});
