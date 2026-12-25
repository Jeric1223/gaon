import { expect, test } from "bun:test";
import { mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { logDir } from "../server/log";
import { OPEN_LOGS, registerOpenLogs } from "./logs";

async function setup(openPath: (dir: string) => Promise<string>) {
  const tmp = await mkdtemp(path.join(tmpdir(), "gaon-openlogs-"));
  const dir = path.join(tmp, ".gaon", "logs");
  let handler: (...a: unknown[]) => Promise<string> = async () => "";
  registerOpenLogs({ handle: (channel, f) => void (expect(channel).toBe(OPEN_LOGS), (handler = f)) }, openPath, () => dir);
  return { tmp, dir, invoke: (...a: unknown[]) => handler(...a) };
}

test("기본 경로는 HOME의 .gaon/logs다", () => {
  expect(logDir()).toBe(path.join(homedir(), ".gaon", "logs"));
});

test("폴더가 없으면 만들고 연다. 화면이 넘긴 경로는 무시한다", async () => {
  const opened: string[] = [];
  const { tmp, dir, invoke } = await setup(async (d) => (opened.push(d), ""));
  expect(await invoke({}, "/etc")).toBe("");
  expect(opened).toEqual([dir]);
  expect((await stat(dir)).isDirectory()).toBe(true);
  await rm(tmp, { recursive: true, force: true });
});

test("열지 못하면 이유를 돌려준다", async () => {
  const failing = await setup(async () => "열 수 없음");
  expect(await failing.invoke()).toBe("열 수 없음");
  const blocked = await setup(async () => "");
  await writeFile(path.join(blocked.tmp, ".gaon"), "파일");
  expect(await blocked.invoke()).toContain("ENOTDIR");
  for (const t of [failing.tmp, blocked.tmp]) await rm(t, { recursive: true, force: true });
});
