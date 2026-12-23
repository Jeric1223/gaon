import { expect, test } from "bun:test";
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
