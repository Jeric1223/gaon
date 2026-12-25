// 테스트와 화면 점검이 실제 gh(사용자의 로그인)를 부르지 못하게, 늘 실패하는 gh를 만든다.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

/** git이 https·ssh 원격(GitHub 등)에 닿지 못하게 한다. 로컬 bare 저장소와 127.0.0.1의 http만 남는다. */
export const LOCAL_GIT = { GIT_ALLOW_PROTOCOL: "file:http" };

export const NO_GH = "테스트에서는 실제 gh를 쓰지 않습니다";

/** dir 안에 가짜 gh를 만들고 PATH 맨 앞에 둘 폴더를 돌려준다. */
export function noGh(dir: string): string {
  const bin = path.join(dir, "nogh");
  mkdirSync(bin, { recursive: true });
  writeFileSync(path.join(bin, "gh"), `#!/bin/sh\n[ -n "$GAON_GH_CALLS" ] && echo "$PWD: $*" >> "$GAON_GH_CALLS"\necho '${NO_GH}' >&2\nexit 97\n`, { mode: 0o755 });
  return bin;
}
