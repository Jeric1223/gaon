import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile, appendFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { toolDetail } from "../phone/view";
import { parseTranscript, projectDirName, rawClaudeSession } from "./claude";
import { finishSteps, parseRunLog, runParser } from "./runlog";

const at = (s: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, s)).toISOString();
const ms = (s: number) => Date.parse(at(s));
const line = (type: "user" | "assistant", s: number, content: unknown, extra: object = {}) => JSON.stringify({ type, timestamp: at(s), message: { content }, ...extra });
const use = (id: string, name: string, input: object = {}) => ({ type: "tool_use", id, name, input });
const result = (id: string, extra: object = {}) => ({ type: "tool_result", tool_use_id: id, content: "ok", ...extra });

test("겹친 도구는 id로 짝짓고, 한쪽이 없으면 시간을 지어내지 않는다", () => {
  const steps = parseRunLog(
    [
      line("user", 0, "안내\n해 줘"),
      line("assistant", 1, [{ type: "thinking" }, use("a", "Bash", { command: "a" }), use("b", "Bash", { command: "b" })]),
      line("user", 5, [result("b", { is_error: true })]),
      line("user", 9, [result("a")]),
      line("user", 10, [result("orphan")]),
      line("assistant", 11, [use("open", "Read")]),
      line("assistant", 12, [{ type: "text", text: "끝" }], { isSidechain: true }),
      '{"type":"assistant","message":{"content":[{"type":"te',
    ].join("\n"),
    "안내\n",
  );
  expect(steps).toEqual([
    { kind: "user", text: "해 줘", at: ms(0) },
    { kind: "tool", id: "a", name: "Bash", input: { command: "a" }, at: ms(1), end: ms(9), done: true },
    { kind: "tool", id: "b", name: "Bash", input: { command: "b" }, at: ms(1), end: ms(5), done: true, failed: true },
    { kind: "tool", id: "orphan", name: "", orphan: true, end: ms(10), done: true },
    { kind: "tool", id: "open", name: "Read", input: {}, at: ms(11) },
  ]);
});

test("바뀐 파일의 늘고 준 줄은 결과의 패치에서 센다", () => {
  const steps = parseRunLog(
    [
      line("assistant", 1, [use("e", "Edit"), use("w", "Write")]),
      line("user", 2, [result("e")], { toolUseResult: { filePath: "/a", structuredPatch: [{ lines: [" x", "-y", "+z", "+w"] }] } }),
      line("user", 3, [result("w")], { toolUseResult: { type: "create", filePath: "/b", content: "1\n2\n3\n", structuredPatch: [] } }),
    ].join("\n"),
  );
  expect(steps.map((s) => [s.file, s.added, s.removed])).toEqual([["/a", 2, 1], ["/b", 3, 0]]);
});

test("승인 대기는 아는 시각 뒤의 단계에만 붙이고 입력은 줄인다", () => {
  const long = "가".repeat(1000);
  const steps = parseRunLog([line("assistant", 1, [use("old", "Bash", { command: long })]), line("assistant", 20, [use("new", "Bash", { command: long })]), line("user", 30, [result("new")])].join("\n"));
  const wait = { tool: "Bash", input: JSON.stringify({ command: long }), at: ms(21), end: ms(28) };
  const [old, now] = finishSteps(steps, [wait], ms(10));
  expect(old).not.toHaveProperty("waitKnown");
  expect(old).not.toHaveProperty("wait");
  expect(now).toMatchObject({ waitKnown: true, wait: { at: ms(21), end: ms(28) } });
  expect(JSON.stringify(now!.input).length).toBeLessThan(400);
});

test("덧붙은 줄만 이어 읽고, 쓰는 중인 마지막 줄은 다음에 읽는다", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "runlog-"));
  const id = "00000000-0000-0000-0000-000000000000";
  const file = path.join(root, projectDirName("/w"), `${id}.jsonl`);
  await mkdir(path.dirname(file), { recursive: true });
  const first = line("assistant", 1, [use("a", "Bash")]);
  const second = line("user", 2, [result("a")]);
  await writeFile(file, `${first}\n${second.slice(0, 20)}`);
  const parser = runParser();
  const one = (await rawClaudeSession("/w", id, 0, { root }))!;
  parser.feed(one.text);
  expect(parser.steps.map((x) => x.done)).toEqual([undefined]);
  await appendFile(file, `${second.slice(20)}\n`);
  const two = (await rawClaudeSession("/w", id, one.next, { root }))!;
  expect(two.text).toBe(`${second}\n`);
  parser.feed(two.text);
  expect(parser.steps.map((x) => x.done)).toEqual([true]);
  expect((await rawClaudeSession("/w", id, 999_999, { root }))!.from).toBe(0);
  expect(await rawClaudeSession("/w", "../etc", 0, { root })).toBeNull();
  await rm(root, { recursive: true, force: true });
});

test("이어 연 채팅의 지난 대화에도 도구 id와 결과가 남아 펼쳐 물을 수 있다", () => {
  const { items } = parseTranscript([line("assistant", 1, [use("a", "Bash", { command: "ls" })]), line("user", 2, [result("a", { content: "지난 결과" })])].join("\n"));
  expect(toolDetail(items, "a")).toEqual({ name: "Bash", input: { command: "ls" }, output: "지난 결과" });
});
