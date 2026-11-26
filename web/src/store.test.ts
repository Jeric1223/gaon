import { expect, test } from "bun:test";
import type { ServerMsg } from "../../shared/protocol";
import { initialState, reduce } from "./store";

const apply = (msgs: ServerMsg[]) => msgs.reduce(reduce, initialState());

test("스트리밍 텍스트 청크는 마지막 어시스턴트 메시지에 누적된다", () => {
  const s = apply([
    { type: "chat.event", event: { type: "text", text: "안" } },
    { type: "chat.event", event: { type: "text", text: "녕" } },
  ]);
  expect(s.messages).toEqual([{ role: "assistant", text: "안녕" }]);
});

test("사용자 메시지 뒤의 청크는 새 어시스턴트 메시지로 시작한다", () => {
  let s = apply([{ type: "chat.event", event: { type: "text", text: "a" } }]);
  s = { ...s, messages: [...s.messages, { role: "user", text: "q" }] };
  s = reduce(s, { type: "chat.event", event: { type: "text", text: "b" } });
  expect(s.messages.map((m) => m.text)).toEqual(["a", "q", "b"]);
});

test("done 이벤트는 응답 중 상태를 끝낸다", () => {
  const s = apply([
    { type: "chat.event", event: { type: "text", text: "a" } },
    { type: "chat.event", event: { type: "done" } },
  ]);
  expect(s.streaming).toBe(false);
});

test("권한 요청은 쌓이고 응답 후 제거된다", () => {
  let s = apply([
    { type: "permission.request", id: "1", tool: "Bash" },
    { type: "permission.request", id: "2", tool: "Edit" },
  ]);
  expect(s.pendingPermissions.map((p) => p.id)).toEqual(["1", "2"]);
  s = reduce(s, { type: "local.permission.answered", id: "1" });
  expect(s.pendingPermissions.map((p) => p.id)).toEqual(["2"]);
});

test("needs-login 이벤트는 로그인 안내 상태로 바뀐다", () => {
  const s = apply([{ type: "chat.event", event: { type: "error", kind: "needs-login", message: "claude login" } }]);
  expect(s.notice).toEqual({ kind: "needs-login", message: "claude login" });
  expect(s.streaming).toBe(false);
});

test("refused 이벤트는 안내 상태이며 대화 메시지로 섞이지 않는다", () => {
  const s = apply([{ type: "chat.event", event: { type: "error", kind: "refused", message: ".mcp.json: 노출" } }]);
  expect(s.notice?.kind).toBe("refused");
  expect(s.messages).toEqual([]);
});

test("chat.ready는 세션 열림과 안내 해제", () => {
  const s = apply([
    { type: "chat.event", event: { type: "error", kind: "failed", message: "x" } },
    { type: "chat.ready" },
  ]);
  expect(s.chatReady).toBe(true);
  expect(s.notice).toBeNull();
});

test("서버 error 메시지는 notice로", () => {
  const s = apply([{ type: "error", message: "폴더가 비어 있지 않습니다" }]);
  expect(s.notice).toEqual({ kind: "failed", message: "폴더가 비어 있지 않습니다" });
});

test("pack 선택 시 매니페스트가 저장되고 워크스페이스는 유지, 채팅 상태는 초기화된다", () => {
  let s = apply([{ type: "workspace.ready", dir: "/x" }, { type: "chat.ready" }]);
  s = reduce(s, { type: "pack", manifest: { id: "p", name: "P", description: "", onboarding: [], tabs: [], summary: [] } });
  expect(s.pack?.id).toBe("p");
  expect(s.workspaceDir).toBe("/x");
  expect(s.chatReady).toBe(false);
  expect(s.chatRequested).toBe(false);
});

test("secrets 메시지는 이름 목록만 저장", () => {
  expect(apply([{ type: "secrets", names: ["A"] }]).secretNames).toEqual(["A"]);
});

test("data.result는 source별로 저장되고 워크스페이스가 바뀌면 비운다", () => {
  let s = reduce(initialState(), { type: "data.result", source: "a.csv", data: { kind: "csv", rows: [] } });
  expect(s.data["a.csv"]).toEqual({ data: { kind: "csv", rows: [] } });
  s = reduce(s, { type: "data.result", source: "b.md", data: null, error: "x" });
  expect(s.data["b.md"]).toEqual({ data: null, error: "x" });
  s = reduce(s, { type: "workspace.ready", dir: "/w" });
  expect(s.data).toEqual({});
});

test("files.result는 dir별로 저장되고 워크스페이스가 바뀌면 비운다", () => {
  let s = reduce(initialState(), { type: "files.result", dir: "r", names: ["a.md"] });
  expect(s.files["r"]).toEqual({ names: ["a.md"] });
  s = reduce(s, { type: "workspace.ready", dir: "/w" });
  expect(s.files).toEqual({});
});

