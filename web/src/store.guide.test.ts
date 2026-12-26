// Git 패널의 gh·원격 안내 상태.
import { expect, test } from "bun:test";
import { initialState, pushBehind, reduce } from "./store";

test("git.pr의 안내를 두고, 안내 없이 다시 오면 지운다", () => {
  const helped = reduce(initialState(), { type: "git.pr", workspaceId: "/w", pr: null, help: "gh auth login" });
  expect(helped.gitPrHelp["/w"]).toBe("gh auth login");
  expect(reduce(helped, { type: "git.pr", workspaceId: "/w", pr: null }).gitPrHelp).toEqual({});
});

test("뒤처짐 안내는 upstream이 같은 이름일 때만", () => {
  expect(pushBehind({ branch: "feat/x", upstream: "origin/feat/x", behind: 2 })).toBe(2);
  expect(pushBehind({ branch: "work", upstream: "origin/main", behind: 2 })).toBe(0);
  expect(pushBehind({ branch: "feat", behind: 2 })).toBe(0);
});
