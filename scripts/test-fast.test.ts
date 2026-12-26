import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { judge, split, testFast, testFiles } from "./test-fast";

let dir: string;
beforeEach(async () => void (dir = await mkdtemp(path.join(tmpdir(), "gaon-fast-"))));
afterEach(() => rm(dir, { recursive: true, force: true }));

const add = async (name: string, body = `import { expect, test } from "bun:test";\ntest("a", () => expect(1).toBe(1));\n`) => {
  await mkdir(path.dirname(path.join(dir, name)), { recursive: true });
  await writeFile(path.join(dir, name), body);
};

test("bun test가 찾는 파일을 모두 찾고 node_modules는 뺀다", async () => {
  for (const f of ["a.test.ts", "b/c.spec.tsx", "b/d_test.js", "e_spec.ts", "b/plain.ts", "node_modules/x/x.test.ts"]) await add(f);
  expect(testFiles(dir)).toEqual(["a.test.ts", "b/c.spec.tsx", "b/d_test.js", "e_spec.ts"]);
});

test("묶음은 4개까지이고 모든 파일이 한 번씩만 든다", () => {
  const files = Array.from({ length: 10 }, (_, i) => `f${i}`);
  const groups = split(files);
  expect(groups.map((g) => g.length)).toEqual([3, 3, 2, 2]);
  expect(groups.flat().sort()).toEqual(files);
  expect(split(["one"])).toEqual([["one"]]);
});

test("모두 통과하면 통과 수를 더하고, 하나라도 실패하면 실패이며 그 출력을 보인다", async () => {
  for (let i = 0; i < 5; i++) await add(`t${i}.test.ts`);
  const lines: string[] = [];
  expect(await testFast(dir, (l) => lines.push(l))).toBe(true);
  expect(lines.at(-1)).toContain("합계: 5 pass, 파일 5개, 실패한 묶음 0개");

  await add("bad.test.ts", `import { expect, test } from "bun:test";\ntest("깨진 것", () => expect(1).toBe(2));\n`);
  lines.length = 0;
  expect(await testFast(dir, (l) => lines.push(l))).toBe(false);
  expect(lines.join("\n")).toContain("깨진 것");
  expect(lines.at(-1)).toContain("합계: 5 pass, 파일 6개, 실패한 묶음 1개");
}, 20_000);

test("종료 코드가 0이어도 맡긴 파일을 다 돌리지 않았으면 실패다. 테스트가 없어도 실패다", async () => {
  const out = " 3 pass\n 0 fail\nRan 3 tests across 2 files. [1.00s]\n";
  expect(judge(0, out, 2)).toMatchObject({ ok: true, pass: 3 });
  expect(judge(0, out, 3).ok).toBe(false);
  expect(judge(1, out, 2).ok).toBe(false);
  expect(judge(0, "", 2).ok).toBe(false);
  expect(await testFast(dir, () => {})).toBe(false);
});
