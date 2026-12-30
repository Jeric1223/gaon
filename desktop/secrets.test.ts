import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createKeychainSecretStore } from "./secrets";

let dir: string;
let file: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "sec-"));
  file = path.join(dir, "secrets.json");
});
afterEach(() => rm(dir, { recursive: true, force: true }));

// 실제로는 Electron safeStorage가 들어온다. 여기서는 뒤집기 가짜 암호화(평문이 그대로 남지 않음만 보장).
const fake = {
  encrypt: (s: string) => Buffer.from([...Buffer.from(s)].reverse()),
  decrypt: (b: Buffer) => Buffer.from([...b].reverse()).toString(),
};
const make = () => createKeychainSecretStore({ ...fake, file });

test("저장 파일에는 평문 값이 없다", async () => {
  await make().set("TOSS_CLIENT_SECRET", "plain-secret-value");
  expect(await readFile(file, "utf8")).not.toContain("plain-secret-value");
});

test("get은 저장한 값을 돌려주고, 새 인스턴스(앱 재시작)에서도 유지된다", async () => {
  await make().set("A", "v1");
  await make().set("B", "v2");
  const again = make();
  expect(await again.get("A")).toBe("v1");
  expect(await again.get("B")).toBe("v2");
});

test("delete는 그 값만 파일에서 지운다. 없는 키는 그냥 지나간다", async () => {
  await make().set("A", "v1");
  await make().set("B", "v2");
  await make().delete("A");
  await make().delete("NOPE");
  expect(Object.keys(JSON.parse(await readFile(file, "utf8")))).toEqual(["B"]);
  expect(await make().get("A")).toBeUndefined();
  expect(await make().get("B")).toBe("v2");
});

test("없는 키는 undefined", async () => {
  expect(await make().get("NOPE")).toBeUndefined();
});

test("복호화에 실패하면 값 없음으로 취급한다(손상된 파일이 앱을 막지 않는다)", async () => {
  await make().set("A", "v1");
  const broken = createKeychainSecretStore({ encrypt: fake.encrypt, decrypt: () => { throw new Error("bad"); }, file });
  expect(await broken.get("A")).toBeUndefined();
});
