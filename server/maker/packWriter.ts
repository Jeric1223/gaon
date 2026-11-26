import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { PackManifest } from "../../shared/pack";
import { riskOf, type PackConfirmation } from "../../shared/maker";
import { packSchema } from "../packs/schema";

const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));

/**
 * 에이전트가 만든 팩 초안을 저장한다. commit 도구나 MCP command가 들어 있으면
 * 사용자가 확인한 같은 목록(confirmed)이 있어야 하고, 하나라도 다르면 아무것도 쓰지 않는다.
 */
export async function writePack(dir: string, draft: PackManifest, confirmed: PackConfirmation): Promise<void> {
  const parsed = packSchema.safeParse(draft);
  if (!parsed.success) {
    throw new Error(`팩 초안이 올바르지 않습니다: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  }
  const { commitTools, commands } = riskOf(parsed.data);
  if (!sameSet(commitTools, confirmed.commitTools)) {
    throw new Error(`commit 도구 확인이 초안과 다릅니다: 초안 [${commitTools.join(", ")}] / 확인 [${confirmed.commitTools.join(", ")}]`);
  }
  if (!sameSet(commands, confirmed.commands)) {
    throw new Error(`MCP command 확인이 초안과 다릅니다: 초안 [${commands.join(", ")}] / 확인 [${confirmed.commands.join(", ")}]`);
  }
  const file = path.join(dir, "pack.json");
  if (await readFile(file).then(() => true, () => false)) throw new Error(`이미 팩이 있는 폴더입니다: ${dir}`);
  await mkdir(dir, { recursive: true });
  await writeFile(file, JSON.stringify(parsed.data, null, 2) + "\n");
}
