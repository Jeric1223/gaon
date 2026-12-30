import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ErasableSecretStore } from "../server/db/store";

interface Deps {
  encrypt(s: string): Buffer;
  decrypt(b: Buffer): string;
  /** 암호문(base64)만 담기는 JSON 파일 */
  file: string;
}

/** OS 키체인으로 암호화한 값을 파일에 저장한다. Electron에서는 safeStorage를 주입한다. */
export function createKeychainSecretStore(deps: Deps): ErasableSecretStore {
  const load = async (): Promise<Record<string, string>> => {
    try {
      return JSON.parse(await readFile(deps.file, "utf8")) as Record<string, string>;
    } catch {
      return {};
    }
  };
  const save = async (all: Record<string, string>): Promise<void> => {
    await mkdir(path.dirname(deps.file), { recursive: true });
    const tmp = `${deps.file}.tmp`;
    await writeFile(tmp, JSON.stringify(all), { mode: 0o600 });
    await rename(tmp, deps.file);
  };
  return {
    async get(name) {
      const b64 = (await load())[name];
      if (b64 === undefined) return undefined;
      try {
        return deps.decrypt(Buffer.from(b64, "base64"));
      } catch {
        return undefined;
      }
    },
    async set(name, v) {
      const all = await load();
      all[name] = deps.encrypt(v).toString("base64");
      await save(all);
    },
    async delete(name) {
      const all = await load();
      if (!(name in all)) return;
      delete all[name];
      await save(all);
    },
  };
}
