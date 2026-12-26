// chat.rewind의 안전 조건. 시점을 정확히 잡으려고 가짜 세션을 쓴다(실제 체크포인트는 harness/rewind.test.ts).
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { ChatEvent, RewindView, ServerMsg } from "../shared/protocol";
import { Connection, type ConnectionDeps } from "./connection";

const U = "11111111-1111-4111-8111-111111111111";
const V = "22222222-2222-4222-8222-222222222222";

let tmp: string;
let opened: Connection[] = [];
beforeEach(async () => {
  tmp = await realpath(await mkdtemp(path.join(tmpdir(), "rw-")));
});
afterEach(async () => {
  for (const c of opened.splice(0)) await c.close();
  await rm(tmp, { recursive: true, force: true });
});

const gate = () => {
  let release = () => {};
  const wait = new Promise<void>((r) => (release = r));
  return { wait, release };
};

/** 보낸 글이 "hold"면 release까지 응답 중이다. rewind 호출은 calls에 남는다. */
type Applied = () => Promise<{ canRewind: boolean; error?: string; skippedLinks?: number }>;
function setup(o: { files?: string[]; canRewind?: boolean; rewindGate?: Promise<void>; noRewind?: boolean; deps?: Partial<ConnectionDeps>; applied?: Applied; after?: () => Promise<string[]> } = {}) {
  const sent: ServerMsg[] = [];
  const calls: boolean[] = [];
  const turn = gate();
  let restored = false;
  const c = new Connection((m) => sent.push(m), {
    packs: [],
    secrets: { get: async () => undefined, set: async () => {} },
    startGateway: async () => {
      throw new Error("unused");
    },
    harness: {
      list: () => [],
      open: () => ({
        async *send(text): AsyncGenerator<ChatEvent> {
          if (text.endsWith("hold")) await turn.wait;
          yield { type: "done" };
        },
        interrupt: async () => {},
        close: async () => {},
        ...(o.noRewind
          ? {}
          : {
              rewind: async (_uuid: string, dryRun: boolean) => {
                calls.push(dryRun);
                await o.rewindGate;
                if (!dryRun) {
                  restored = true;
                  if (o.applied) return o.applied();
                }
                // 실제 CLI처럼 실행한 뒤의 미리보기에는 남은 파일만 있다.
                if (dryRun && restored) return { canRewind: true, filesChanged: o.after ? await o.after() : [] };
                return o.canRewind === false
                  ? { canRewind: false, error: "No file checkpoint found for this message." }
                  : { canRewind: true, filesChanged: o.files ?? [], insertions: 1, deletions: 2 };
              },
            }),
      }),
    },
    ...o.deps,
  });
  opened.push(c);
  return { c, sent, calls, release: turn.release };
}

async function open(c: Connection, name = "ws", ...chats: string[]) {
  const dir = path.join(tmp, name);
  await mkdir(dir, { recursive: true });
  await c.handle({ type: "workspace.open", dir });
  for (const chatId of chats.length ? chats : ["main"]) await c.handle({ type: "chat.open", harness: "claude", workspaceId: dir, chatId });
  return dir;
}
const rewind = async (c: Connection, sent: ServerMsg[], dir: string, apply = false, uuid = U, chatId = "main"): Promise<RewindView> => {
  await c.handle({ type: "chat.rewind", workspaceId: dir, chatId, uuid, ...(apply ? { apply: true as const } : {}) });
  return sent.flatMap((m) => (m.type === "chat.rewind" ? [m.result] : [])).at(-1)!;
};
const message = (r: RewindView) => (r.state === "error" ? r.message : r.state);

test("미리보기 없이 apply를 보내면 실행하지 않고 미리보기를 준다. 확인해야 실행한다", async () => {
  const dir = path.join(tmp, "ws");
  const t = setup({ files: [path.join(dir, "a.txt"), "/elsewhere/b.txt"] });
  await open(t.c);
  const preview = { state: "preview" as const, files: ["a.txt", "/elsewhere/b.txt"], insertions: 1, deletions: 2 };
  expect(await rewind(t.c, t.sent, dir, true)).toEqual(preview);
  expect(t.calls).toEqual([true]);
  expect(await rewind(t.c, t.sent, dir, true)).toEqual({ state: "done", skipped: 0 });
  // 마지막 true는 실행 뒤 남은 파일 확인.
  expect(t.calls).toEqual([true, true, false, true]);
  // 한 번 확인은 한 번만 쓴다.
  expect((await rewind(t.c, t.sent, dir, true)).state).toBe("preview");
});

