// PR 창의 상태.
import { expect, test } from "bun:test";
import type { ServerMsg } from "../../shared/protocol";
import { initialState, reduce, type LocalMsg } from "./store";

const run = (msgs: (ServerMsg | LocalMsg)[], from = initialState()) => msgs.reduce(reduce, from);
const draft: ServerMsg = { type: "git.prDraft", workspaceId: "/w", draft: { branch: "feat", base: "main", title: "t", body: "b", ai: false } };
const open: LocalMsg = { type: "local.pr.open", workspaceId: "/w" };
const creating: LocalMsg = { type: "local.pr.creating", workspaceId: "/w" };

test("PR 창: 고친 값을 두고, 실패하면 값이 남고, 만들면 주소만 남는다", () => {
  const edited = run([open, draft, { type: "local.pr.edit", workspaceId: "/w", title: "고친 제목" }, { type: "local.pr.edit", workspaceId: "/w", draft: true }]);
  expect(edited.prBox["/w"]).toEqual({ form: { branch: "feat", base: "main", title: "고친 제목", body: "b", ai: false }, draft: true });
  expect(run([creating, { type: "git.prCreate", workspaceId: "/w", error: "이미 있음" }], edited).prBox["/w"]).toMatchObject({ error: "이미 있음", form: { title: "고친 제목" }, draft: true });
  expect(run([creating, { type: "git.prCreate", workspaceId: "/w", url: "https://u" }], edited).prBox["/w"]).toEqual({ url: "https://u" });
});

test("닫은 창에 늦게 온 초안은 버린다", () => {
  expect(run([open, { type: "local.pr.close", workspaceId: "/w" }, draft]).prBox).toEqual({});
});
