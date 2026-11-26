import { expect, test } from "bun:test";
import type { ChatEvent, ServerMsg } from "../../shared/protocol";
import { activePack, activeSecrets, chatKey, chatStatus, entryKey, initialState, reduce, reopenChats, selectChat, workspaceStatus, type LocalMsg } from "./store";

const apply = (msgs: (ServerMsg | LocalMsg)[]) => msgs.reduce(reduce, initialState());
const open = (dir: string): ServerMsg => ({ type: "workspace.ready", dir, workspaceId: dir });
const ev = (event: ChatEvent, workspaceId = "/w", chatId = "main"): ServerMsg => ({ type: "chat.event", workspaceId, chatId, event });
const text = (t: string): ChatEvent => ({ type: "text", text: t });
const tool = (status: "started" | "completed" | "failed", name = "Bash"): ChatEvent => ({ type: "tool", name, status });
/** 워크스페이스 /w를 연 상태에서 시작한다. */
const inW = (msgs: (ServerMsg | LocalMsg)[]) => apply([open("/w"), ...msgs]);

test("스트리밍 텍스트 청크는 마지막 어시스턴트 메시지에 누적된다", () => {
  const s = inW([ev(text("안")), ev(text("녕"))]);
  expect(selectChat(s).messages).toEqual([{ role: "assistant", text: "안녕" }]);
});

test("사용자 메시지 뒤의 청크는 새 어시스턴트 메시지로 시작한다", () => {
  const s = inW([ev(text("a")), { type: "local.user", text: "q" }, ev(text("b"))]);
  expect(selectChat(s).messages.map((m) => m.text)).toEqual(["a", "q", "b"]);
});

test("done 이벤트는 응답 중 상태를 끝낸다", () => {
  const s = inW([{ type: "local.user", text: "q" }, ev({ type: "done" })]);
  expect(selectChat(s).streaming).toBe(false);
});

test("권한 요청은 쌓이고 응답 후 제거된다", () => {
  const req = (id: string, t: string): ServerMsg => ({ type: "permission.request", workspaceId: "/w", chatId: "main", id, tool: t });
  let s = inW([req("1", "Bash"), req("2", "Edit")]);
  expect(selectChat(s).pendingPermissions.map((p) => p.id)).toEqual(["1", "2"]);
  s = reduce(s, { type: "local.permission.answered", id: "1" });
  expect(selectChat(s).pendingPermissions.map((p) => p.id)).toEqual(["2"]);
});

test("needs-login 이벤트는 그 채팅의 로그인 안내 상태로 바뀐다", () => {
  const s = inW([ev({ type: "error", kind: "needs-login", message: "claude login" })]);
  expect(selectChat(s).notice).toEqual({ kind: "needs-login", message: "claude login" });
  expect(selectChat(s).streaming).toBe(false);
});

test("refused 이벤트는 안내 상태이며 대화 메시지로 섞이지 않는다", () => {
  const s = inW([ev({ type: "error", kind: "refused", message: ".mcp.json: 노출" })]);
  expect(selectChat(s).notice?.kind).toBe("refused");
  expect(selectChat(s).messages).toEqual([]);
});

test("chat.ready는 세션 열림과 그 채팅의 안내 해제", () => {
  const s = inW([ev({ type: "error", kind: "failed", message: "x" }), { type: "chat.ready", workspaceId: "/w", chatId: "main" }]);
  expect(selectChat(s).ready).toBe(true);
  expect(selectChat(s).notice).toBeNull();
});

test("서버 error 메시지는 notice로", () => {
  const s = apply([{ type: "error", message: "폴더가 비어 있지 않습니다" }]);
  expect(s.notice).toEqual({ kind: "failed", message: "폴더가 비어 있지 않습니다" });
});

const PM = { id: "p", name: "P", description: "", onboarding: [], tabs: [], summary: [] };

