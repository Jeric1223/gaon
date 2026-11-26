import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DeviceStore } from "./store";

let tmp: string;
beforeEach(async () => {
  tmp = await mkdtemp(path.join(tmpdir(), "dev-"));
});
afterEach(() => rm(tmp, { recursive: true, force: true }));

const file = () => path.join(tmp, "settings", "devices.json");

test("생성한 키로 verify 성공", async () => {
  const s = new DeviceStore(path.join(tmp, "settings"));
  const { id, key } = await s.create("내 폰", "status");
  expect(s.verify(key)).toEqual({ id, scope: "status" });
});

test("틀린 키는 null", async () => {
  const s = new DeviceStore(path.join(tmp, "settings"));
  await s.create("내 폰", "status");
  expect(s.verify("nope")).toBeNull();
});

test("파일에 원문 키가 없다", async () => {
  const s = new DeviceStore(path.join(tmp, "settings"));
  const { key } = await s.create("내 폰", "status");
  expect(await readFile(file(), "utf8")).not.toContain(key);
});

test("파일 권한은 0600", async () => {
  const s = new DeviceStore(path.join(tmp, "settings"));
  await s.create("내 폰", "status");
  expect((await stat(file())).mode & 0o777).toBe(0o600);
});

test("revoke 후 verify는 null이고 list에서 사라진다", async () => {
  const s = new DeviceStore(path.join(tmp, "settings"));
  const { id, key } = await s.create("내 폰", "phone");
  s.revoke(id);
  expect(s.verify(key)).toBeNull();
  expect(s.list()).toEqual([]);
});

test("새 인스턴스가 파일에서 다시 읽는다(재시작 후에도 유효)", async () => {
  const dir = path.join(tmp, "settings");
  const { key } = await new DeviceStore(dir).create("내 폰", "status");
  expect(new DeviceStore(dir).verify(key)?.scope).toBe("status");
});

test("revoke는 파일에도 반영된다", async () => {
  const dir = path.join(tmp, "settings");
  const a = new DeviceStore(dir);
  const { id, key } = await a.create("내 폰", "status");
  a.revoke(id);
  await a.flush();
  expect(new DeviceStore(dir).verify(key)).toBeNull();
});

test("list에는 해시나 키가 노출되지 않는다", async () => {
  const s = new DeviceStore(path.join(tmp, "settings"));
  const { key } = await s.create("내 폰", "status");
  expect(JSON.stringify(s.list())).not.toContain(key);
  expect(Object.keys(s.list()[0]!).sort()).toEqual(["id", "name", "scope"]);
});
