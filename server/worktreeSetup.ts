// 폴더별 worktree 준비 설정(명령과 복사할 파일). 사용자가 앱에서 저장한 것만 담고, 저장이 곧 승인이다.
// 저장소 밖(~/.gaon)에 두고 저장소 안의 파일은 읽지 않는다. 가지 내용으로 실행할 것이 생기거나 바뀌면 안 된다.
import { mkdir, readFile, realpath, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { WorktreeSetup } from "../shared/protocol";

const MAX_COMMAND = 4000;
const MAX_FILES = 50;
const MAX_PATH = 300;
const BROKEN = "준비 설정 파일이 깨져 있어 쓰지 않습니다. 다시 저장하면 깨진 파일은 .bad로 옮기고 새로 만듭니다";

/** 값을 확인해 저장할 모양으로. 이상하면 던진다. 파일이 실제로 복사해도 되는 것인지는 복사할 때 따로 본다. */
export function parseSetup(input: unknown): WorktreeSetup {
  const { command, files } = (input ?? {}) as { command?: unknown; files?: unknown };
  if (typeof command !== "string" || !Array.isArray(files) || files.some((f) => typeof f !== "string")) throw new Error("준비 설정의 형식이 올바르지 않습니다");
  if (command.length > MAX_COMMAND || command.includes("\0")) throw new Error(`준비 명령은 ${MAX_COMMAND}자까지입니다`);
  const list = [...new Set((files as string[]).map((f) => f.trim()).filter(Boolean))];
  if (list.length > MAX_FILES) throw new Error(`복사할 파일은 ${MAX_FILES}개까지입니다`);
  for (const f of list) {
    const parts = f.split(/[/\\]/);
    if (f.length > MAX_PATH || /[\0\r\n]/.test(f) || path.isAbsolute(f) || f.startsWith("~") || parts.includes("..") || parts.some((p) => p.toLowerCase() === ".git") || parts.every((p) => p === "." || p === ""))
      throw new Error(`복사할 파일은 이 폴더 안의 상대 경로만 됩니다: ${f.slice(0, 80)}`);
  }
  return { command: command.trim(), files: list };
}

export class SetupStore {
  private memory: Record<string, unknown> = {};
  private writing: Promise<unknown> = Promise.resolve();
  /** file이 없으면 메모리에만 둔다(테스트용). */
  constructor(private file?: string) {}

  /** 매번 파일에서 읽는다. 못 읽거나 깨졌으면 null. */
  private async load(): Promise<Record<string, unknown> | null> {
    if (!this.file) return this.memory;
    try {
      const all: unknown = JSON.parse(await readFile(this.file, "utf8"));
      return all && typeof all === "object" && !Array.isArray(all) ? (all as Record<string, unknown>) : null;
    } catch (e) {
      return (e as { code?: string }).code === "ENOENT" ? {} : null;
    }
  }

  private key = (dir: string) => realpath(dir).catch(() => path.resolve(dir));

  /** 그 폴더의 저장된 설정. 없거나 쓸 수 없으면 setup이 없다(실행할 것이 없다). */
  async get(dir: string): Promise<{ setup?: WorktreeSetup; error?: string }> {
    const all = await this.load();
    if (!all) return { error: BROKEN };
    const key = await this.key(dir);
    if (!Object.hasOwn(all, key)) return {};
    try {
      return { setup: parseSetup(all[key]) };
    } catch (e) {
      return { error: `저장된 준비 설정을 쓰지 않습니다. ${(e as Error).message}` };
    }
  }

  /** 명령과 파일이 모두 비면 지운다. */
  async save(dir: string, input: unknown): Promise<void> {
    const setup = parseSetup(input);
    const key = await this.key(dir);
    const write = async () => {
      let all = await this.load();
      if (!all) {
        await rename(this.file!, `${this.file}.bad`);
        all = {};
      }
      if (setup.command || setup.files.length) all[key] = setup;
      else delete all[key];
      if (!this.file) return;
      await mkdir(path.dirname(this.file), { recursive: true });
      await writeFile(`${this.file}.tmp`, JSON.stringify(all, null, 2) + "\n", { mode: 0o600 });
      await rename(`${this.file}.tmp`, this.file);
    };
    // 창 여러 개가 동시에 저장해도 서로의 폴더를 지우지 않게 차례로 쓴다.
    const next = this.writing.catch(() => {}).then(write);
    this.writing = next;
    await next;
  }
}
