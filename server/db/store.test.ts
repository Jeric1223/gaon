// DB 접속 저장. 임시 폴더만 쓴다.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { DbConfig } from "../../shared/protocol";
import { DbConnectionStore, type ErasableSecretStore, parseConfig } from "./store";

let dir: string, file: string, vault: Map<string, string>, secrets: ErasableSecretStore;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "db-store-"));
  file = path.join(dir, "settings", "db-connections.json");
  vault = new Map();
  secrets = { get: async (k) => vault.get(k), set: async (k, v) => void vault.set(k, v), delete: async (k) => void vault.delete(k) };
});
afterEach(() => rm(dir, { recursive: true, force: true }));

const config: DbConfig = { name: "로컬", kind: "mysql", host: "localhost", port: 3306, user: "root", database: "", ssl: "off", readOnly: false };
const make = () => new DbConnectionStore(secrets, file);

test("저장한 접속은 다시 켜도 남고, 비밀번호는 설정 파일과 목록에 없다", async () => {
  const id = await make().save({ ...config, password: "CANARY-pw", extra: 1 }, "CANARY-pw");
  const raw = await readFile(file, "utf8");
  expect(raw).not.toContain("CANARY");
  expect(JSON.parse(raw)).toEqual({ [id]: config });
  expect((await stat(file)).mode & 0o777).toBe(0o600);
  const listed = await make().list();
  expect(listed).toEqual({ list: [{ id, ...config, hasPassword: true }] });
  expect(JSON.stringify(listed)).not.toContain("CANARY");
  expect(await make().get(id)).toEqual({ config, password: "CANARY-pw" });
});

test("수정: 비밀번호를 비우면 그대로 두고, 적으면 바꾼다", async () => {
  const store = make();
  const id = await store.save(config, "one");
  expect(await store.save({ ...config, name: "새 이름", readOnly: true }, "", id)).toBe(id);
  expect(await store.get(id)).toEqual({ config: { ...config, name: "새 이름", readOnly: true }, password: "one" });
  await store.save(config, "two", id);
  expect(await store.password(id)).toBe("two");
  await expect(store.save(config, "x", "없는-id")).rejects.toThrow("저장된 접속이 없습니다");
  expect(vault.size).toBe(1);
});

test("삭제하면 비밀번호도 지운다. 비밀번호를 지우지 못하면 접속도 남긴다", async () => {
  const store = make();
  const [a, b] = [await store.save(config, "a"), await store.save({ ...config, name: "b" }, "b")];
  await store.remove(a);
  expect([...vault.values()]).toEqual(["b"]);
  expect((await make().list()).list.map((c) => c.id)).toEqual([b]);
  secrets.delete = async () => {
    throw new Error("키체인 잠김");
  };
  await expect(store.remove(b)).rejects.toThrow("키체인 잠김");
  expect((await store.list()).list).toHaveLength(1);
});

test("비밀번호를 저장하지 못하면 접속도 만들지 않고, 오류에 비밀번호를 싣지 않는다", async () => {
  secrets.set = async (_k, v) => {
    throw new Error(`Command failed: security -w ${v}`);
  };
  const error = await make().save(config, "CANARY").then(() => "", (e: Error) => String(e.stack));
  expect(error).toContain("저장하지 못했습니다");
  expect(error).not.toContain("CANARY");
  expect((await make().list()).list).toEqual([]);
});

test("동시에 저장해도 서로를 지우지 않는다", async () => {
  const store = make();
  await Promise.all(["a", "b", "c"].map((name) => store.save({ ...config, name }, "")));
  expect((await make().list()).list.map((c) => c.name)).toEqual(["a", "b", "c"]);
});

test("깨진 파일은 알리고, 새로 저장하면 .bad로 옮긴다", async () => {
  await make().save(config, "");
  for (const broken of ["{ 깨짐", "[]", "null"]) {
    await writeFile(file, broken);
    const now = await make().list();
    expect(now.list).toEqual([]);
    expect(now.error).toContain("깨져");
    // 읽기만 해서는 건드리지 않는다.
    expect(await readFile(file, "utf8")).toBe(broken);
    await make().save(config, "");
    expect((await make().list()).list).toHaveLength(1);
    expect(await readFile(`${file}.bad`, "utf8")).toBe(broken);
  }
  expect((await readdir(path.dirname(file))).sort()).toEqual(["db-connections.json", "db-connections.json.bad"]);
});

test("이상한 항목 하나 때문에 나머지를 잃지 않는다", async () => {
  const id = await make().save(config, "");
  await writeFile(file, JSON.stringify({ [id]: config, bad: { kind: "oracle" } }));
  const now = await make().list();
  expect(now.list.map((c) => c.id)).toEqual([id]);
  expect(now.error).toContain("1개");
  await make().save({ ...config, name: "b" }, "");
  expect(Object.keys(JSON.parse(await readFile(file, "utf8")))).toContain("bad");
});

test("잘못된 값은 저장하지 않는다", async () => {
  const bad: unknown[] = [
    null,
    [],
    { ...config, kind: "oracle" },
    { ...config, name: " " },
    { ...config, name: 1 },
    { ...config, host: "" },
    { ...config, host: "/tmp/mysql.sock" },
    { ...config, host: "u:p@h" },
    { ...config, host: "a\nb" },
    { ...config, port: 0 },
    { ...config, port: 65536 },
    { ...config, port: "3306" },
    { ...config, port: 1.5 },
    { ...config, user: "" },
    { ...config, ssl: true },
    { ...config, ssl: "verify", caFile: "ca.pem" },
    { ...config, readOnly: "no" },
    { ...config, kind: "postgres", database: "" },
  ];
  for (const c of bad) await expect(make().save(c, "")).rejects.toThrow();
  for (const pw of [undefined, 1, "x".repeat(1001)]) await expect(make().save(config, pw)).rejects.toThrow("비밀번호");
  expect(await make().list()).toEqual({ list: [] });
  expect(parseConfig({ ...config, name: " a ", ssl: "verify", caFile: "/etc/ca.pem" })).toMatchObject({ name: "a", caFile: "/etc/ca.pem" });
  // 쓰지 않는 CA 경로는 남기지 않는다.
  expect(parseConfig({ ...config, caFile: "/etc/ca.pem" })).toEqual(config);
});
