// git.push의 서버 조건: 임시 폴더의 bare 원격으로 확인한다.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { ClientMsg, ServerMsg } from "../shared/protocol";
import { Connection } from "./connection";
import { Hub } from "./phone/hub";

let tmp: string;
let work: string;
let bare: string;
let c: Connection;
let sent: ServerMsg[];
const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "core.hooksPath=/dev/null", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
const remoteMain = () => git(bare, "rev-parse", "refs/heads/main");

beforeEach(async () => {
  tmp = await realpath(await mkdtemp(path.join(tmpdir(), "shipc-")));
  work = path.join(tmp, "work");
  bare = path.join(tmp, "origin.git");
  git(tmp, "init", "--bare", "-b", "main", bare);
  git(tmp, "init", "-b", "main", work);
  git(work, "config", "core.hooksPath", "/dev/null");
  await writeFile(path.join(work, "a"), "a\n");
  git(work, "add", "-A");
  git(work, "commit", "-m", "a");
  git(work, "remote", "add", "origin", bare);
  git(work, "push", "-q", "-u", "origin", "main");
  git(work, "commit", "-q", "--allow-empty", "-m", "b");
  sent = [];
  c = new Connection((m) => sent.push(m), {
    packs: [],
    secrets: { get: async () => undefined, set: async () => {} },
    startGateway: async () => {
      throw new Error("unused");
    },
    harness: { list: () => [], open: () => { throw new Error("unused"); } },
  });
  await c.handle({ type: "workspace.open", dir: work });
});
afterEach(async () => {
  await c.close();
  await rm(tmp, { recursive: true, force: true });
});

const push = async (extra: Record<string, unknown>, origin?: "phone") => {
  const from = sent.length;
  await c.handle({ type: "git.push", workspaceId: work, ...extra } as ClientMsg, origin);
  return sent.slice(from);
};

test("main은 확인 표시가 없거나 다른 이름이면 서버가 거부하고, 확인하면 올라간다", async () => {
  const before = remoteMain();
  for (const extra of [{ branch: "main" }, { branch: "main", confirmMain: "master" }, { branch: "main", confirmMain: true }, { branch: "master", confirmMain: "master" }]) {
    const got = await push(extra);
    expect(got.some((m) => (m.type === "git.push" && !!m.error) || m.type === "error")).toBe(true);
    expect(remoteMain()).toBe(before);
  }
  const got = await push({ branch: "main", confirmMain: "main" });
  expect(got[0]).toEqual({ type: "git.push", workspaceId: work, branch: "main", done: { remote: "origin" } });
  expect(got[1]).toMatchObject({ type: "git", status: { ahead: 0 } });
  expect(remoteMain()).toBe(git(work, "rev-parse", "HEAD"));
});

test("가지 값이 글자가 아니면 거부한다. 원격 이름이나 refspec을 받는 자리는 없다", async () => {
  const before = remoteMain();
  for (const extra of [{}, { branch: 1 }, { branch: ["main"] }, { branch: "+main:main", confirmMain: "main" }]) await push(extra);
  expect(remoteMain()).toBe(before);
  // 화면이 덧붙인 값은 쓰지 않는다.
  await push({ branch: "main", confirmMain: "main", remote: "/nowhere", force: true });
  expect(remoteMain()).toBe(git(work, "rev-parse", "HEAD"));
});

test("폰에서는 push할 수 없다(허용 목록에도 없고 서버도 거부한다)", async () => {
  const before = remoteMain();
  const got = await push({ branch: "main", confirmMain: "main" }, "phone");
  expect(got).toEqual([{ type: "error", message: "폰에서는 push할 수 없습니다" }]);
  expect(remoteMain()).toBe(before);
  const hub = new Hub();
  const { id } = hub.register({ snapshot: () => [], handle: async () => {} });
  const msg: ClientMsg = { type: "git.push", workspaceId: work, branch: "main" };
  for (const terminal of [false, true]) await expect(hub.route(id, msg, { terminal })).rejects.toThrow("폰에서 쓸 수 없는 명령");
});