test("다른 메시지를 미리 본 것으로는 실행하지 않고, 그사이 파일이 바뀌면 다시 보여 준다", async () => {
  const dir = path.join(tmp, "ws");
  const file = path.join(dir, "a.txt");
  const t = setup({ files: [file] });
  await open(t.c);
  await rewind(t.c, t.sent, dir);
  expect((await rewind(t.c, t.sent, dir, true, V)).state).toBe("preview");
  await rewind(t.c, t.sent, dir);
  await writeFile(file, "그사이 고침");
  expect(await rewind(t.c, t.sent, dir, true)).toMatchObject({ state: "preview", changed: true });
  expect(t.calls).not.toContain(false);
  expect((await rewind(t.c, t.sent, dir, true)).state).toBe("done");
});

test("미리 본 뒤에 보낸 턴이 있으면 다시 확인받는다", async () => {
  const t = setup();
  const dir = await open(t.c);
  await rewind(t.c, t.sent, dir);
  await t.c.handle({ type: "chat.send", workspaceId: dir, text: "다음" });
  expect((await rewind(t.c, t.sent, dir, true)).state).toBe("preview");
  expect(t.calls).not.toContain(false);
});

test("이 채팅이나 같은 폴더의 다른 채팅이 응답 중이면 막고, 끝나면 된다", async () => {
  const t = setup();
  const dir = await open(t.c, "ws", "main", "c2");
  const running = t.c.handle({ type: "chat.send", workspaceId: dir, chatId: "c2", text: "hold" });
  await Bun.sleep(10);
  expect(message(await rewind(t.c, t.sent, dir, false, U, "c2"))).toContain("응답이 끝난 뒤");
  expect(message(await rewind(t.c, t.sent, dir))).toContain("다른 채팅이 응답 중");
  expect(t.calls).toEqual([]);
  t.release();
  await running;
  expect((await rewind(t.c, t.sent, dir)).state).toBe("preview");
});

test("다른 창(연결)에서 상위·하위 폴더를 연 채팅이 응답 중이어도 막는다. 상관없는 폴더는 막지 않는다", async () => {
  const a = setup();
  const b = setup();
  const dir = await open(a.c, "ws");
  const sub = await open(b.c, "ws/sub");
  const running = b.c.handle({ type: "chat.send", workspaceId: sub, text: "hold" });
  await Bun.sleep(10);
  expect(message(await rewind(a.c, a.sent, dir))).toContain("다른 채팅이 응답 중");
  const other = await open(a.c, "ws-other");
  expect((await rewind(a.c, a.sent, other)).state).toBe("preview");
  b.release();
  await running;
});

test("바뀔 파일이 응답 중인 다른 폴더에 있으면 실행하지 않는다", async () => {
  const a = setup({ files: [path.join(tmp, "other", "x.txt")] });
  const b = setup();
  const dir = await open(a.c, "ws");
  const other = await open(b.c, "other");
  const running = b.c.handle({ type: "chat.send", workspaceId: other, text: "hold" });
  await Bun.sleep(10);
  expect(message(await rewind(a.c, a.sent, dir))).toContain("다른 채팅의 폴더");
  b.release();
  await running;
});

test("되돌리는 동안 같은 폴더의 전송은 시작하지 않고 그 채팅의 실패로 알린다", async () => {
  const held = gate();
  const t = setup({ rewindGate: held.wait });
  const dir = await open(t.c, "ws", "main", "c2");
  const rewinding = rewind(t.c, t.sent, dir);
  await Bun.sleep(10);
  await t.c.handle({ type: "chat.send", workspaceId: dir, chatId: "c2", text: "끼어들기" });
  expect(t.sent.flatMap((m) => (m.type === "chat.event" && m.chatId === "c2" ? [m.event] : []))).toEqual([expect.objectContaining({ type: "error", kind: "failed" })]);
  held.release();
  expect((await rewinding).state).toBe("preview");
});

test("같은 폴더에서 목표가 진행 중이면(비서 판단 중) 막는다", async () => {
  const t = setup({ deps: { judge: () => new Promise(() => {}) } });
  const dir = await open(t.c, "ws", "main", "c2");
  await t.c.handle({ type: "goal.start", workspaceId: dir, chatId: "c2", text: "목표" });
  expect(message(await rewind(t.c, t.sent, dir))).toContain("목표가 진행 중");
  expect(t.calls).toEqual([]);
});

