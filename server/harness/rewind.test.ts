// 실제 claude CLI + 가짜 API(fakeApi.ts)로 체크포인트를 확인한다. claude가 설치돼 있어야 한다.
import { beforeAll, describe, expect, test } from "bun:test";
import type { RewindFilesResult } from "@anthropic-ai/claude-agent-sdk";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import type { RewindView } from "../../shared/protocol";
import { runIsolated } from "./fakeApi";

type Turn = { uuids: string[]; sessionId: string };
type Saved = { label: string; uuid?: string }[];
type Rewound = { preview: RewindFilesResult; before: Record<string, string>; done: RewindFilesResult; after: Record<string, string> };
type Run = { cwd: string; t1: Turn; t2: Turn; t3: Turn; f1: Turn; saved: Saved; resumed: Saved; forked: Saved; rewoundFork: Rewound; rewoundResume: Rewound; rewoundFresh: Rewound };

let run: Run;
beforeAll(async () => {
  run = await runIsolated<Run>(path.join(import.meta.dirname, "rewind.fixture.ts"));
}, 120_000);

const pair = (label: string, t: Turn) => ({ label, uuid: t.uuids[0]! });
const names = (r: Rewound) => r.preview.filesChanged!.map((f) => path.relative(run.cwd, f)).sort();

test("새 세션: 턴마다 checkpoint uuid가 하나씩 오고, 기록의 내 메시지 uuid와 같다(도구 결과 줄은 없다)", () => {
  expect([run.t1.uuids.length, run.t2.uuids.length]).toEqual([1, 1]);
  expect(run.t1.uuids[0]).not.toBe(run.t2.uuids[0]);
  expect(run.saved).toEqual([pair("t1", run.t1), pair("t2", run.t2)]);
});

test("이어 연 세션: 지난 메시지는 기록에서, 새 메시지는 스트림에서 uuid를 얻는다(지난 것을 다시 보내지 않는다)", () => {
  expect(run.t3.uuids).toHaveLength(1);
  expect(run.t3.sessionId).toBe(run.t1.sessionId);
  expect(run.resumed).toEqual([pair("t1", run.t1), pair("t2", run.t2), pair("t3", run.t3)]);
});

test("갈라 연 채팅: 갈라지기 전 메시지의 uuid가 그대로다", () => {
  expect(run.f1.sessionId).not.toBe(run.t1.sessionId);
  expect(run.forked).toEqual([pair("t1", run.t1), pair("t2", run.t2), pair("t3", run.t3), pair("f1", run.f1)]);
});

test("갈라 연 채팅: 갈라지기 전 메시지 전으로 되돌린다", () => {
  expect(run.rewoundFork.preview.canRewind).toBe(true);
  expect(names(run.rewoundFork)).toEqual(["c.txt", "d.txt"]);
  expect(run.rewoundFork.after).toEqual({ "a.txt": "v2\n", "b.txt": "new\n" });
});

test("이어 연 세션: dryRun은 파일을 두고, 실행하면 고친 파일은 돌아가고 새 파일은 지워진다", () => {
  const r = run.rewoundResume;
  expect(r.preview.canRewind).toBe(true);
  expect(names(r)).toEqual(["a.txt", "b.txt"]);
  expect(r.before).toEqual(run.rewoundFork.after);
  expect(r.done.canRewind).toBe(true);
  expect(r.after).toEqual({ "a.txt": "v1\n" });
});

test("갈라 연 직후(첫 턴 전)에도 갈라지기 전 메시지 전으로 되돌린다", () => {
  expect(run.rewoundFresh.preview.canRewind).toBe(true);
  expect(run.rewoundFresh.after).toEqual({ "a.txt": "v0\n" });
});

// ── 여기부터는 chat.rewind(Connection)를 거친다.
type Step = { view: RewindView; files: Record<string, string> };
type Sent = { uuid?: string; sessionId: string; kinds: string[] };
type Wire = Record<"t1" | "t2" | "t3" | "compact" | "forkTurn" | "p1" | "command", Sent> &
  Record<"preview" | "applied" | "unknown" | "beforeCompact" | "afterCompactApplied" | "forkPreview" | "forkApplied" | "noCheckpoint" | "commandUndo" | "commandApplied", Step> & { forkUuids: string[] } &
  Record<"hardLink" | "symLink" | "readOnly" | "allSkipped" | "noBackup", Step> &
  Record<"staleChanged" | "staleDeleted", { error?: string; view?: { kind: string; text?: string }; viewError?: string; files: Record<string, string> }>;

