import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { PackManifest } from "../../shared/pack";
import { mcpFingerprint, TrustStore } from "./trust";

let tmp: string;
beforeEach(async () => {
  tmp = await mkdtemp(path.join(tmpdir(), "trust-"));
});
afterEach(() => rm(tmp, { recursive: true, force: true }));

const base: PackManifest = {
  id: "fin", name: "Fin", description: "", onboarding: [], tabs: [], summary: [],
  secrets: ["A"], guard: "finance",
  mcp: { toss: { command: "npx", args: ["x"], env: ["A"], tools: { get: "read", submit: "commit" } } },
};

test("지문은 키 순서와 탭·위젯 변경에 영향받지 않는다", () => {
  const reordered = { ...base, mcp: { toss: { tools: { submit: "commit", get: "read" }, env: ["A"], args: ["x"], command: "npx" } } } as PackManifest;
  expect(mcpFingerprint(reordered)).toBe(mcpFingerprint(base));
  expect(mcpFingerprint({ ...base, name: "다른 이름", tabs: [{ id: "t", title: "T", widgets: [] }] })).toBe(mcpFingerprint(base));
});

test("mcp·guard·secrets·id가 바뀌면 지문이 바뀐다", () => {
  const fp = mcpFingerprint(base);
  expect(mcpFingerprint({ ...base, mcp: { toss: { ...base.mcp!.toss!, args: ["y"] } } })).not.toBe(fp);
  expect(mcpFingerprint({ ...base, guard: undefined })).not.toBe(fp);
  expect(mcpFingerprint({ ...base, secrets: ["A", "B"] })).not.toBe(fp);
  expect(mcpFingerprint({ ...base, id: "other" })).not.toBe(fp);
});

test("TrustStore는 파일에 남겨 새 인스턴스에서도 읽힌다", async () => {
  const file = path.join(tmp, "sub", "trusted-packs.json");
  expect(await new TrustStore(file).get("/ws")).toBeUndefined();
  await new TrustStore(file).set("/ws", "abc");
  expect(await new TrustStore(file).get("/ws")).toBe("abc");
});

test("파일 없이 만든 TrustStore는 메모리에만 둔다", async () => {
  const t = new TrustStore();
  await t.set("/ws", "abc");
  expect(await t.get("/ws")).toBe("abc");
});
