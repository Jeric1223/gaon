import { expect, test } from "bun:test";
import { applyMode, currentMode, modeBlock, modeError, modesOf, useWorkModes, type WorkMode } from "./workModes";

const models = [
  { id: "opus", label: "Opus", efforts: ["low", "high"] },
  { id: "haiku", label: "Haiku", efforts: [] },
];
const mode = (name: string, extra: Partial<WorkMode> = {}): WorkMode => ({ name, model: "opus", effort: "high", ...extra });

test("Claude의 처음 값은 네 가지이고 Codex는 비어 있다", () => {
  expect(modesOf({}, "claude").map((m) => `${m.name} ${m.model} ${m.effort}`)).toEqual(["설계 opus high", "구현 sonnet medium", "빠른 수정 sonnet low", "검증 sonnet high"]);
  expect(modesOf({}, "codex")).toEqual([]);
});

test("모두 지운 에이전트에는 처음 값을 되살리지 않는다", () => {
  useWorkModes.getState().setModes("claude", []);
  expect(modesOf(useWorkModes.getState().byHarness, "claude")).toEqual([]);
  useWorkModes.setState({ byHarness: {} });
});

test("이름은 1~40자이고 같은 에이전트 안에서 겹치지 않는다", () => {
  expect(modeError([], mode("가".repeat(40)))).toBeNull();
  for (const name of ["", "   ", "가".repeat(41)]) expect(modeError([], mode(name))).toContain("1~40자");
  expect(modeError([mode("설계")], mode(" 설계 "))).toContain("같은 이름");
  expect(modeError([], mode("x", { model: "" }))).toContain("모델");
});

test("10개까지만 만든다. 10개일 때 하나를 고치는 것은 된다", () => {
  const ten = Array.from({ length: 10 }, (_, i) => mode(`m${i}`));
  expect(modeError(ten, mode("열한째"))).toContain("10개");
  expect(modeError(ten.slice(1), mode("새 이름"))).toBeNull();
});

test("목록에 없는 모델이나 지원하지 않는 강도는 이유가 있다", () => {
  expect(modeBlock(mode("a"), models)).toBeNull();
  expect(modeBlock(mode("a", { model: "haiku", effort: undefined }), models)).toBeNull();
  expect(modeBlock(mode("a", { model: "sonnet" }), models)).toContain("sonnet 없음");
  expect(modeBlock(mode("a", { effort: "medium" }), models)).toContain("medium");
  expect(modeBlock(mode("a", { model: "haiku" }), models)).toContain("지원하지 않음");
});

test("지금 모드는 모델과 강도가 모두 같은 것이다", () => {
  const modes = [mode("설계"), mode("기본 강도", { effort: undefined })];
  expect(currentMode(modes, "opus", "high")?.name).toBe("설계");
  expect(currentMode(modes, "opus", undefined)?.name).toBe("기본 강도");
  expect(currentMode(modes, "opus", "low")).toBeUndefined();
  expect(currentMode(modes, "haiku", "high")).toBeUndefined();
});

test("모드를 골라도 권한 모드는 그대로다", () => {
  for (const permissionMode of ["default", "acceptEdits", "plan", "bypassPermissions"] as const)
    expect(applyMode({ model: "haiku", permissionMode }, mode("설계"))).toEqual({ model: "opus", effort: "high", permissionMode });
  expect(applyMode({}, mode("설계"))).not.toHaveProperty("permissionMode");
});
