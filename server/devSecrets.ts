import { execFile } from "node:child_process";
import { BRAND } from "../shared/brand";
import type { SecretStore } from "./gateway/gateway";

type Run = (args: string[]) => Promise<string>;

const runSecurity: Run = (args) =>
  new Promise((resolve, reject) => execFile("security", args, (err, out) => (err ? reject(err) : resolve(out))));

/** 개발 모드(`bun run dev`)용 비밀 저장소. macOS 키체인에 저장해 서버를 재시작해도 남는다. */
export function createDevSecretStore(run: Run = runSecurity): SecretStore {
  const service = `${BRAND.settingsDir}-dev`;
  return {
    async get(name) {
      try {
        return (await run(["find-generic-password", "-s", service, "-a", name, "-w"])).replace(/\n$/, "");
      } catch {
        return undefined;
      }
    },
    async set(name, v) {
      await run(["add-generic-password", "-U", "-s", service, "-a", name, "-w", v]);
    },
  };
}
