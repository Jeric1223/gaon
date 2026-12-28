import { afterEach, expect, test } from "bun:test";
import { access, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { ServerMsg } from "../shared/protocol";
import { Connection } from "./connection";

// 새 Markdown: 웹소켓으로 받은 경로는 워크스페이스 안에서만 만든다. 임시 폴더만 쓴다.
let c: Connection | undefined;
const made: string[] = [];
afterEach(async () => {
  await c?.close();
  await Promise.all(made.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});
const tmp = async (prefix: string) => {
  const d = await realpath(await mkdtemp(path.join(tmpdir(), prefix)));
  made.push(d);
  return d;
};

test("file.create는 안에서만 만들고 밖은 거부 이유를 돌려준다", async () => {
  const dir = await tmp("fc-ws-");
  const outside = await tmp("fc-out-");
  await symlink(outside, path.join(dir, "link"));
  await writeFile(path.join(dir, "keep.md"), "남길 글\n");
  const sent: ServerMsg[] = [];
  c = new Connection((m) => sent.push(m), {
    packs: [],
    secrets: { get: async () => undefined, set: async () => {} },
    harness: { list: () => [], open: () => ({}) as never },
    startGateway: async () => {
      throw new Error("안 씀");
    },
  });
  await c.handle({ type: "workspace.open", dir });
  const create = async (rel: string) => {
    await c!.handle({ type: "file.create", workspaceId: dir, path: rel });
    return sent.filter((m) => m.type === "file.create").at(-1)!;
  };

  for (const rel of ["../x.md", path.join(outside, "x.md"), "link/x.md"]) expect((await create(rel)).error).toBeTruthy();
  await expect(access(path.join(outside, "x.md"))).rejects.toThrow();
  await expect(access(path.join(dir, "..", "x.md"))).rejects.toThrow();

  expect((await create("new.md")).error).toBeUndefined();
  expect(await readFile(path.join(dir, "new.md"), "utf8")).toBe("");
  expect((await create("keep.md")).existed).toBe(true);
  expect(await readFile(path.join(dir, "keep.md"), "utf8")).toBe("남길 글\n");
});
