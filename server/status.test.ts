import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { PackManifest } from "../shared/pack";
import type { Approval } from "./approvals/queue";
import { buildStatus } from "./status";
import { openWorkspace } from "./workspace/workspace";

let tmp: string;
beforeEach(async () => {
  tmp = await mkdtemp(path.join(tmpdir(), "status-"));
});
afterEach(() => rm(tmp, { recursive: true, force: true }));

const pack = (summary: PackManifest["summary"]): PackManifest => ({
  id: "d", name: "D", description: "", onboarding: [], tabs: [], summary,
});
const approval = (status: Approval["status"]): Approval => ({
  id: status, status, preview: null,
  request: { tool: "t", args: {}, amountKrw: 1 },
});

test("summary 값을 json 소스에서 채운다(점 경로)", async () => {
  await mkdir(path.join(tmp, "data"));
  await writeFile(path.join(tmp, "data/s.json"), JSON.stringify({ net: { krw: 123 } }));
  const ws = await openWorkspace(tmp, { dir: "", manifest: pack([]) });
  const s = await buildStatus(pack([{ label: "순자산", source: "data/s.json", key: "net.krw" }]), ws, []);
  expect(s.summary).toEqual([{ label: "순자산", value: "123" }]);
});

test("csv 소스는 마지막 행의 컬럼 값", async () => {
  await writeFile(path.join(tmp, "s.csv"), "date,total\n2026-01-01,10\n2026-01-02,20\n");
  const ws = await openWorkspace(tmp, { dir: "", manifest: pack([]) });
  const s = await buildStatus(pack([{ label: "합계", source: "s.csv", key: "total" }]), ws, []);
  expect(s.summary[0]!.value).toBe("20");
});

test("소스 파일이 없으면 그 항목만 null, 나머지는 채운다", async () => {
  await writeFile(path.join(tmp, "a.json"), JSON.stringify({ v: 1 }));
  const ws = await openWorkspace(tmp, { dir: "", manifest: pack([]) });
  const s = await buildStatus(
    pack([{ label: "없음", source: "missing.json", key: "v" }, { label: "있음", source: "a.json", key: "v" }]),
    ws, [],
  );
  expect(s.summary).toEqual([{ label: "없음", value: null }, { label: "있음", value: "1" }]);
});

test("깨진 JSON·없는 키도 null이고 전체는 실패하지 않는다", async () => {
  await writeFile(path.join(tmp, "bad.json"), "{");
  await writeFile(path.join(tmp, "a.json"), JSON.stringify({ v: 1 }));
  const ws = await openWorkspace(tmp, { dir: "", manifest: pack([]) });
  const s = await buildStatus(
    pack([{ label: "a", source: "bad.json", key: "v" }, { label: "b", source: "a.json", key: "zzz" }]),
    ws, [],
  );
  expect(s.summary.map((x) => x.value)).toEqual([null, null]);
});

test("pending 승인만 센다", async () => {
  const ws = await openWorkspace(tmp, { dir: "", manifest: pack([]) });
  const s = await buildStatus(pack([]), ws, [approval("pending"), approval("done"), approval("pending")]);
  expect(s.pendingApprovals).toBe(2);
});

test("lastCheckAt은 요약 소스 파일 중 가장 최근 수정 시각(ISO), 소스가 없으면 null", async () => {
  await writeFile(path.join(tmp, "a.json"), JSON.stringify({ v: 1 }));
  const ws = await openWorkspace(tmp, { dir: "", manifest: pack([]) });
  const withSrc = await buildStatus(pack([{ label: "a", source: "a.json", key: "v" }]), ws, []);
  expect(withSrc.lastCheckAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  expect((await buildStatus(pack([]), ws, [])).lastCheckAt).toBeNull();
});

test("워크스페이스 밖을 가리키는 source는 null", async () => {
  const ws = await openWorkspace(tmp, { dir: "", manifest: pack([]) });
  const s = await buildStatus(pack([{ label: "x", source: "../etc.json", key: "v" }]), ws, []);
  expect(s.summary[0]!.value).toBeNull();
});
