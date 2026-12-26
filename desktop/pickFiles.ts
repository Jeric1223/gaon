// 터미널 채팅에 경로로 넘길 화면 이미지. 가린 뒤의 PNG만 두고, 폴더는 0700·파일은 0600이며, 이름은 여기서 정한다.
import { randomBytes } from "node:crypto";
import { chmod, lstat, mkdir, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";

/** 이 기능이 만든 파일의 이름. 이 꼴이 아닌 것은 지우지 않는다. */
const NAME = /^pick-[0-9a-f]{32}\.png$/;
const KEEP_MS = 24 * 60 * 60 * 1000;

export function createPickFiles(dir: string, now: () => number = Date.now) {
  const own = (file: string) => path.dirname(file) === dir && NAME.test(path.basename(file));
  const isDir = async () => (await lstat(dir).catch(() => undefined))?.isDirectory() === true;
  async function sweep(): Promise<void> {
    if (!(await isDir())) return;
    for (const name of await readdir(dir)) {
      const file = path.join(dir, name);
      const info = NAME.test(name) ? await lstat(file).catch(() => undefined) : undefined;
      if (info?.isFile() && now() - info.mtimeMs > KEEP_MS) await rm(file, { force: true });
    }
  }
  return {
    sweep,
    async save(png: Buffer): Promise<string> {
      await mkdir(dir, { recursive: true, mode: 0o700 });
      // 링크로 바꿔 둔 폴더에는 쓰지 않는다.
      if (!(await isDir())) throw new Error("이미지를 둘 폴더가 아닙니다");
      await chmod(dir, 0o700);
      await sweep();
      const file = path.join(dir, `pick-${randomBytes(16).toString("hex")}.png`);
      await writeFile(file, png, { mode: 0o600, flag: "wx" });
      await chmod(file, 0o600);
      return file;
    },
    async remove(file: string): Promise<void> {
      if (own(file)) await rm(file, { force: true });
    },
  };
}
export type PickFiles = ReturnType<typeof createPickFiles>;
