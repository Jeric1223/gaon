import { expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { listPorts } from "./ports";

test("폴더 안에서 열린 포트만 알려 준다", async () => {
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() });
  try {
    expect(await listPorts(process.cwd())).toContain(server.port!);
    expect(await listPorts("/nonexistent-workspace")).toEqual([]);
  } finally {
    server.stop(true);
  }
});

test("로케일이 없어도(설치한 앱) 한글 폴더의 포트를 알려 준다", async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "gaon-포트-")));
  const code = 'console.log(Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() }).port)';
  const child = Bun.spawn([process.execPath, "-e", code], { cwd: dir, stdout: "pipe" });
  const saved = process.env.LC_ALL;
  process.env.LC_ALL = "C";
  try {
    const { value } = await child.stdout.getReader().read();
    expect(await listPorts(dir)).toEqual([Number(new TextDecoder().decode(value))]);
  } finally {
    if (saved === undefined) delete process.env.LC_ALL;
    else process.env.LC_ALL = saved;
    child.kill();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("lsof가 그사이 끝난 프로세스 때문에 종료 코드 1을 줘도 읽은 포트는 알려 준다", async () => {
  const bin = mkdtempSync(join(tmpdir(), "gaon-lsof-"));
  const script = `#!/bin/sh
case "$*" in
  *cwd*) printf 'p1\\nn/work\\n' ;;
  *) printf 'p1\\nn127.0.0.1:4321\\np2\\nn127.0.0.1:4322\\n' ;;
esac
exit 1
`;
  writeFileSync(join(bin, "lsof"), script, { mode: 0o755 });
  const saved = process.env.PATH;
  process.env.PATH = `${bin}:${saved}`;
  try {
    expect(await listPorts("/work")).toEqual([4321]);
  } finally {
    process.env.PATH = saved;
    rmSync(bin, { recursive: true, force: true });
  }
});
