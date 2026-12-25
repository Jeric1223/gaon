// 실제 claude CLI + 가짜 API(fakeApi.ts)로 체크포인트를 확인한다. claude가 설치돼 있어야 한다.
import { beforeAll, expect, test } from "bun:test";
import type { RewindFilesResult } from "@anthropic-ai/claude-agent-sdk";
import path from "node:path";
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