test("체크포인트가 없으면 이유를 알리고 실행하지 않는다", async () => {
  const t = setup({ canRewind: false });
  const dir = await open(t.c);
  await rewind(t.c, t.sent, dir);
  expect(message(await rewind(t.c, t.sent, dir, true))).toContain("체크포인트가 없어");
  expect(t.calls).not.toContain(false);
});

test("되돌릴 수 없는 세션은 이유를 알린다: 일반 채팅, 다른 하네스", async () => {
  const chatDir = path.join(tmp, "chats");
  const t = setup({ noRewind: true, deps: { chatDir } });
  const dir = await open(t.c);
  expect(message(await rewind(t.c, t.sent, dir))).toContain("Claude 채팅에서만");
  await open(t.c, "chats");
  expect(message(await rewind(t.c, t.sent, chatDir))).toContain("파일을 고치지 않는 채팅");
});

test("폰에서 온 요청과 형식이 아닌 id는 거부한다", async () => {
  const t = setup();
  const dir = await open(t.c);
  await t.c.handle({ type: "chat.rewind", workspaceId: dir, chatId: "main", uuid: U }, "phone");
  await t.c.handle({ type: "chat.rewind", workspaceId: dir, chatId: "main", uuid: "../x" });
  expect(t.sent.flatMap((m) => (m.type === "error" ? [m.message] : []))).toEqual(["파일 되돌리기는 맥에서만 할 수 있습니다", "메시지 id 형식이 아닙니다"]);
  expect(t.calls).toEqual([]);
});

/** 미리 보고 확인까지 한 결과. */
async function applied(o: Parameters<typeof setup>[0]) {
  const dir = path.join(tmp, "ws");
  const t = setup({ files: [path.join(dir, "a.txt"), path.join(dir, "b.txt")], ...o });
  await open(t.c);
  await rewind(t.c, t.sent, dir);
  return rewind(t.c, t.sent, dir, true);
}

test("건너뛴 파일: CLI가 세지 않아도 남은 파일을 이름과 함께 알린다", async () => {
  const left = async () => [path.join(tmp, "ws", "a.txt")];
  expect(await applied({ after: left })).toEqual({ state: "done", skipped: 1, files: ["a.txt"] });
});

test("건너뛴 파일: 하나도 되돌리지 못했으면 그렇게 알린다", async () => {
  const left = async () => ["a.txt", "b.txt"].map((f) => path.join(tmp, "ws", f));
  expect(await applied({ after: left, applied: async () => ({ canRewind: true, skippedLinks: 2 }) })).toEqual({ state: "done", skipped: 2, files: ["a.txt", "b.txt"], none: true });
});

test("건너뛴 파일: 남은 파일을 확인하지 못해도 CLI가 센 수와 확인 실패를 알린다", async () => {
  const broken = async (): Promise<string[]> => {
    throw new Error("Query closed");
  };
  expect(await applied({ after: broken, applied: async () => ({ canRewind: true, skippedLinks: 1 }) })).toEqual({ state: "done", skipped: 1, unchecked: true });
});

test("실행 단계의 canRewind false와 예외는 완료가 아니라 이유로 알린다", async () => {
  expect(await applied({ applied: async () => ({ canRewind: false, error: "boom" }) })).toEqual({ state: "error", message: "되돌릴 수 없습니다: boom" });
  const thrown = async (): Promise<never> => {
    throw new Error("No files were restored: 1 file failed");
  };
  expect(message(await applied({ applied: thrown }))).toContain("하나도 되돌리지 못했습니다");
});

test("터미널로 보는 중(채팅이 닫힌 상태)에는 되돌리지 않고 이유를 알린다", async () => {
  const t = setup({
    deps: {
      spawnPty: () => {
        let exit = (_e: { exitCode?: number }) => {};
        return { onData: () => {}, onExit: (cb) => (exit = cb), write: () => {}, resize: () => {}, kill: () => exit({}) };
      },
    },
  });
  const dir = await open(t.c);
  await t.c.handle({ type: "term.open", termId: "chat-1", workspaceId: dir, cols: 80, rows: 24, agent: { session: U, chat: { chatId: "main" } } });
  expect(message(await rewind(t.c, t.sent, dir))).toContain("터미널로 보는 중");
  expect(t.calls).toEqual([]);
});
