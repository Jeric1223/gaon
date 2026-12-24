import { beforeEach, expect, test } from "bun:test";
import type { ClientMsg } from "../../../shared/protocol";
import { leaves } from "./layout";
import { bindTerminalSocket, routeTerminal, useTerminals } from "./store";

let sent: ClientMsg[];
beforeEach(() => {
  sent = [];
  bindTerminalSocket((m) => sent.push(m));
  useTerminals.setState({ open: false, layouts: {}, generation: {}, exited: {}, restarts: {} });
});

const layout = (ws: string) => useTerminals.getState().layouts[ws]!;

test("처음 열면 칸 하나, 다시 토글하면 숨기기만 하고 셸은 그대로", () => {
  const t = useTerminals.getState();
  t.toggle("w1");
  expect(useTerminals.getState().open).toBe(true);
  expect(leaves(layout("w1").root)).toHaveLength(1);
  t.toggle("w1");
  expect(useTerminals.getState().open).toBe(false);
  expect(layout("w1")).toBeDefined();
  expect(sent).toEqual([]);
});

test("다른 워크스페이스에서 열린 상태로 토글하면 이 워크스페이스의 칸을 연다", () => {
  const t = useTerminals.getState();
  t.toggle("w1");
  t.toggle("w2");
  expect(useTerminals.getState().open).toBe(true);
  expect(layout("w2")).toBeDefined();
});

test("나누면 새 칸이 활성이 된다", () => {
  const t = useTerminals.getState();
  t.toggle("w1");
  const first = layout("w1").active;
  t.splitPane("w1", "vertical");
  const ids = leaves(layout("w1").root);
  expect(ids[0]).toBe(first);
  expect(ids).toHaveLength(2);
  expect(layout("w1").active).toBe(ids[1]!);
});

test("칸을 닫으면 셸을 끄고 남은 칸이 활성, 마지막 칸이면 패널이 닫힌다", () => {
  const t = useTerminals.getState();
  t.toggle("w1");
  const first = layout("w1").active;
  t.splitPane("w1", "horizontal");
  const second = layout("w1").active;
  t.closePane("w1", second);
  expect(sent).toEqual([{ type: "term.close", termId: second }]);
  expect(leaves(layout("w1").root)).toEqual([first]);
  expect(layout("w1").active).toBe(first);
  t.closePane("w1", first);
  expect(useTerminals.getState().layouts["w1"]).toBeUndefined();
  expect(useTerminals.getState().open).toBe(false);
});

test("셸이 스스로 끝나면(term.exit) 칸은 남기고 끝난 표시(종료 코드)를 단다. term.close는 보내지 않는다", () => {
  const t = useTerminals.getState();
  t.toggle("w1");
  t.splitPane("w1", "vertical");
  const second = layout("w1").active;
  routeTerminal({ type: "term.exit", termId: second, code: 2 });
  expect(leaves(layout("w1").root)).toContain(second);
  expect(useTerminals.getState().exited[second]).toEqual({ code: 2 });
  expect(sent).toEqual([]);
});

test("다시 시작하면 끝난 표시를 지우고 그 칸의 재시작 횟수를 올린다(칸이 term.open을 다시 보낸다)", () => {
  routeTerminal({ type: "term.exit", termId: "tr" });
  expect(useTerminals.getState().exited.tr).toEqual({});
  useTerminals.getState().restart("tr");
  expect(useTerminals.getState().exited.tr).toBeUndefined();
  expect(useTerminals.getState().restarts.tr).toBe(1);
});

test("워크스페이스가 닫히면 그 배치를 버린다", () => {
  useTerminals.getState().toggle("w1");
  useTerminals.getState().forgetWorkspace("w1");
  expect(useTerminals.getState().layouts["w1"]).toBeUndefined();
});

test("출력은 그 칸을 구독한 쪽에만 간다", () => {
  const got: string[] = [];
  const off = useTerminals.getState().listen("t1", (data, replay) => got.push(`${replay ? "R:" : ""}${data}`));
  routeTerminal({ type: "term.data", termId: "t1", data: "a" });
  routeTerminal({ type: "term.data", termId: "t2", data: "b" });
  routeTerminal({ type: "term.data", termId: "t1", data: "c", replay: true });
  off();
  routeTerminal({ type: "term.data", termId: "t1", data: "d" });
  expect(got).toEqual(["a", "R:c"]);
});

test("워크스페이스가 다시 열릴 때마다 그 워크스페이스의 셸 세대가 올라간다", () => {
  const t = useTerminals.getState();
  t.workspaceReady("w1");
  t.workspaceReady("w1");
  t.workspaceReady("w2");
  expect(useTerminals.getState().generation).toEqual({ w1: 2, w2: 1 });
});

test("출력이 들어오면 그 터미널은 응답 중, 닫히면 상태도 지운다", () => {
  routeTerminal({ type: "term.data", termId: "tx", data: "working…" });
  expect(useTerminals.getState().activity.tx).toBe("working");
  routeTerminal({ type: "term.exit", termId: "tx" });
  expect(useTerminals.getState().activity.tx).toBeUndefined();
});

test("빠른 명령: 패널이 닫혀 있으면 열고, 새 칸이 셸을 열면(term.open) 그 뒤에 명령을 친다", () => {
  useTerminals.getState().runCommand("w1", "bun test");
  expect(useTerminals.getState().open).toBe(true);
  const id = layout("w1").active;
  expect(sent).toEqual([]);
  useTerminals.getState().send({ type: "term.open", termId: id, workspaceId: "w1", cols: 80, rows: 24 });
  expect(sent.at(-1)).toEqual({ type: "term.input", termId: id, data: "bun test\r" });
});

test("빠른 명령: 활성 칸이 이미 열려 있으면 바로 치고, 응답 중이거나 끝난 칸이면 새 칸을 나눠 거기서 돌린다", () => {
  const t = useTerminals.getState();
  t.toggle("w1");
  const first = layout("w1").active;
  t.send({ type: "term.open", termId: first, workspaceId: "w1", cols: 80, rows: 24 });
  t.runCommand("w1", "ls");
  expect(sent.at(-1)).toEqual({ type: "term.input", termId: first, data: "ls\r" });
  routeTerminal({ type: "term.data", termId: first, data: "busy…" });
  t.runCommand("w1", "pwd");
  const second = layout("w1").active;
  expect(second).not.toBe(first);
  expect(sent.at(-1)?.type).toBe("term.input");
  t.send({ type: "term.open", termId: second, workspaceId: "w1", cols: 80, rows: 24 });
  expect(sent.at(-1)).toEqual({ type: "term.input", termId: second, data: "pwd\r" });
});
