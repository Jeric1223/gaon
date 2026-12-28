// `bun run test:fast`: 모든 테스트 파일을 잘게 묶어 6개씩 동시에 돌린다. 하나라도 실패하거나 빠진 파일이 있으면 실패로 끝난다.
import { spawn } from "node:child_process";
import path from "node:path";

export const GROUPS = 4;
/** 느린 파일이 한 묶음에 몰려도 다른 자리가 놀지 않게, 자리보다 잘게 나누고 빈 자리가 다음 묶음을 가져간다. */
const CHUNKS = 48;
const WORKERS = 6;

/** bun test가 찾는 이름의 파일. 저장소가 아니라 폴더를 보므로 아직 커밋하지 않은 테스트도 든다. */
export function testFiles(root: string): string[] {
  return [...new Bun.Glob("**/*{.test,_test,.spec,_spec}.{ts,tsx,js,jsx,mjs,cjs,mts,cts}").scanSync({ cwd: root })].filter((f) => !f.split("/").includes("node_modules")).sort();
}

/** 번갈아 나눈다. 이웃한 파일은 무거운 정도가 비슷해 한 묶음에 몰리지 않는다. */
export function split(files: string[], groups = GROUPS): string[][] {
  return Array.from({ length: groups }, (_, i) => files.filter((_, n) => n % groups === i)).filter((g) => g.length > 0);
}

export interface GroupResult {
  ok: boolean;
  pass: number;
  output: string;
}

const count = (output: string, word: string) => Number(new RegExp(`^\\s*(\\d+) ${word}$`, "m").exec(output)?.[1] ?? 0);

/** 종료 코드가 0이어도 맡긴 파일을 모두 돌렸다는 요약이 없으면 실패다. */
export function judge(code: number | null, output: string, files: number): GroupResult {
  const ran = Number(/^Ran \d+ tests? across (\d+) files?\./m.exec(output)?.[1] ?? 0);
  return { ok: code === 0 && ran === files, pass: count(output, "pass"), output };
}

function runGroup(root: string, files: string[]): Promise<GroupResult> {
  return new Promise((resolve) => {
    // "./"를 붙여야 이름 일부가 아니라 그 파일 하나를 가리킨다.
    const child = spawn(process.execPath, ["test", ...files.map((f) => `./${f}`)], { cwd: root, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (d) => (output += d));
    child.stderr.on("data", (d) => (output += d));
    child.on("error", (e) => resolve({ ok: false, pass: 0, output: output + e.message }));
    child.on("close", (code) => resolve(judge(code, output, files.length)));
  });
}

/** 돌리고 결과를 적는다. 모두 통과하면 true. */
export async function testFast(root: string, log: (line: string) => void = console.log): Promise<boolean> {
  const files = testFiles(root);
  if (!files.length) {
    log("테스트 파일이 없습니다");
    return false;
  }
  const started = Date.now();
  const groups = split(files, CHUNKS);
  const results: GroupResult[] = [];
  let next = 0;
  const work = async () => {
    while (next < groups.length) {
      const i = next++;
      results[i] = await runGroup(root, groups[i]!);
    }
  };
  await Promise.all(Array.from({ length: WORKERS }, work));
  for (const [i, r] of results.entries()) if (!r.ok) log(`\n== 묶음 ${i + 1}의 출력\n${r.output.trim()}`);
  const ok = results.every((r) => r.ok);
  log(`\n합계: ${results.reduce((n, r) => n + r.pass, 0)} pass, 파일 ${files.length}개, 실패한 묶음 ${results.filter((r) => !r.ok).length}개, ${Math.round((Date.now() - started) / 1000)}초`);
  return ok;
}

if (import.meta.main) process.exit((await testFast(path.resolve(import.meta.dirname, ".."))) ? 0 : 1);
