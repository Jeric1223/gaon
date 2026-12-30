import { execFile } from "node:child_process";
import { BRAND } from "../shared/brand";
import type { ErasableSecretStore } from "./db/store";

type Run = (args: string[]) => Promise<string>;

const runSecurity: Run = (args) =>
  new Promise((resolve, reject) => execFile("security", args, (err, out) => (err ? reject(err) : resolve(out))));

/** 개발 모드(`bun run dev`)용 비밀 저장소. macOS 키체인에 저장해 서버를 재시작해도 남는다. */
export function createDevSecretStore(run: Run = runSecurity): ErasableSecretStore {
  const service = `${BRAND.settingsDir}-dev`;
  const find = (name: string) => run(["find-generic-password", "-s", service, "-a", name, "-w"]).then((v) => v.replace(/\n$/, ""), () => undefined);
  return {
    get: find,
    async set(name, v) {
      await run(["add-generic-password", "-U", "-s", service, "-a", name, "-w", v]);
    },
    async delete(name) {
      try {
        await run(["delete-generic-password", "-s", service, "-a", name]);
      } catch (e) {
        // 처음부터 없던 것이면 지운 것과 같다.
        if ((await find(name)) !== undefined) throw e;
      }
    },
  };
}
