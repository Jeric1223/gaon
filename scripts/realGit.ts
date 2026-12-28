import { execFileSync } from "node:child_process";
import path from "node:path";

/**
 * 진짜 git이 든 폴더. macOS의 /usr/bin/git은 부를 때마다 이것을 찾아 넘기느라 두 배 넘게 느리다. 찾지 못하면 빈 목록.
 * git은 제 위치로 템플릿과 보조 명령을 찾으므로 링크를 만들지 않고 폴더째 PATH에 둔다.
 */
export function realGitDir(): string[] {
  if (process.platform !== "darwin") return [];
  try {
    return [path.dirname(execFileSync("/usr/bin/xcrun", ["-f", "git"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim())];
  } catch {
    return [];
  }
}
