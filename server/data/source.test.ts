import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { openWorkspace, type Workspace } from "../workspace/workspace";
import { listDir, readSource } from "./source";

let dir: string;
let ws: Workspace;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "src-"));
  ws = await openWorkspace(dir, { manifest: {} as never, dir });
});
afterEach(() => rm(dir, { recursive: true, force: true }));

const MD = `# 제목
intro

## 보유
| 종목 | 수량 |
|------|------|
| AAPL | 3 |
| 삼성전자 | 10 |

## 다른
| a | b |
|---|---|
| 1 | 2 |
`;

test("md 파일은 text로 돌려준다", async () => {
  await writeFile(path.join(dir, "a.md"), MD);
  const r = await readSource(ws, "a.md");
  expect(r?.kind).toBe("md");
});

test("path.md#제목은 그 제목 아래 첫 표를 rows로 돌려준다", async () => {
  await writeFile(path.join(dir, "a.md"), MD);
  const r = await readSource(ws, "a.md#보유");
  expect(r).toEqual({ kind: "table", rows: [{ 종목: "AAPL", 수량: "3" }, { 종목: "삼성전자", 수량: "10" }] });
});

test("제목이 없거나 아래에 표가 없으면 rows: []와 사유", async () => {
  await writeFile(path.join(dir, "a.md"), MD);
  const r = await readSource(ws, "a.md#없는제목");
  expect(r).toMatchObject({ kind: "table", rows: [] });
  expect((r as { reason?: string }).reason).toContain("없는제목");
});

test("csv는 헤더 컬럼으로 파싱한다", async () => {
  await writeFile(path.join(dir, "snapshots.csv"), "date,total\n2026-11-25,100\n2026-11-26,120\n");
  expect(await readSource(ws, "snapshots.csv")).toEqual({
    kind: "csv",
    rows: [{ date: "2026-11-25", total: "100" }, { date: "2026-11-26", total: "120" }],
  });
});

test("json은 value로 돌려준다", async () => {
  await mkdir(path.join(dir, "d"));
  await writeFile(path.join(dir, "d/x.json"), '{"a":1}');
  expect(await readSource(ws, "d/x.json")).toEqual({ kind: "json", value: { a: 1 } });
});

test("워크스페이스 밖 source는 거부한다", async () => {
  await expect(readSource(ws, "../etc/passwd")).rejects.toThrow("워크스페이스 밖");
});

test("파일이 없으면 null", async () => {
  expect(await readSource(ws, "nope.csv")).toBeNull();
});

test("listDir은 하위 항목 이름을 정렬해 돌려주고 폴더에는 /를 붙인다", async () => {
  await mkdir(path.join(dir, "reports/sub"), { recursive: true });
  await writeFile(path.join(dir, "reports/b.md"), "");
  await writeFile(path.join(dir, "reports/a.md"), "");
  expect(await listDir(ws, "reports")).toEqual(["a.md", "b.md", "sub/"]);
});

test("listDir: 없는 폴더는 빈 배열, 워크스페이스 밖은 거부", async () => {
  expect(await listDir(ws, "nope")).toEqual([]);
  await expect(listDir(ws, "../")).rejects.toThrow("워크스페이스 밖");
});
