import { expect, test } from "bun:test";
import { mkdtemp, mkdir, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { listClaudeSessions, parseTranscript, projectDirName, readClaudeSession, searchClaudeSessions } from "./claude";

const line = (o: unknown) => JSON.stringify(o);
const T = [
  line({ type: "session-owner", sessionId: "s" }),
  line({ type: "user", message: { role: "user", content: "[안내]\n첫 질문" } }),
  line({ type: "assistant", message: { role: "assistant", content: [{ type: "thinking", thinking: "..." }, { type: "text", text: "답" }, { type: "tool_use", id: "t1", name: "Bash", input: { command: "ls" } }] } }),
  line({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t1" }] } }),
  line({ type: "user", isMeta: true, message: { role: "user", content: "<command>meta</command>" } }),
  line({ type: "user", isSidechain: true, message: { role: "user", content: "서브에이전트" } }),
  line({ type: "user", message: { role: "user", content: [{ type: "text", text: "두 번째" }] } }),
  "깨진 줄",
].join("\n");

test("projectDirName: Claude Code처럼 영숫자 외 글자를 -로 바꾼다", () => {
  expect(projectDirName("/Users/kim/Desktop/1_개발프로젝트/rocklee")).toBe("-Users-kim-Desktop-1--------rocklee");
});

test("parseTranscript: 사용자 글·응답·도구만 순서대로, 메타·서브에이전트·깨진 줄은 뺀다", () => {
  const t = parseTranscript(T, "[안내]\n");
  expect(t.title).toBe("첫 질문");
  expect(t.items).toEqual([
    { type: "user", text: "첫 질문" },
    { type: "text", text: "답" },
    { type: "tool", id: "t1", name: "Bash", status: "started", input: { command: "ls" } },
    { type: "tool", id: "t1", name: "", status: "completed" },
    { type: "user", text: "두 번째" },
  ]);
});

test("parseTranscript: ai-title·custom-title이 있으면 제목으로 쓰고 custom이 우선", () => {
  expect(parseTranscript([T, line({ type: "ai-title", aiTitle: "AI 제목" })].join("\n")).title).toBe("AI 제목");
  expect(parseTranscript([line({ type: "custom-title", customTitle: "내 제목" }), T, line({ type: "ai-title", aiTitle: "AI" })].join("\n")).title).toBe("내 제목");
});

test("listClaudeSessions·readClaudeSession: 최근 수정순, 대화 없는 파일 제외, 잘못된 id 거부", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "hist-"));
  const dir = path.join(root, projectDirName("/w"));
  await mkdir(dir);
  const a = "11111111-1111-1111-1111-111111111111";
  const b = "22222222-2222-2222-2222-222222222222";
  await writeFile(path.join(dir, `${a}.jsonl`), T);
  await writeFile(path.join(dir, `${b}.jsonl`), line({ type: "user", message: { content: "나중" } }));
  await writeFile(path.join(dir, "33333333-3333-3333-3333-333333333333.jsonl"), line({ type: "session-owner" }));
  await utimes(path.join(dir, `${a}.jsonl`), 1000, 1000);
  const list = await listClaudeSessions("/w", { root });
  expect(list.map((s) => [s.id, s.title])).toEqual([[b, "나중"], [a, "[안내]\n첫 질문".slice(0, 80)]]);
  expect(list[1]!.updatedAt).toBe(1_000_000);
  expect((await readClaudeSession("/w", a, { root }))?.items.length).toBe(5);
  expect(await readClaudeSession("/w", "../x", { root })).toBeNull();
  expect(await listClaudeSessions("/없음", { root })).toEqual([]);
});

