import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

/** 없으면 undefined. 읽거나 해석하지 못하면 던진다(어떻게 할지는 부른 쪽이 정한다). */
export async function readJson(file: string): Promise<unknown> {
  const text = await readFile(file, "utf8").catch((e: NodeJS.ErrnoException) => {
    if (e.code === "ENOENT") return undefined;
    throw e;
  });
  return text === undefined ? undefined : JSON.parse(text);
}

/** 사용자만 읽게(폴더 0700, 파일 0600) 통째로 바꿔 쓴다. */
export async function writeJson(file: string, value: unknown): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  await writeFile(`${file}.tmp`, JSON.stringify(value, null, 2) + "\n", { mode: 0o600 });
  await rename(`${file}.tmp`, file);
}

/** 앞의 일이 끝난 뒤에 차례로 한다. */
export function serial(): <T>(job: () => Promise<T>) => Promise<T> {
  let tail: Promise<unknown> = Promise.resolve();
  return (job) => {
    const next = tail.then(job, job);
    tail = next.catch(() => {});
    return next;
  };
}
