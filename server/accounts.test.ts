import { expect, test } from "bun:test";
import { lstatSync, mkdirSync, mkdtempSync, readlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { AccountStore } from "./accounts";

function setup(env: NodeJS.ProcessEnv = {}) {
  const base = mkdtempSync(path.join(tmpdir(), "acc-"));
  const home = path.join(base, "claude");
  mkdirSync(path.join(home, "projects"), { recursive: true });
  writeFileSync(path.join(home, "settings.json"), "{}");
  writeFileSync(path.join(home, ".credentials.json"), "secret");
  const dir = path.join(base, "gaon");
  return { home, dir, env, store: new AccountStore(dir, env, home) };
}

test("계정을 추가하면 기록·설정은 나눠 쓰고 자격 증명은 옮기지 않는다", () => {
  const t = setup();
  t.store.add("회사");
  const made = path.join(t.dir, "accounts", "회사");
  expect(readlinkSync(path.join(made, "projects"))).toBe(path.join(t.home, "projects"));
  expect(readlinkSync(path.join(made, "settings.json"))).toBe(path.join(t.home, "settings.json"));
  expect(() => lstatSync(path.join(made, ".credentials.json"))).toThrow();
  expect(t.store.state()).toEqual({ active: null, list: [{ name: "회사", dir: made }] });
});

test("전환하면 CLAUDE_CONFIG_DIR이 바뀌고, 기본으로 돌리면 원래 값이 된다", () => {
  const t = setup({ CLAUDE_CONFIG_DIR: "/orig" });
  t.store.add("a");
  t.store.use("a");
  expect(t.env.CLAUDE_CONFIG_DIR).toBe(path.join(t.dir, "accounts", "a"));
  t.store.use(null);
  expect(t.env.CLAUDE_CONFIG_DIR).toBe("/orig");
  const u = setup();
  u.store.add("a");
  u.store.use("a");
  u.store.use(null);
  expect("CLAUDE_CONFIG_DIR" in u.env).toBe(false);
});

test("고른 계정은 다시 켜도 적용되고, 지우면 목록에서만 빠진다", () => {
  const t = setup();
  t.store.add("a");
  t.store.use("a");
  const env: NodeJS.ProcessEnv = {};
  const again = new AccountStore(t.dir, env, t.home);
  expect(env.CLAUDE_CONFIG_DIR).toBe(path.join(t.dir, "accounts", "a"));
  again.remove("a");
  expect(again.state()).toEqual({ active: null, list: [] });
  expect("CLAUDE_CONFIG_DIR" in env).toBe(false);
  expect(lstatSync(path.join(t.dir, "accounts", "a")).isDirectory()).toBe(true);
});

test("폴더 밖으로 나가는 이름과 없는 계정은 거절한다", () => {
  const t = setup();
  for (const bad of ["../x", "a/b", "", " ", ".."]) expect(() => t.store.add(bad)).toThrow();
  expect(() => t.store.use("없음")).toThrow();
});
