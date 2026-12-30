import { beforeEach, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { DbConfig } from "../../shared/protocol";
import { DbAccess } from "./access";
import { DbConnectionStore } from "./store";

const config: DbConfig = { name: "로컬", kind: "mysql", host: "h", port: 3306, user: "u", database: "app", ssl: "off", readOnly: false };
let store: DbConnectionStore, id: string, file: string, access: DbAccess;
beforeEach(async () => {
  const vault = new Map<string, string>();
  store = new DbConnectionStore({ get: async (k) => vault.get(k), set: async (k, v) => void vault.set(k, v), delete: async (k) => void vault.delete(k) });
  id = await store.save(config, "pw");
  file = path.join(await mkdtemp(path.join(tmpdir(), "gaon-access-")), "db-access.json");
  access = new DbAccess(file);
});
const names = async (project = "/p") => (await access.allowed(project, store)).map((a) => a.config.name);

test("기본은 꺼짐이고 프로젝트와 접속의 짝으로 저장한다", async () => {
  expect(await names()).toEqual([]);
  await access.set("/p", id, true, store);
  expect([await names("/p"), await names("/other")]).toEqual([["로컬"], []]);
  expect((await new DbAccess(file).allowed("/p", store)).length).toBe(1);
  await access.set("/p", id, false, store);
  expect(await names()).toEqual([]);
});

test.each([{ kind: "postgres" as const }, { host: "h2" }, { port: 1 }, { user: "v" }, { database: "other" }])("%o가 바뀌면 허용이 사라지고, 되돌려도 다시 켜지지 않는다", async (change) => {
  await access.set("/p", id, true, store);
  await store.save({ ...config, ...change }, "", id);
  expect(await names()).toEqual([]);
  await access.prune(id, store);
  await store.save(config, "", id);
  expect(await names()).toEqual([]);
});

test("이름·SSL 같은 것만 바꾸면 남고, 접속을 지우면 사라진다", async () => {
  await access.set("/p", id, true, store);
  await store.save({ ...config, name: "새 이름", readOnly: true }, "", id);
  await access.prune(id, store);
  expect(await names()).toEqual(["새 이름"]);
  await store.remove(id);
  await access.prune(id, store);
  expect(JSON.parse(await readFile(file, "utf8"))["/p"]).toEqual({});
});

test("파일이 깨졌으면 모두 꺼짐이다", async () => {
  await access.set("/p", id, true, store);
  await writeFile(file, "{깨짐");
  expect(await names()).toEqual([]);
  await rm(path.dirname(file), { recursive: true, force: true });
});