test("searchClaudeSessions: 사용자 글·응답 본문에서 대소문자 없이 찾고, 안내문·도구 입력·서브에이전트는 안 본다", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "hist-"));
  const dir = path.join(root, projectDirName("/w"));
  await mkdir(dir);
  const a = "11111111-1111-1111-1111-111111111111";
  const b = "22222222-2222-2222-2222-222222222222";
  const long = "앞".repeat(50) + " Redis 캐시 " + "뒤".repeat(50);
  await writeFile(path.join(dir, `${a}.jsonl`), T);
  await writeFile(path.join(dir, `${b}.jsonl`), [line({ type: "user", message: { content: "질문" } }), line({ type: "assistant", message: { content: [{ type: "text", text: long }] } })].join("\n"));
  await utimes(path.join(dir, `${a}.jsonl`), 1000, 1000);
  const o = { root, strip: "[안내]\n" };
  expect(await searchClaudeSessions("/w", "redis", o)).toEqual([{ id: b, title: "질문", updatedAt: expect.any(Number), snippet: "…" + "앞".repeat(29) + " Redis 캐시 " + "뒤".repeat(26) + "…" }]);
  expect((await searchClaudeSessions("/w", "두 번째", o)).map((h) => [h.id, h.snippet])).toEqual([[a, "두 번째"]]);
  expect(await searchClaudeSessions("/w", "안내", o)).toEqual([]);
  expect(await searchClaudeSessions("/w", "ls", o)).toEqual([]);
  expect(await searchClaudeSessions("/w", "서브에이전트", o)).toEqual([]);
  expect(await searchClaudeSessions("/w", "  ", o)).toEqual([]);
});

test("팩 워크스페이스의 첫 메시지에서는 팩 안내도 떼고 사용자 글만 남긴다", async () => {
  const { MAKER_INSTRUCTION, packInstruction } = await import("../maker/instruction");
  const line = JSON.stringify({ type: "user", message: { content: MAKER_INSTRUCTION + packInstruction(["a", "b"]) + "월세 표 만들어\n\n빈 줄 뒤도 남긴다" } });
  const r = parseTranscript(line, MAKER_INSTRUCTION);
  expect(r.items).toEqual([{ type: "user", text: "월세 표 만들어\n\n빈 줄 뒤도 남긴다" }]);
  expect(r.title).toStartWith("월세 표 만들어");
});

test("parseTranscript: 사용자가 보낸 글에만 uuid를 싣는다(도구 결과·압축 요약·중단 표시·로컬 명령 출력 제외)", () => {
  const user = (uuid: string, content: unknown, extra: object = {}) => line({ type: "user", uuid, message: { role: "user", content }, ...extra });
  const t = parseTranscript(
    [
      user("u-1", "[안내]\n첫 질문"),
      user("result", [{ type: "tool_result", tool_use_id: "t1" }]),
      user("mixed", [{ type: "tool_result", tool_use_id: "t2" }, { type: "text", text: "도구에 붙은 글" }]),
      user("meta", "메타", { isMeta: true }),
      user("sub", "서브", { isSidechain: true }),
      user("summary", "지난 대화 요약", { isCompactSummary: true }),
      user("stopped", [{ type: "text", text: "[Request interrupted by user for tool use]" }]),
      user("local", "<local-command-stdout>Compacted </local-command-stdout>"),
      user("u-2", [{ type: "image" }, { type: "text", text: "그림 설명" }]),
    ].join("\n"),
    "[안내]\n",
  );
  expect(t.items.filter((i) => i.type === "user")).toEqual([
    { type: "user", text: "첫 질문", uuid: "u-1" },
    { type: "user", text: "도구에 붙은 글" },
    { type: "user", text: "지난 대화 요약" },
    { type: "user", text: "[Request interrupted by user for tool use]" },
    { type: "user", text: "<local-command-stdout>Compacted </local-command-stdout>" },
    { type: "user", text: "그림 설명", uuid: "u-2" },
  ]);
});

test("parseTranscript: 첫 메시지의 도구 안내와 팩 안내를 모두 걷어낸다", () => {
  const first = line({ type: "user", message: { role: "user", content: "[안내]\n[도구 안내] a\n- b\n\n[팩 안내] c\n- d\n\n계산기 만들어 줘" } });
  expect(parseTranscript(first, "[안내]\n").items).toEqual([{ type: "user", text: "계산기 만들어 줘" }]);
});
