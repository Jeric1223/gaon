import { expect, test } from "bun:test";
import { createDevSecretStore } from "./devSecrets";

function fake() {
  const db = new Map<string, string>();
  const locked = { on: false };
  const run = async (args: string[]) => {
    const a = args[args.indexOf("-a") + 1]!;
    if (args[0] === "add-generic-password") {
      db.set(a, args[args.indexOf("-w") + 1]!);
      return "";
    }
    if (!db.has(a)) throw new Error("not found");
    if (args[0] === "delete-generic-password") {
      if (locked.on) throw new Error("locked");
      db.delete(a);
      return "";
    }
    return db.get(a)! + "\n";
  };
  return { db, run, locked };
}

test("set한 값을 새 저장소 인스턴스(재시작)에서도 get으로 읽는다", async () => {
  const f = fake();
  await createDevSecretStore(f.run).set("TOSS_CLIENT_ID", "id-1");
  expect(await createDevSecretStore(f.run).get("TOSS_CLIENT_ID")).toBe("id-1");
});

test("없는 이름은 undefined, 같은 이름 set은 덮어쓴다", async () => {
  const f = fake();
  const s = createDevSecretStore(f.run);
  expect(await s.get("X")).toBeUndefined();
  await s.set("X", "a");
  await s.set("X", "b");
  expect(await s.get("X")).toBe("b");
});

test("delete는 지우고, 없는 이름은 지나가고, 지우지 못하면 알린다", async () => {
  const f = fake();
  const s = createDevSecretStore(f.run);
  await s.set("X", "a");
  await s.delete("X");
  await s.delete("X");
  expect(await s.get("X")).toBeUndefined();
  await s.set("X", "a");
  f.locked.on = true;
  await expect(s.delete("X")).rejects.toThrow("locked");
});