test("pack은 그 워크스페이스에만 붙고, 처음 붙으면 그 워크스페이스의 채팅만 초기화된다", () => {
  let s = apply([open("/a"), { type: "chat.ready", workspaceId: "/a", chatId: "main" }, open("/b"), { type: "chat.ready", workspaceId: "/b", chatId: "main" }]);
  s = reduce(s, { type: "pack", workspaceId: "/b", manifest: PM });
  expect(s.wsPacks["/b"]?.manifest?.id).toBe("p");
  expect(s.wsPacks["/a"]).toBeUndefined();
  expect(activePack(s)?.id).toBe("p");
  expect(s.chats["/b\nmain"]).toBeUndefined();
  expect(s.chats["/a\nmain"]?.ready).toBe(true);
});

test("같은 팩을 다시 받으면(재연결) 채팅을 건드리지 않는다", () => {
  let s = apply([open("/a"), { type: "pack", workspaceId: "/a", manifest: PM }, { type: "chat.ready", workspaceId: "/a", chatId: "main" }]);
  s = reduce(s, { type: "pack", workspaceId: "/a", manifest: PM });
  expect(s.chats["/a\nmain"]?.ready).toBe(true);
});

test("pack.json을 못 읽으면 error를 보관하고, 워크스페이스를 닫으면 팩·비밀 이름을 지운다", () => {
  let s = apply([open("/a"), { type: "pack", workspaceId: "/a", manifest: null, error: "깨짐" }, { type: "secrets", workspaceId: "/a", names: ["K"] }]);
  expect(s.wsPacks["/a"]).toEqual({ manifest: null, error: "깨짐" });
  expect(activeSecrets(s)).toEqual(["K"]);
  s = reduce(s, { type: "workspace.closed", workspaceId: "/a" });
  expect(s.wsPacks["/a"]).toBeUndefined();
  expect(s.secretNames["/a"]).toBeUndefined();
});

const html = (ws: string, entry: string): ServerMsg => ({ type: "entry.result", workspaceId: ws, entry, html: "<p>x</p>" });

test("같은 팩이 갱신되면 채팅은 두고 그 워크스페이스의 위젯 캐시만 비운다", () => {
  let s = apply([open("/a"), { type: "pack", workspaceId: "/a", manifest: PM }, { type: "chat.ready", workspaceId: "/a", chatId: "main" }, html("/a", "w.html"), open("/b"), html("/b", "w.html")]);
  s = reduce(s, { type: "pack", workspaceId: "/a", manifest: { ...PM, name: "새 이름" } });
  expect(s.wsPacks["/a"]?.manifest?.name).toBe("새 이름");
  expect(s.chats["/a\nmain"]?.ready).toBe(true);
  expect(s.entries[entryKey("/a", "w.html")]).toBeUndefined();
  expect(s.entries[entryKey("/b", "w.html")]).toBeDefined();
});

test("깨진 pack은 이전 정상본과 error를 같이 보관하고 위젯 캐시는 그대로 둔다", () => {
  let s = apply([open("/a"), { type: "pack", workspaceId: "/a", manifest: PM }, html("/a", "w.html")]);
  s = reduce(s, { type: "pack", workspaceId: "/a", manifest: PM, error: "깨짐" });
  expect(s.wsPacks["/a"]).toEqual({ manifest: PM, error: "깨짐" });
  expect(s.entries[entryKey("/a", "w.html")]).toBeDefined();
});

test("reset이 붙은 pack은 같은 팩이어도 그 워크스페이스의 채팅을 초기화한다", () => {
  let s = apply([open("/a"), { type: "pack", workspaceId: "/a", manifest: PM }, { type: "chat.ready", workspaceId: "/a", chatId: "main" }]);
  s = reduce(s, { type: "pack", workspaceId: "/a", manifest: PM, reset: true });
  expect(s.chats["/a\nmain"]).toBeUndefined();
});

