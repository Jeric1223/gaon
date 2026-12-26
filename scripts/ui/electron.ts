// 점검용 Electron 메인을 제품의 preload와 함께 묶어, 임시 HOME·userData의 숨긴 창으로 돌린다. 사용자의 앱·브라우저는 건드리지 않는다.
import { mkdir } from "node:fs/promises";
import path from "node:path";
import type { Run } from "../smoke/run";

const ROOT = path.resolve(import.meta.dirname, "../..");

export async function runElectron(run: Run, main: string, env: Record<string, string> = {}): Promise<void> {
  const out = path.join(run.dir, "electron");
  for (const [entry, format, naming] of [[main, "esm", "main.mjs"], ["desktop/preload.ts", "cjs", "preload.cjs"]] as const) {
    const built = await Bun.build({ entrypoints: [path.join(ROOT, entry)], format, naming, outdir: out, target: "node", external: ["electron"] });
    if (!built.success) throw new Error(`점검용 Electron 빌드 실패: ${built.logs.join("\n")}`);
  }
  const home = path.join(run.dir, "ehome");
  await mkdir(home);
  const child = run.spawn(path.join(ROOT, "node_modules/.bin/electron"), [path.join(out, "main.mjs")], {
    env: { PATH: process.env.PATH, HOME: home, TMPDIR: run.dir, GAON_CHECK_DIR: out, ...env },
  });
  let err = "";
  child.stdout?.on("data", (d) => process.stdout.write(d));
  child.stderr?.on("data", (d) => (err += d));
  const code = await new Promise<number | null>((r) => child.on("close", r));
  if (code !== 0) throw new Error(`Electron 점검 실패(${code})\n${err.split("\n").filter((l) => !l.includes("Security Warning")).slice(-15).join("\n")}`);
}
