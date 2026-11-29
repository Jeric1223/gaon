import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { PackManifest } from "../../shared/pack";
import { mcpFingerprint, packDiff, trustFingerprint, TrustStore } from "./trust";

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

test("신뢰 지문은 위젯의 tool.read 도구 목록이 바뀌면 바뀌고, 도구 없는 위젯 추가에는 그대로다", () => {
  const w = (tools: string[]) => ({ ...base, tabs: [{ id: "t", title: "T", widgets: [{ type: "custom" as const, entry: "a.html", permissions: ["tool.read" as const], tools }] }] });
  expect(trustFingerprint(w(["get"]))).not.toBe(trustFingerprint(w(["get", "submit"])));
  expect(trustFingerprint(w(["get"]))).not.toBe(trustFingerprint(base));
  const plain = { ...base, tabs: [{ id: "t", title: "T", widgets: [{ type: "custom" as const, entry: "b.html", permissions: ["workspace.read" as const] }] }] };
  expect(trustFingerprint(plain)).toBe(trustFingerprint(base));
});

test("신뢰 지문은 records의 도구·인자·주기가 바뀌면 바뀌고, pick(CSV 열)만 바뀌면 그대로다", () => {
  const r = (x: object = {}) => ({ ...base, records: [{ name: "nw", tool: "get", every: "1d", at: "22:00", pick: { a: "x" }, ...x }] });
  expect(trustFingerprint(r())).not.toBe(trustFingerprint(base));
  expect(trustFingerprint(r({ tool: "get2" }))).not.toBe(trustFingerprint(r()));
  expect(trustFingerprint(r({ args: { s: 1 } }))).not.toBe(trustFingerprint(r()));
  expect(trustFingerprint(r({ every: "5m", at: undefined }))).not.toBe(trustFingerprint(r()));
  expect(trustFingerprint(r({ pick: { b: "y" } }))).toBe(trustFingerprint(r()));
  expect(packDiff(base, r()).records).toEqual({ before: undefined, after: [{ name: "nw", tool: "get", args: {}, every: "1d", at: "22:00" }] });
});

test("packDiff는 바뀐 항목의 이전 값과 새 값을 준다", () => {
  const next = { ...base, mcp: { toss: { ...base.mcp!.toss!, args: ["y"] } } };
  expect(packDiff(base, next)).toEqual({ mcp: { before: base.mcp, after: next.mcp } });
  expect(packDiff(undefined, base).secrets).toEqual({ before: undefined, after: ["A"] });
});

test("network가 바뀌면 승인 지문이 바뀌고 diff에 나온다. 없던 팩의 지문은 그대로다", () => {
  const fp = trustFingerprint(base);
  expect(trustFingerprint({ ...base, network: undefined })).toBe(fp);
  expect(trustFingerprint({ ...base, network: "any" })).not.toBe(fp);
  expect(trustFingerprint({ ...base, network: ["https://a.com"] })).not.toBe(trustFingerprint({ ...base, network: ["https://b.com"] }));
  expect(packDiff(base, { ...base, network: "any" }).network).toEqual({ before: undefined, after: "any" });
  expect(packDiff(base, base)).toEqual({});
});