test("pack.confirm은 보관되고, 반영된 pack·닫기·무시로 지워진다", () => {
  const diff = { mcp: { before: undefined, after: { x: 1 } } };
  const confirm: ServerMsg = { type: "pack.confirm", workspaceId: "/a", fingerprint: "fp", diff };
  let s = apply([open("/a"), confirm]);
  expect(s.packConfirm["/a"]).toEqual({ fingerprint: "fp", diff });
  expect(reduce(s, { type: "pack", workspaceId: "/a", manifest: PM, reset: true }).packConfirm["/a"]).toBeUndefined();
  expect(reduce(s, { type: "workspace.closed", workspaceId: "/a" }).packConfirm["/a"]).toBeUndefined();
  expect(reduce(s, { type: "local.pack.confirm.dismiss", workspaceId: "/a" }).packConfirm["/a"]).toBeUndefined();
  // 깨진 pack은 확인 요청을 지우지 않는다.
  s = reduce(s, { type: "pack", workspaceId: "/a", manifest: null, error: "깨짐" });
  expect(s.packConfirm["/a"]).toEqual({ fingerprint: "fp", diff });
});

test("워크스페이스를 둘 열면 마지막 것이 활성이고, 선택하면 workspaceDir이 따라간다", () => {
  let s = apply([open("/a"), open("/b")]);
  expect(s.workspaces.map((w) => w.id)).toEqual(["/a", "/b"]);
  expect(s.activeWorkspace).toBe("/b");
  s = reduce(s, { type: "local.workspace.select", id: "/a" });
  expect(s.activeWorkspace).toBe("/a");
  expect(s.workspaceDir).toBe("/a");
});

test("이미 열린 워크스페이스를 다시 열어도 채팅은 유지된다", () => {
  const s = apply([open("/a"), ev(text("hi"), "/a"), open("/b"), open("/a")]);
  expect(s.workspaces).toHaveLength(2);
  expect(s.activeWorkspace).toBe("/a");
  expect(selectChat(s).messages).toHaveLength(1);
});

test("채팅 이벤트는 워크스페이스·채팅별로 따로 쌓이고, 보는 채팅만 selectChat에 나온다", () => {
  let s = apply([open("/a"), open("/b"), ev(text("a-main"), "/a"), ev(text("b-main"), "/b"), ev(text("b-c1"), "/b", "c1")]);
  expect(selectChat(s).messages.map((m) => m.text)).toEqual(["b-main"]);
  s = reduce(s, { type: "local.chat.select", workspaceId: "/b", chatId: "c1" });
  expect(selectChat(s).messages.map((m) => m.text)).toEqual(["b-c1"]);
  expect(s.chats[chatKey("/a", "main")]?.messages.map((m) => m.text)).toEqual(["a-main"]);
});

test("local.chat.new는 새 채팅 탭을 만들고 활성으로 바꾼다", () => {
  const s = inW([ev(text("x")), { type: "local.chat.new", workspaceId: "/w", chatId: "c1" }]);
  const w = s.workspaces[0]!;
  expect(w.chats).toEqual(["main", "c1"]);
  expect(w.activeChat).toBe("c1");
  expect(selectChat(s).requested).toBe(true);
});

test("활성 채팅을 닫으면 남은 마지막 탭이 활성이 되고 그 채팅 상태는 지워진다", () => {
  let s = inW([ev(text("x")), { type: "local.chat.new", workspaceId: "/w", chatId: "c1" }, ev(text("y"), "/w", "c1")]);
  s = reduce(s, { type: "local.chat.closed", workspaceId: "/w", chatId: "c1" });
  expect(s.workspaces[0]).toMatchObject({ chats: ["main"], activeChat: "main" });
  expect(s.chats[chatKey("/w", "c1")]).toBeUndefined();
});

test("workspace.closed는 그 워크스페이스와 채팅 상태를 지우고 다른 워크스페이스를 활성으로 한다", () => {
  const s = apply([open("/a"), open("/b"), ev(text("x"), "/b"), { type: "workspace.closed", workspaceId: "/b" }]);
  expect(s.workspaces.map((w) => w.id)).toEqual(["/a"]);
  expect(s.activeWorkspace).toBe("/a");
  expect(s.workspaceDir).toBe("/a");
  expect(Object.keys(s.chats)).toEqual([]);
});

