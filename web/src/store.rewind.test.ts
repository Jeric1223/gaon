// 되돌리기 뒤의 새로 읽기: 무엇을 다시 읽는지와, 답을 받은 뒤 탭·초안·git 상태.
import { expect, test } from "bun:test";
import type { FileView, GitStatus, ServerMsg } from "../../shared/protocol";
import type { PaneLayout } from "./panes/model";
import { initialState, reduce, rewindRefreshMsgs, type LocalMsg } from "./store";

const run = (msgs: (ServerMsg | LocalMsg)[], from = initialState()) => msgs.reduce(reduce, from);
const ready: ServerMsg = { type: "workspace.ready", dir: "/w", workspaceId: "/w" };
const text = (t: string): FileView => ({ kind: "text", text: t, size: t.length });
const view = (path: string, v: FileView): ServerMsg => ({ type: "file.view", workspaceId: "/w", path, view: v });
const layout = (...paths: string[]) => ({ panes: { p: { tabs: paths.map((path) => ({ kind: "file", path })) } } }) as unknown as PaneLayout;

const before = run([
  ready,
  view("clean.txt", text("턴")),
  view("dirty.txt", text("턴")),
  view("gone.txt", text("턴")),
  { type: "local.file.draft", workspaceId: "/w", path: "dirty.txt", draft: { base: "턴", text: "내 편집" } },
  { type: "local.file.draft", workspaceId: "/w", path: "gone.txt", draft: { base: "턴", text: "지워질 파일의 편집" } },
]);

test("되돌린 뒤에는 열린 워크스페이스의 git 상태와 열린 파일 탭을 모두 다시 읽는다", () => {
  expect(rewindRefreshMsgs(before, { "/w": layout("clean.txt", "dirty.txt", "gone.txt") })).toEqual([
    { type: "git.status", workspaceId: "/w" },
    { type: "file.view", workspaceId: "/w", path: "clean.txt" },
    { type: "file.view", workspaceId: "/w", path: "dirty.txt" },
    { type: "file.view", workspaceId: "/w", path: "gone.txt" },
  ]);
});

test("다시 읽은 답: 깨끗한 탭은 새 내용, 초안은 그대로, 지워진 파일은 오류와 초안, git 상태는 새 것", () => {
  const status = { branch: "main", prefix: "", files: [] } as unknown as GitStatus;
  const after = run(
    [view("clean.txt", text("원래")), view("dirty.txt", text("원래")), { type: "file.view", workspaceId: "/w", path: "gone.txt", error: "파일이 없습니다" }, { type: "git", workspaceId: "/w", status }],
    before,
  );
  const files = Object.values(after.openFiles)[0]!;
  expect(files["clean.txt"]!.view).toEqual(text("원래"));
  expect(files["gone.txt"]).toEqual({ error: "파일이 없습니다" });
  expect(Object.values(after.drafts)[0]).toEqual({ "dirty.txt": { base: "턴", text: "내 편집" }, "gone.txt": { base: "턴", text: "지워질 파일의 편집" } });
  expect(after.git["/w"]).toEqual(status);
});
