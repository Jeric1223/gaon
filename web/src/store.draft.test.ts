import { expect, test } from "bun:test";
import type { FileView } from "../../shared/protocol";
import { initialState, reduce, type State } from "./store";

const view = (text: string): FileView => ({ kind: "text", text, size: text.length });
const open = (s: State, path: string, workspaceId = "/w") => reduce(s, { type: "file.view", workspaceId, path, view: view("") });
const edit = (s: State, path: string, base: string, text: string, workspaceId = "/w") =>
  reduce(s, { type: "local.file.draft", workspaceId, path, draft: { base, text } });
const saved = (s: State, text: string, error?: string) =>
  reduce(s, { type: "file.save", workspaceId: "/w", path: "a.md", ...(error ? { error } : { view: view(text) }) });

test("초안은 다른 파일을 열거나 파일 탭을 닫거나 워크스페이스를 닫아도 남는다", () => {
  let s = edit(open(initialState(), "a.md"), "a.md", "원래", "초안");
  s = open(s, "b.md");
  s = reduce(s, { type: "local.file.close", workspaceId: "/w", path: "a.md" });
  s = reduce(s, { type: "workspace.closed", workspaceId: "/w" });
  expect(s.drafts["/w"]).toEqual({ "a.md": { base: "원래", text: "초안" } });
});

test("초안은 워크스페이스·파일마다 따로 둔다", () => {
  let s = edit(initialState(), "a.md", "1", "가");
  s = edit(s, "b.md", "2", "나");
  s = edit(s, "a.md", "3", "다", "/x");
  expect(s.drafts).toEqual({ "/w": { "a.md": { base: "1", text: "가" }, "b.md": { base: "2", text: "나" } }, "/x": { "a.md": { base: "3", text: "다" } } });
});

test("취소하거나 원래 내용으로 되돌리면 초안을 지운다(CRLF 파일 포함)", () => {
  let s = edit(initialState(), "a.md", "a\r\nb\r\n", "고침\n");
  s = edit(s, "a.md", "a\r\nb\r\n", "a\nb\n");
  expect(s.drafts["/w"]?.["a.md"]).toBeUndefined();
  s = edit(s, "a.md", "원래", "초안");
  s = reduce(s, { type: "local.file.draft", workspaceId: "/w", path: "a.md", draft: null });
  expect(s.drafts["/w"]?.["a.md"]).toBeUndefined();
});

test("저장에 성공하면, 그 파일을 보고 있지 않아도 초안을 지운다", () => {
  let s = edit(open(initialState(), "a.md"), "a.md", "원래\r\n", "초안\n");
  s = open(s, "b.md");
  s = saved(s, "초안\r\n");
  expect(s.drafts["/w"]?.["a.md"]).toBeUndefined();
});

test("저장에 실패하면 초안이 남는다", () => {
  let s = edit(open(initialState(), "a.md"), "a.md", "원래", "초안");
  s = saved(s, "", "바뀜");
  expect(s.drafts["/w"]?.["a.md"]).toEqual({ base: "원래", text: "초안" });
});

test("저장 응답을 기다리며 더 쓴 내용은, 저장된 내용을 base로 남긴다", () => {
  let s = edit(open(initialState(), "a.md"), "a.md", "원래", "초안 더 씀");
  s = saved(s, "초안");
  expect(s.drafts["/w"]?.["a.md"]).toEqual({ base: "초안", text: "초안 더 씀" });
});