test("마지막 워크스페이스를 닫으면 활성이 없어지고 workspaceDir도 비운다", () => {
  const s = apply([open("/a"), { type: "workspace.closed", workspaceId: "/a" }]);
  expect(s.activeWorkspace).toBeNull();
  expect(s.workspaceDir).toBeNull();
});

test("팩 탭을 고르면 그 워크스페이스에만 기억하고, 채팅 탭을 고르거나 새 채팅을 열면 채팅으로 돌아간다", () => {
  let s = apply([open("/a"), { type: "chat.ready", workspaceId: "/a", chatId: "main" }, open("/b")]);
  s = reduce(s, { type: "local.packTab", workspaceId: "/a", tabId: "dashboard" });
  expect(s.packTab).toEqual({ "/a": "dashboard" });
  s = reduce(s, { type: "local.chat.select", workspaceId: "/a", chatId: "main" });
  expect(s.packTab).toEqual({});
  s = reduce(s, { type: "local.packTab", workspaceId: "/a", tabId: "dashboard" });
  s = reduce(s, { type: "local.chat.new", workspaceId: "/a", chatId: "c2" });
  expect(s.packTab).toEqual({});
  s = reduce(s, { type: "local.packTab", workspaceId: "/a", tabId: "dashboard" });
  s = reduce(s, { type: "workspace.closed", workspaceId: "/a" });
  expect(s.packTab).toEqual({});
});

test("secrets 메시지는 워크스페이스별 이름 목록만 저장", () => {
  expect(apply([{ type: "secrets", workspaceId: "/a", names: ["A"] }]).secretNames).toEqual({ "/a": ["A"] });
});

test("data.result는 source별로 저장되고 워크스페이스가 바뀌면 비운다", () => {
  let s = reduce(initialState(), { type: "data.result", source: "a.csv", data: { kind: "csv", rows: [] } });
  expect(s.data["a.csv"]).toEqual({ data: { kind: "csv", rows: [] } });
  s = reduce(s, { type: "data.result", source: "b.md", data: null, error: "x" });
  expect(s.data["b.md"]).toEqual({ data: null, error: "x" });
  s = reduce(s, open("/w"));
  expect(s.data).toEqual({});
});

test("files.result는 dir별로 저장되고 워크스페이스가 바뀌면 비운다", () => {
  let s = reduce(initialState(), { type: "files.result", dir: "r", names: ["a.md"] });
  expect(s.files["r"]).toEqual({ names: ["a.md"] });
  s = reduce(s, open("/w"));
  expect(s.files).toEqual({});
});

