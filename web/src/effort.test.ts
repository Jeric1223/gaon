import { expect, test } from "bun:test";
import { currentModel, effortKey, stepEffort } from "./effort";

const model = { id: "opus", label: "Opus", efforts: ["low", "medium", "high"] };
const key = (k: string, extra = {}) => ({ key: k, shiftKey: true, altKey: false, metaKey: false, ctrlKey: false, isComposing: false, ...extra });

test("빈 입력창의 ⇧↑/⇧↓만 강도 키다", () => {
  expect(effortKey(key("ArrowUp"), "")).toBe(1);
  expect(effortKey(key("ArrowDown"), "")).toBe(-1);
  expect(effortKey(key("ArrowLeft"), "")).toBeNull();
  expect(effortKey(key("ArrowUp", { shiftKey: false }), "")).toBeNull();
  for (const mod of ["altKey", "metaKey", "ctrlKey"]) expect(effortKey(key("ArrowUp", { [mod]: true }), "")).toBeNull();
});

test("글이 있거나(/ · @ 메뉴 포함) 한글 조합 중이면 동작하지 않는다", () => {
  for (const text of ["글", " ", "\n", "/", "@src"]) expect(effortKey(key("ArrowUp"), text)).toBeNull();
  expect(effortKey(key("ArrowUp", { isComposing: true }), "")).toBeNull();
});

test("한 단계씩 옮기고 양 끝에서 멈춘다", () => {
  expect(stepEffort(model, "low", 1)).toBe("medium");
  expect(stepEffort(model, "high", -1)).toBe("medium");
  expect(stepEffort(model, "high", 1)).toBeNull();
  expect(stepEffort(model, "low", -1)).toBeNull();
});

test("고른 강도가 없으면 기본 강도에서, 그것도 없으면 올리기가 첫 단계를 고른다", () => {
  const codex = { ...model, defaultEffort: "medium" };
  expect(stepEffort(codex, undefined, 1)).toBe("high");
  expect(stepEffort(codex, undefined, -1)).toBe("low");
  expect(stepEffort(model, undefined, 1)).toBe("low");
  expect(stepEffort(model, undefined, -1)).toBeNull();
});

test("강도 없는 모델이나 모델을 모르면 바꾸지 않는다", () => {
  expect(stepEffort({ id: "haiku", label: "Haiku", efforts: [] }, undefined, 1)).toBeNull();
  expect(stepEffort(undefined, "low", 1)).toBeNull();
});

test("currentModel: 고른 모델이 없으면 목록의 default, 그것도 없으면 빈 값", () => {
  const models = [{ id: "default", label: "기본", efforts: [] }, model];
  expect(currentModel(models, {}).id).toBe("default");
  expect(currentModel(models, { model: "opus" }).model).toBe(model);
  expect(currentModel([model], {})).toEqual({ id: "", model: undefined });
});
