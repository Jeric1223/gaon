import { expect, test } from "bun:test";
import { chatHarnesses, harnessBadge } from "./harness";

const h = (id: string, installed = true) => ({ id, label: id.toUpperCase(), installed, loginCommand: "", installHint: `install ${id}` });

test("가온이 채팅으로 여는 하네스만 정해진 순서로, 설치 여부와 설치 안내를 붙여 준다", () => {
  expect(chatHarnesses([h("goose"), h("gemini", false), h("codex"), h("claude")])).toEqual([
    { id: "claude", label: "CLAUDE", installed: true, hint: "install claude" },
    { id: "codex", label: "CODEX", installed: true, hint: "install codex" },
    { id: "gemini", label: "GEMINI", installed: false, hint: "install gemini" },
  ]);
});

test("탭 표시: Claude(또는 모름)면 없고, 나머지는 짧은 이름", () => {
  expect(harnessBadge(undefined)).toBeNull();
  expect(harnessBadge("claude")).toBeNull();
  expect(harnessBadge("codex")).toBe("Codex");
  expect(harnessBadge("gemini")).toBe("Gemini");
});