test("entry.result는 워크스페이스·entry별로 저장되고 그 워크스페이스에 pack이 오면 비운다", () => {
  let s = reduce(initialState(), { type: "entry.result", workspaceId: "/a", entry: "w.html", html: "<p/>" });
  s = reduce(s, { type: "entry.result", workspaceId: "/b", entry: "w.html", error: "no" });
  expect(s.entries[entryKey("/a", "w.html")]).toEqual({ html: "<p/>" });
  expect(s.entries[entryKey("/b", "w.html")]).toEqual({ error: "no" });
  s = reduce(s, { type: "pack", workspaceId: "/a", manifest: PM });
  expect(s.entries[entryKey("/a", "w.html")]).toBeUndefined();
  expect(s.entries[entryKey("/b", "w.html")]).toEqual({ error: "no" });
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

test("fs.result는 browse를 채우고 local.browse.clear가 비운다", () => {
  let s = reduce(initialState(), {
    type: "fs.result",
    path: "/tmp",
    parent: "/",
    entries: [{ name: "a", kind: "dir" }],
  });
  expect(s.browse).toEqual({ path: "/tmp", parent: "/", entries: [{ name: "a", kind: "dir" }], error: undefined });
  s = reduce(s, { type: "local.browse.clear" });
  expect(s.browse).toBeNull();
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

test("워크스페이스에 팩이 새로 붙으면 승인 목록과 대화상자를 비운다", () => {
  let s = reduce(initialState(), { type: "approval.list", items: [ap("a")] });
  s = reduce(s, { type: "pack", workspaceId: "/a", manifest: PM });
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
  expect(selectChat(inW([ev(tool("started"))])).messages).toEqual([{ role: "tool", text: "Bash", status: "running" }]);
  expect(selectChat(inW([ev(tool("started")), ev(tool("completed"))])).messages[0]).toMatchObject({ status: "done" });
  expect(selectChat(inW([ev(tool("started")), ev(tool("failed"))])).messages[0]).toMatchObject({ status: "failed" });
});

test("같은 이름의 도구가 연달아 돌면 먼저 시작한 것부터 끝난다", () => {
  const s = inW([ev(tool("started", "Read")), ev(tool("started", "Read")), ev(tool("completed", "Read"))]);
  expect(selectChat(s).messages.map((m) => m.status)).toEqual(["done", "running"]);
});

test("id가 있는 도구는 같은 id의 완료로 끝나고 입력을 함께 기억한다", () => {
  const s = inW([
    ev({ type: "tool", id: "a", name: "Edit", status: "started", input: { file_path: "x.ts" } }),
    ev({ type: "tool", id: "b", name: "Edit", status: "started" }),
    ev({ type: "tool", id: "b", name: "", status: "completed" }),
  ]);
  expect(selectChat(s).messages).toEqual([
    { role: "tool", text: "Edit", status: "running", toolId: "a", input: { file_path: "x.ts" } },
    { role: "tool", text: "Edit", status: "done", toolId: "b" },
  ]);
});

test("시작 기록 없는 도구 완료 이벤트는 무시한다", () => {
  expect(selectChat(inW([ev(tool("completed", "X"))])).messages).toEqual([]);
});

const hi = (id: string, installed: boolean) => ({ id, label: id, installed, loginCommand: "", installHint: "" });

test("하니스 목록이 오면 설치된 첫 CLI를 자동으로 고른다", () => {
  const s = apply([{ type: "harnesses", list: [hi("codex", false), hi("claude", true), hi("gemini", true)] }]);
  expect(s.harness).toBe("claude");
});

test("설치된 CLI가 없으면 고르지 않는다", () => {
  expect(apply([{ type: "harnesses", list: [hi("claude", false)] }]).harness).toBeNull();
});

test("이미 고른 하니스는 목록이 다시 와도 바꾸지 않는다", () => {
  const s = apply([{ type: "local.harness", id: "gemini" }, { type: "harnesses", list: [hi("claude", true), hi("gemini", true)] }]);
  expect(s.harness).toBe("gemini");
});

test("chat.options는 그 채팅의 모델·권한 선택지로 저장된다", () => {
  const models = [{ id: "opus", label: "Opus", efforts: ["high"] }];
  const s = inW([{ type: "chat.options", workspaceId: "/w", chatId: "main", models, permissionModes: ["default"] }]);
  expect(selectChat(s).options).toEqual({ models, permissionModes: ["default"] });
});

test("context 이벤트는 마지막 값으로 바뀌고 대화 메시지로 섞이지 않는다", () => {
  const s = inW([ev({ type: "context", tokens: 10, window: 100 }), ev({ type: "context", tokens: 30, window: 100 })]);
  expect(selectChat(s).context).toEqual({ tokens: 30, window: 100 });
  expect(selectChat(s).messages).toEqual([]);
});

test("local.chat.configure는 그 채팅의 설정을 통째로 바꾼다", () => {
  let s = inW([{ type: "local.chat.configure", workspaceId: "/w", chatId: "main", settings: { model: "opus", effort: "high" } }]);
  s = reduce(s, { type: "local.chat.configure", workspaceId: "/w", chatId: "main", settings: { model: "haiku" } });
  expect(selectChat(s).settings).toEqual({ model: "haiku" });
});

test("대기열: 추가·삭제는 채팅별로, 꺼내면 사용자 메시지가 되고 응답 중으로 바뀐다", () => {
  const q = (text: string): LocalMsg => ({ type: "local.queue.add", workspaceId: "/w", chatId: "main", text });
  let s = inW([q("a"), q("b"), q("c"), { type: "local.queue.remove", workspaceId: "/w", chatId: "main", index: 1 }]);
  expect(selectChat(s).queue).toEqual([{ text: "a" }, { text: "c" }]);
  s = reduce(s, { type: "local.queue.send", workspaceId: "/w", chatId: "main" });
  expect(selectChat(s).queue).toEqual([{ text: "c" }]);
  expect(selectChat(s).streaming).toBe(true);
  expect(selectChat(s).messages.at(-1)).toEqual({ role: "user", text: "a" });
});

test("usage: 서버가 보낸 사용량을 받은 시각과 함께 보관한다", () => {
  const s = apply([{ type: "usage", claude: { fiveHour: 42, weekly: 18 } }]);
  expect(s.usage?.claude).toEqual({ fiveHour: 42, weekly: 18 });
  expect(typeof s.usage?.at).toBe("number");
});

test("unread: 안 보고 있는 채팅이 끝나면 읽지 않음, 그 채팅을 열면 지운다", () => {
  const sel = (chatId: string): LocalMsg => ({ type: "local.chat.select", workspaceId: "/w", chatId });
  let s = inW([{ type: "local.chat.new", workspaceId: "/w", chatId: "c1" }, ev({ type: "done" }, "/w", "main")]);
  expect(s.chats[chatKey("/w", "main")]?.unread).toBe(true);
  // 보고 있는 채팅이 끝나면 표시하지 않는다.
  s = reduce(s, ev({ type: "done" }, "/w", "c1"));
  expect(s.chats[chatKey("/w", "c1")]?.unread).toBe(false);
  s = reduce(s, sel("main"));
  expect(s.chats[chatKey("/w", "main")]?.unread).toBe(false);
});

test("unread: 다른 워크스페이스의 채팅이 오류로 끝나도 표시하고, 그 워크스페이스로 가면 지운다", () => {
  let s = apply([open("/a"), open("/b"), ev({ type: "error", kind: "failed", message: "x" }, "/a", "main")]);
  expect(s.chats[chatKey("/a", "main")]?.unread).toBe(true);
  s = reduce(s, { type: "local.workspace.select", id: "/a" });
  expect(s.chats[chatKey("/a", "main")]?.unread).toBe(false);
});

test("chatStatus: 승인 대기 > 응답 중 > 읽지 않음 > 완료 > 빈 채팅, 워크스페이스는 채팅 중 가장 급한 상태", () => {
  let s = inW([{ type: "local.chatRequested" }]);
  const st = () => chatStatus(s.chats[chatKey("/w", "main")]);
  expect(st()).toBe("idle");
  s = reduce(s, { type: "local.user", text: "hi" });
  expect(st()).toBe("working");
  s = reduce(s, { type: "permission.request", workspaceId: "/w", chatId: "main", id: "p", tool: "Bash" });
  expect(st()).toBe("waiting");
  s = reduce(s, { type: "local.permission.answered", id: "p" });
  s = reduce(s, ev({ type: "done" }));
  expect(st()).toBe("done");
  s = reduce(s, { type: "local.chat.new", workspaceId: "/w", chatId: "c1" });
  s = reduce(s, { type: "local.user", text: "x" });
  expect(workspaceStatus(s, s.workspaces[0]!)).toBe("working");
  s = reduce(s, { type: "local.chat.select", workspaceId: "/w", chatId: "main" });
  s = reduce(s, ev({ type: "done" }, "/w", "c1"));
  expect(workspaceStatus(s, s.workspaces[0]!)).toBe("unread");
});

test("history는 워크스페이스별로 저장하고, chat.transcript는 지난 대화로 채팅 메시지를 채운다", () => {
  let s = inW([{ type: "local.chat.new", workspaceId: "/w", chatId: "c1" }]);
  s = reduce(s, { type: "history", workspaceId: "/w", sessions: [{ id: "s1", title: "t", updatedAt: 1 }] });
  expect(s.history["/w"]).toEqual([{ id: "s1", title: "t", updatedAt: 1 }]);
  s = reduce(s, {
    type: "chat.transcript", workspaceId: "/w", chatId: "c1",
    items: [{ type: "user", text: "q" }, { type: "text", text: "a" }, { type: "tool", id: "t", name: "Bash", status: "started" }, { type: "tool", id: "t", name: "", status: "completed" }],
  });
  const c = s.chats[chatKey("/w", "c1")]!;
  expect(c.messages).toEqual([{ role: "user", text: "q" }, { role: "assistant", text: "a" }, { role: "tool", text: "Bash", status: "done", toolId: "t" }]);
  expect(c.streaming).toBe(false);
  expect(c.unread).toBe(false);
});

test("commands는 워크스페이스별로 저장한다", () => {
  const s = reduce(inW([]), { type: "commands", workspaceId: "/w", list: [{ name: "compact", kind: "harness" }] });
  expect(s.commands["/w"]).toEqual([{ name: "compact", kind: "harness" }]);
});

test("이미지를 붙인 사용자 메시지는 화면에 이미지를 함께 남긴다", () => {
  const images = [{ data: "aGk=", mediaType: "image/png" }];
  const s = reduce(inW([]), { type: "local.user", text: "봐", images });
  expect(selectChat(s).messages.at(-1)).toEqual({ role: "user", text: "봐", images });
});

test("대기열 항목도 이미지를 들고 있다가 보낼 때 메시지에 붙인다", () => {
  const images = [{ data: "aGk=", mediaType: "image/png" }];
  let s = reduce(inW([]), { type: "local.queue.add", workspaceId: "/w", chatId: "main", text: "봐", images });
  expect(selectChat(s).queue).toEqual([{ text: "봐", images }]);
  s = reduce(s, { type: "local.queue.send", workspaceId: "/w", chatId: "main" });
  expect(selectChat(s).messages.at(-1)).toEqual({ role: "user", text: "봐", images });
});

test("git 상태와 열어 본 diff를 워크스페이스별로 저장한다", () => {
  let s = reduce(inW([]), { type: "git", workspaceId: "/w", status: { branch: "main", ahead: 0, behind: 0, files: [{ path: "a", xy: " M" }] } });
  expect(s.git["/w"]?.branch).toBe("main");
  s = reduce(s, { type: "git.diff", workspaceId: "/w", path: "a", diff: { path: "a", added: 1, removed: 0, hunks: [] } });
  expect(s.gitDiff["/w"]).toEqual({ path: "a", diff: { path: "a", added: 1, removed: 0, hunks: [] } });
});

test("diff 코멘트를 워크스페이스별로 더하고 지우고, 채팅에 넣으면 비우고 컴포저를 채운다", () => {
  const c = { id: "1", path: "a", line: 2, side: "new" as const, code: "x", text: "고쳐 주세요" };
  let s = reduce(inW([]), { type: "local.comment.add", workspaceId: "/w", comment: c });
  s = reduce(s, { type: "local.comment.add", workspaceId: "/w", comment: { ...c, id: "2" } });
  s = reduce(s, { type: "local.comment.remove", workspaceId: "/w", id: "2" });
  expect(s.diffComments["/w"]).toEqual([c]);
  s = reduce(s, { type: "local.comment.toChat", workspaceId: "/w" });
  expect(s.diffComments["/w"]).toEqual([]);
  expect(s.composerFill?.text).toContain("`a:2`");
  const n = s.composerFill!.n;
  s = reduce(s, { type: "local.comment.add", workspaceId: "/w", comment: c });
  s = reduce(s, { type: "local.comment.toChat", workspaceId: "/w" });
  // 같은 글이어도 다시 채워지도록 번호가 바뀐다.
  expect(s.composerFill!.n).toBe(n + 1);
});

test("컴포저가 받아 간 글은 비운다(다시 마운트돼도 두 번 들어가지 않게)", () => {
  let s = reduce(inW([]), { type: "local.comment.add", workspaceId: "/w", comment: { id: "1", path: "a", line: 1, side: "new", code: "x", text: "t" } });
  s = reduce(s, { type: "local.comment.toChat", workspaceId: "/w" });
  s = reduce(s, { type: "local.composerFill.taken" });
  expect(s.composerFill).toBeNull();
});

test("파일 탐색기 폴더 목록을 워크스페이스·폴더별로 저장한다", () => {
  let s = reduce(inW([]), { type: "tree", workspaceId: "/w", dir: "", names: ["src/", "a.md"] });
  s = reduce(s, { type: "tree", workspaceId: "/w", dir: "src/", names: [], error: "x" });
  expect(s.tree["/w"]).toEqual({ "": { names: ["src/", "a.md"] }, "src/": { names: [], error: "x" } });
});

test("파일 뷰어는 마지막으로 연 파일의 응답만 받는다", () => {
  let s = reduce(inW([]), { type: "local.file.open", workspaceId: "/w", path: "a.md" });
  expect(s.fileView["/w"]).toEqual({ path: "a.md" });
  s = reduce(s, { type: "local.file.open", workspaceId: "/w", path: "b.md" });
  s = reduce(s, { type: "file.view", workspaceId: "/w", path: "a.md", view: { kind: "text", text: "A", size: 1 } });
  expect(s.fileView["/w"]).toEqual({ path: "b.md" });
  s = reduce(s, { type: "file.view", workspaceId: "/w", path: "b.md", view: { kind: "text", text: "B", size: 1 } });
  expect(s.fileView["/w"]).toEqual({ path: "b.md", view: { kind: "text", text: "B", size: 1 } });
  s = reduce(s, { type: "local.file.open", workspaceId: "/w", path: null });
  expect(s.fileView["/w"]).toBeUndefined();
});

test("빠른 열기 파일 목록을 워크스페이스별로 저장한다", () => {
  const s = reduce(inW([]), { type: "files.all", workspaceId: "/w", paths: ["a"], truncated: true });
  expect(s.allFiles["/w"]).toEqual({ paths: ["a"], truncated: true });
});

test("응답이 끝나면 세션 id를 기억한다(다시 연결할 때 이어 열기용)", () => {
  const s = inW([ev({ type: "done", sessionId: "sess-1" })]);
  expect(selectChat(s).sessionId).toBe("sess-1");
});

test("연결이 끊기면 대화는 남기고 열린 채팅을 다시 열 대상으로 표시한다", () => {
  const s = inW([
    { type: "chat.ready", workspaceId: "/w", chatId: "main" },
    { type: "local.user", text: "안녕" },
    { type: "permission.request", workspaceId: "/w", chatId: "main", id: "p1", tool: "Bash" },
    { type: "local.connected", connected: false },
  ]);
  const c = selectChat(s);
  expect(c).toMatchObject({ ready: false, streaming: false, stale: true, pendingPermissions: [] });
  expect(c.messages).toEqual([{ role: "user", text: "안녕" }]);
});

test("다시 열린 워크스페이스의 끊긴 채팅만 세션 id로 이어 연다", () => {
  const s = apply([
    open("/w"),
    { type: "chat.ready", workspaceId: "/w", chatId: "main" },
    ev({ type: "done", sessionId: "sess-1" }),
    { type: "local.chat.new", workspaceId: "/w", chatId: "c2" },
    { type: "chat.ready", workspaceId: "/w", chatId: "c2" },
    open("/x"),
    { type: "chat.ready", workspaceId: "/x", chatId: "main" },
    { type: "local.connected", connected: false },
  ]);
  expect(reopenChats(s, "/w", "claude")).toEqual([
    { type: "chat.open", harness: "claude", workspaceId: "/w", chatId: "main", resume: "sess-1" },
    { type: "chat.open", harness: "claude", workspaceId: "/w", chatId: "c2" },
  ]);
  const back = reduce(s, { type: "chat.ready", workspaceId: "/w", chatId: "main" });
  expect(reopenChats(back, "/w", "claude").map((m) => m.chatId)).toEqual(["c2"]);
});