test("entry.result는 entry별로 저장되고 팩이 바뀌면 비운다", () => {
  let s = reduce(initialState(), { type: "entry.result", entry: "w.html", html: "<p/>" });
  expect(s.entries["w.html"]).toEqual({ html: "<p/>" });
  s = reduce(s, { type: "entry.result", entry: "x.html", error: "no" });
  expect(s.entries["x.html"]).toEqual({ error: "no" });
  s = reduce(s, { type: "pack", manifest: { id: "p", name: "P", description: "", onboarding: [], tabs: [], summary: [] } });
  expect(s.entries).toEqual({});
});

const ap = (id: string, status: "pending" | "done" = "pending") => ({
  id, status, preview: null, request: { tool: "t", args: {}, amountKrw: 1 },
});

test("approval.list로 채우고 approval.update로 항목을 갱신·추가한다", () => {
  let s = reduce(initialState(), { type: "approval.list", items: [ap("a")] });
  s = reduce(s, { type: "approval.update", approval: ap("a", "done") });
  s = reduce(s, { type: "approval.update", approval: ap("b") });
  expect(s.approvals.map((x) => `${x.id}:${x.status}`)).toEqual(["a:done", "b:pending"]);
});

test("approval.opened는 대화상자 상태(nonce 포함)를 열고 local.approval.close가 닫는다", () => {
  let s = reduce(initialState(), { type: "approval.opened", id: "a", nonce: "n1", approval: ap("a"), weekSpentKrw: 5 });
  expect(s.dialog).toEqual({ id: "a", nonce: "n1", weekSpentKrw: 5 });
  s = reduce(s, { type: "local.approval.close" });
  expect(s.dialog).toBeNull();
});

test("항목이 failed로 바뀌어도 대화상자는 열려 있다(사유를 보여 주기 위해)", () => {
  let s = reduce(initialState(), { type: "approval.opened", id: "a", nonce: "n1", approval: ap("a"), weekSpentKrw: 0 });
  s = reduce(s, { type: "approval.update", approval: { ...ap("a"), status: "failed" as never, reasons: ["x"] } });
  expect(s.dialog?.id).toBe("a");
  expect(s.approvals[0]!.reasons).toEqual(["x"]);
});

test("팩이 바뀌면 승인 목록과 대화상자를 비운다", () => {
  let s = reduce(initialState(), { type: "approval.list", items: [ap("a")] });
  s = reduce(s, { type: "pack", manifest: { id: "p", name: "P", description: "", onboarding: [], tabs: [], summary: [] } });
  expect(s.approvals).toEqual([]);
});

const SKILL = { name: "daily-check", description: "d", body: "b" };

test("maker.suggest는 제안을 보관하고, 같은 스킬이 저장되면 비운다", () => {
  let s = apply([{ type: "maker.suggest", skill: SKILL }]);
  expect(s.suggestion).toEqual({ skill: SKILL });
  s = reduce(s, { type: "skill.saved", name: "daily-check" });
  expect(s.suggestion).toBeNull();
  expect(s.saved).toBe("스킬 'daily-check'을 저장했습니다");
});

test("local.suggestion.dismiss는 제안을 버린다", () => {
  const s = reduce(apply([{ type: "maker.suggest", skill: SKILL }]), { type: "local.suggestion.dismiss" });
  expect(s.suggestion).toBeNull();
});

test("도구 호출은 시작하면 running, 끝나면 done/failed로 바뀐다", () => {
  const ev = (status: "started" | "completed" | "failed", name = "Bash"): ServerMsg => ({ type: "chat.event", event: { type: "tool", name, status } });
  expect(apply([ev("started")]).messages).toEqual([{ role: "tool", text: "Bash", status: "running" }]);
  expect(apply([ev("started"), ev("completed")]).messages[0]).toMatchObject({ status: "done" });
  expect(apply([ev("started"), ev("failed")]).messages[0]).toMatchObject({ status: "failed" });
});

test("같은 이름의 도구가 연달아 돌면 먼저 시작한 것부터 끝난다", () => {
  const ev = (status: "started" | "completed"): ServerMsg => ({ type: "chat.event", event: { type: "tool", name: "Read", status } });
  const s = apply([ev("started"), ev("started"), ev("completed")]);
  expect(s.messages.map((m) => m.status)).toEqual(["done", "running"]);
});

test("시작 기록 없는 도구 완료 이벤트는 무시한다", () => {
  const s = apply([{ type: "chat.event", event: { type: "tool", name: "X", status: "completed" } }]);
  expect(s.messages).toEqual([]);
});