describe("chat.rewind", () => {
  let wire: Wire;
  beforeAll(async () => {
    wire = await runIsolated<Wire>(path.join(import.meta.dirname, "rewind.connection.fixture.ts"));
  }, 120_000);

  test("미리보기는 파일 목록과 줄 수만 주고 파일을 두며, 확인하면 되돌린다", () => {
    expect(wire.preview.view).toEqual({ state: "preview", files: ["a.txt", "b.txt"], insertions: 1, deletions: 2 });
    expect(wire.preview.files).toEqual({ "a.txt": "v2\n", "b.txt": "new\n" });
    expect(wire.applied).toEqual({ view: { state: "done", skipped: 0 }, files: { "a.txt": "v1\n" } });
  });

  test("되돌린 뒤 옛 내용 기준의 저장은 거부돼 되돌린 내용이 남고, 지워진 파일은 다시 생기지 않는다", () => {
    expect(wire.staleChanged.error).toContain("다른 곳에서 바뀌었습니다");
    expect(wire.staleChanged.view).toMatchObject({ kind: "text", text: "v1\n" });
    expect(wire.staleDeleted.error).toBeDefined();
    expect(wire.staleDeleted.viewError).toContain("파일이 없습니다");
    expect(wire.staleDeleted.files).toEqual({ "a.txt": "v1\n" });
  });

  test("체크포인트에 없는 id는 이유를 알리고 파일을 두며, 그 뒤에도 대화가 이어진다", () => {
    expect(wire.unknown.view).toMatchObject({ state: "error", message: expect.stringContaining("체크포인트가 없어") });
    expect(wire.unknown.files).toEqual(wire.applied.files);
    expect(wire.t3.kinds).toContain("done");
    expect(wire.t3.sessionId).toBe(wire.t1.sessionId);
  });

  test("/compact 앞의 메시지 전으로도 되돌린다. /compact 글에는 되돌릴 id가 없다", () => {
    expect(wire.compact.uuid).toBeUndefined();
    expect(wire.beforeCompact.view).toMatchObject({ state: "preview", files: ["a.txt", "c.txt"] });
    expect(wire.afterCompactApplied).toEqual({ view: { state: "done", skipped: 0 }, files: { "a.txt": "v0\n" } });
  });

  test("갈라 연 채팅은 첫 턴 전에도 갈라지기 전 메시지 전으로 되돌리고, 이어서 보낼 수 있다", () => {
    expect(wire.forkUuids).toEqual([wire.p1.uuid!]);
    expect(wire.forkPreview.view).toMatchObject({ state: "preview", files: ["a.txt"] });
    expect(wire.forkPreview.files["a.txt"]).toBe("p1\n");
    expect(wire.forkApplied.files["a.txt"]).toBe("v0\n");
    expect(wire.forkTurn.kinds).toContain("done");
    expect(wire.forkTurn.sessionId).not.toBe(wire.p1.sessionId);
  });

  test("사용자 정의 슬래시 명령으로 보낸 글도 되돌릴 id가 있고 그 턴을 무른다", () => {
    expect(wire.command.uuid).toBeDefined();
    expect(wire.commandUndo.files["m.txt"]).toBe("cmd\n");
    expect(wire.commandApplied.view).toEqual({ state: "done", skipped: 0 });
    expect(wire.commandApplied.files["m.txt"]).toBeUndefined();
  });

  test.each([
    ["하드 링크", "hardLink", "h"],
    ["심볼릭 링크", "symLink", "s"],
    ["읽기 전용(CLI의 skippedLinks에는 세지 않는다)", "readOnly", "r"],
  ] as const)("건너뛴 파일을 이름으로 알리고 나머지는 되돌린다: %s", (_name, key, prefix) => {
    expect(wire[key].view).toEqual({ state: "done", skipped: 1, files: [`${prefix}1.txt`] });
    expect(wire[key].files[`${prefix}2.txt`]).toBe("old\n");
  });

  test("전부 건너뛰면 되돌린 것이 없다고 알린다", () => {
    expect(wire.allSkipped.view).toEqual({ state: "done", skipped: 1, files: ["o1.txt"], none: true });
    expect(wire.allSkipped.files["o1.txt"]).toBe("new\n");
  });

  test("백업이 없어 하나도 되돌리지 못하면 완료가 아니라 이유를 알린다", () => {
    expect(wire.noBackup.view).toMatchObject({ state: "error", message: expect.stringContaining("하나도 되돌리지 못했습니다") });
    expect(wire.noBackup.files["g1.txt"]).toBe("new\n");
  });

  test("체크포인트 없이 진행한 대화는 이유를 알리고 파일을 둔다", () => {
    expect(wire.noCheckpoint.view).toMatchObject({ state: "error", message: expect.stringContaining("체크포인트") });
    expect(wire.noCheckpoint.files["n.txt"]).toBe("nocp\n");
  });
});

// ── 임시 폴더에서 파일 수정·새 파일·여러 턴(chat.rewind). 내용은 바이트(base64)로 비교한다.
type Snap = { bytes: Record<string, string>; marks: Record<string, string> };
type Undo = { before: Snap; preview: RewindView; afterPreview: Snap; done: RewindView; after: Snap };
type Turns = { root: string; home: string; config: string; sessionId: string; projects: string[]; backups: string[]; one: Undo & { start: Snap }; s0: Snap; s1: Snap; s2: Snap; s3: Snap; s4: Snap; toThird: Undo; toFirst: Undo };

