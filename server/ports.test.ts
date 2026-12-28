import { expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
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
