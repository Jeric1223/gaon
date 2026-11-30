import { execFileSync } from "node:child_process";

const MARK = "__GAON_PATH__";

const runLoginShell = (): string =>
  execFileSync(process.env.SHELL || "/bin/zsh", ["-ilc", `printf '%s' "${MARK}\${PATH}${MARK}"`], { encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "ignore"] });

/**
 * Finder·Dock으로 연 앱은 터미널의 PATH(nvm, homebrew 등)를 물려받지 못해 팩의 `npx` MCP를 띄울 때 spawn ENOENT가 난다.
 * 로그인 셸의 PATH 중 없는 항목을 뒤에 붙인다. 셸이 실패하면 그대로 둔다.
 */
export function applyLoginPath(env: NodeJS.ProcessEnv = process.env, run: () => string = runLoginShell): void {
  let login: string | undefined;
  try {
    login = run().split(MARK)[1];
  } catch {
    return;
  }
  if (!login) return;
  const have = (env.PATH ?? "").split(":").filter(Boolean);
  const extra = login.split(":").filter((p) => p && !have.includes(p));
  env.PATH = [...have, ...extra].join(":");
}