describe("여러 턴의 되돌리기", () => {
  let turns: Turns;
  beforeAll(async () => {
    turns = await runIsolated<Turns>(path.join(import.meta.dirname, "rewind.turns.fixture.ts"));
  }, 120_000);

  const b64 = (files: Record<string, string | number[]>) => Object.fromEntries(Object.entries(files).map(([n, v]) => [n, Buffer.from(v as string).toString("base64")]));
  const initial = () =>
    b64({ "a.txt": "\uFEFF머리\r\nalpha\r\n끝줄(줄바꿈 없음)", "b.txt": "bee\n", "sub/c.txt": "\tsee  \n\n", "untouched.bin": [0, 255, 13, 10, 128, 0] });
  const a = (word: string) => `\uFEFF머리\r\n${word}\r\n끝줄(줄바꿈 없음)`;
  /** 두 상태 사이에서 생기거나 없어지거나 내용이 달라진 파일. */
  const differ = (x: Snap, y: Snap) => [...new Set([...Object.keys(x.bytes), ...Object.keys(y.bytes)])].filter((n) => x.bytes[n] !== y.bytes[n]).sort();
  const listed = (v: RewindView) => (v.state === "preview" ? [...v.files].sort() : v);

  test("수정: 있던 파일을 고친 턴을 되돌리면 바이트까지 원래 내용이다", () => {
    const { start, before, after, done } = turns.one;
    expect(start.bytes).toEqual(initial());
    expect(before.bytes["sub/c.txt"]).toBe(b64({ x: "changed\n" }).x!);
    expect(done).toEqual({ state: "done", skipped: 0 });
    expect(after.bytes).toEqual(initial());
  });

  test("턴마다 실제로 파일이 바뀌었다(수정·새 파일·같은 파일 거듭 고치기·한 턴에 섞기)", () => {
    expect(turns.s0.bytes).toEqual(initial());
    expect(differ(turns.s0, turns.s1)).toEqual(["a.txt"]);
    expect(differ(turns.s1, turns.s2)).toEqual(["b.txt", "deep/dir/n.txt", "new.txt"]);
    expect(differ(turns.s2, turns.s3)).toEqual(["a.txt", "new.txt"]);
    expect(differ(turns.s3, turns.s4)).toEqual(["a.txt", "t4.txt"]);
    expect(turns.s4.bytes).toEqual({ ...initial(), ...b64({ "a.txt": a("four"), "b.txt": "two\n", "new.txt": "newer\n", "deep/dir/n.txt": "deep\n", "t4.txt": "four\n" }) });
  });

  test("중간 메시지로 되돌리면 그 직전 상태가 되고, 앞 턴의 변경은 남는다", () => {
    expect(turns.toThird.done).toEqual({ state: "done", skipped: 0 });
    expect(turns.toThird.after.bytes).toEqual(turns.s2.bytes);
    expect(turns.toThird.after.bytes).toEqual({ ...initial(), ...b64({ "a.txt": a("one"), "b.txt": "two\n", "new.txt": "new\n", "deep/dir/n.txt": "deep\n" }) });
  });

  test("이어서 첫 메시지로 되돌리면 처음 상태다: 새 파일은 없어지고 관계없는 파일은 그대로다", () => {
    expect(turns.toFirst.done).toEqual({ state: "done", skipped: 0 });
    expect(turns.toFirst.after.bytes).toEqual(initial());
    for (const name of ["new.txt", "deep/dir/n.txt", "t4.txt"]) expect(turns.toFirst.after.bytes[name]).toBeUndefined();
    // 관계없는 파일은 내용만이 아니라 다시 쓰이지도 않았다.
    for (const name of ["sub/c.txt", "untouched.bin"]) expect(turns.toFirst.after.marks[name]).toBe(turns.s0.marks[name]!);
  });

  test("미리보기(dryRun)는 파일을 바꾸지 않고, 알려 준 목록이 실제로 바뀐 파일과 같다", () => {
    for (const r of [turns.one, turns.toThird, turns.toFirst]) {
      expect(r.afterPreview).toEqual(r.before);
      expect(listed(r.preview)).toEqual(differ(r.before, r.after));
    }
    expect(listed(turns.toThird.preview)).toEqual(["a.txt", "new.txt", "t4.txt"]);
    expect(listed(turns.toFirst.preview)).toEqual(["a.txt", "b.txt", "deep/dir/n.txt", "new.txt"]);
  });

  test("임시 폴더 안에서만 돌고(실제 ~/.claude에 흔적 없음), 끝나면 치운다", () => {
    expect(turns.home).toBe(turns.root);
    expect(turns.config).toBe(path.join(turns.root, ".claude"));
    expect(turns.backups.length).toBeGreaterThan(0);
    expect(turns.root).not.toBe(homedir());
    expect(existsSync(path.join(homedir(), ".claude", "file-history", turns.sessionId))).toBe(false);
    const project = path.join(turns.root, "work").replace(/[^A-Za-z0-9]/g, "-");
    // 기록 폴더는 임시 설정 폴더에 생겼고, 실제 설정 폴더에는 없다.
    expect(turns.projects).toContain(project);
    expect(existsSync(path.join(homedir(), ".claude", "projects", project))).toBe(false);
    expect(existsSync(turns.root)).toBe(false);
  });
});
