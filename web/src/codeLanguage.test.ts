import { expect, test } from "bun:test";
import { languageFor } from "./codeLanguage";

test("파일 이름으로 구문 강조 언어를 고른다. 모르는 확장자는 없음", () => {
  expect(languageFor("src/a.ts")?.name).toBe("TypeScript");
  expect(languageFor("web/App.tsx")?.name).toBe("TSX");
  expect(languageFor("a.py")?.name).toBe("Python");
  expect(languageFor("README.md")?.name).toBe("Markdown");
  expect(languageFor("Dockerfile")?.name).toBe("Dockerfile");
  expect(languageFor("notes.zzz")).toBeNull();
});
