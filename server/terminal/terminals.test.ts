import { afterEach, expect, test } from "bun:test";
import { mkdtemp, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pipePty } from "./pipePty";
import { agentCommand, dimension, Terminals } from "./terminals";

// dimension 테스트는 ruri server/terminal.test.ts에서 가져왔다.
// 크기 값은 범위 안 정수가 아니면 기본값으로 바꾼다.
test("1~1000 정수는 그대로 쓴다", () => {
  expect(dimension(80, 120)).toBe(80);
  expect(dimension(1, 120)).toBe(1);
  expect(dimension(1000, 120)).toBe(1000);
});

test("범위 밖이나 정수가 아닌 값은 기본값", () => {
  expect(dimension(0, 120)).toBe(120);
  expect(dimension(1001, 120)).toBe(120);
  expect(dimension(80.5, 120)).toBe(120);
  expect(dimension(Number.NaN, 120)).toBe(120);
  expect(dimension("80; rm -rf /", 120)).toBe(120);
  expect(dimension(undefined, 24)).toBe(24);
});

// 아래는 실제 셸을 띄운다. rc 파일 영향이 없도록 /bin/sh를, bun에서 node-pty가 동작하지 않아 파이프 pty를 쓴다.
let terms: Terminals | undefined;
afterEach(() => terms?.closeAll());

function harness() {
  const out = new Map<string, string>();
  const exits: string[] = [];
  const codes = new Map<string, number | undefined>();
  terms = new Terminals(
    {
      onData: (termId, data) => out.set(termId, (out.get(termId) ?? "") + data),
      onExit: (termId, code) => (exits.push(termId), codes.set(termId, code)),
    },
    "/bin/sh",
    pipePty,
  );
  const waitFor = async (termId: string, text: string) => {
    for (let i = 0; i < 100; i++) {
      if (out.get(termId)?.includes(text)) return;
      await Bun.sleep(50);
    }
    throw new Error(`${termId}에서 "${text}"를 못 받음. 받은 것: ${JSON.stringify(out.get(termId))}`);
  };
  return { terms, out, exits, codes, waitFor };
}

test("워크스페이스 폴더에서 셸이 열리고 입력이 실행된다", async () => {
  const dir = await realpath(await mkdtemp(path.join(tmpdir(), "gaon-term-")));
  const { terms, waitFor } = harness();
  terms.open("t1", "w1", dir, 80, 24);
  terms.write("t1", "pwd; echo GAON_$((1+1))\n");
  await waitFor("t1", "GAON_2");
  await waitFor("t1", dir);
});

test("이미 열린 터미널을 다시 열면 그동안의 출력을 돌려준다", async () => {
  const { terms, waitFor } = harness();
  expect(terms.open("t1", "w1", tmpdir(), 80, 24)).toBe("");
  terms.write("t1", "echo REPLAY_ME\n");
  await waitFor("t1", "REPLAY_ME");
  expect(terms.open("t1", "w1", tmpdir(), 80, 24)).toContain("REPLAY_ME");
});

test("셸이 스스로 끝나면 onExit, 닫아서 끝나면 알리지 않는다", async () => {
  const { terms, exits } = harness();
  terms.open("quit", "w1", tmpdir(), 80, 24);
  terms.open("closed", "w1", tmpdir(), 80, 24);
  terms.write("quit", "exit\n");
  terms.close("closed");
  for (let i = 0; i < 60 && exits.length === 0; i++) await Bun.sleep(50);
  await Bun.sleep(200);
  expect(exits).toEqual(["quit"]);
});

test("워크스페이스를 닫으면 그 워크스페이스의 셸만 끝난다", async () => {
  const { terms, waitFor } = harness();
  terms.open("a", "w1", tmpdir(), 80, 24);
  terms.open("b", "w2", tmpdir(), 80, 24);
  terms.closeWorkspace("w1");
  expect(terms.has("a")).toBe(false);
  terms.write("b", "echo STILL_HERE\n");
  await waitFor("b", "STILL_HERE");
});

test("명령을 주면 셸 대신 그 명령을 돌리고, 끝나면 onExit", async () => {
  const { terms, exits, waitFor } = harness();
  terms.open("agent", "w1", tmpdir(), 80, 24, { file: "/bin/sh", args: ["-c", "echo AGENT_$((2+3))"] });
  await waitFor("agent", "AGENT_5");
  for (let i = 0; i < 60 && exits.length === 0; i++) await Bun.sleep(50);
  expect(exits).toEqual(["agent"]);
});

test("Claude Code 명령: 셸 없이 claude를 띄우고, 세션 기록이 있으면 이어 열고 없으면 그 id로 시작한다. id는 UUID만 받는다", () => {
  const id = "85e633b4-7f4e-4c23-8a5b-f380332dcac2";
  expect(agentCommand()).toEqual({ file: "claude", args: [] });
  expect(agentCommand(id)).toEqual({ file: "claude", args: ["--session-id", id] });
  expect(agentCommand(id, true)).toEqual({ file: "claude", args: ["--resume", id] });
  expect(() => agentCommand("x; rm -rf ~")).toThrow();
  expect(() => agentCommand("../../etc/passwd")).toThrow();
  expect(() => agentCommand("")).toThrow();
});

test("셸이 끝나면 종료 코드를 함께 알린다", async () => {
  const { terms, exits, codes } = harness();
  terms.open("q3", "w1", tmpdir(), 80, 24);
  terms.write("q3", "exit 3\n");
  for (let i = 0; i < 60 && exits.length === 0; i++) await Bun.sleep(50);
  expect(codes.get("q3")).toBe(3);
});
