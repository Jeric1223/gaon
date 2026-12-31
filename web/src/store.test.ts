import { expect, test } from "bun:test";
import type { ChatEvent, Goal, ServerMsg, Squad } from "../../shared/protocol";
import { activeConfirm, activePacks, activeTab, secretsOf, chatKey, chatStatus, entryKey, fileRootKey, fileRootOf, forkOpen, initialState, openFilePaths, reduce, reopenChats, selectChat, useStore, workspaceStatus, type LocalMsg } from "./store";
import { initialLayout, splitPane } from "./panes/model";
import { pickLayout } from "./layoutSave";

const apply = (msgs: (ServerMsg | LocalMsg)[]) => msgs.reduce(reduce, initialState());
const open = (dir: string): ServerMsg => ({ type: "workspace.ready", dir, workspaceId: dir });
const ev = (event: ChatEvent, workspaceId = "/w", chatId = "main"): ServerMsg => ({ type: "chat.event", workspaceId, chatId, event });
const text = (t: string): ChatEvent => ({ type: "text", text: t });
const tool = (status: "started" | "completed" | "failed", name = "Bash"): ChatEvent => ({ type: "tool", name, status });
/** 워크스페이스 /w를 연 상태에서 시작한다. */
const inW = (msgs: (ServerMsg | LocalMsg)[]) => apply([open("/w"), ...msgs]);

test("스트리밍 텍스트 청크는 마지막 어시스턴트 메시지에 누적된다", () => {
  const s = inW([ev(text("안")), ev(text("녕"))]);
  expect(selectChat(s).messages).toMatchObject([{ role: "assistant", text: "안녕" }]);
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

test("안내를 닫으면 채팅의 안내와 앱 전체 안내가 함께 사라진다", () => {
  const s = inW([ev({ type: "error", kind: "failed", message: "x" }), { type: "error", message: "y" }, { type: "local.notice.dismiss" }]);
  expect(selectChat(s).notice).toBeNull();
  expect(s.notice).toBeNull();
});

test("안내를 닫아도 다른 채팅의 안내는 남는다", () => {
  const s = inW([ev({ type: "error", kind: "failed", message: "x" }), ev({ type: "error", kind: "failed", message: "z" }, "/w", "other"), { type: "local.notice.dismiss", chatId: "main" }]);
  expect(selectChat(s).notice).toBeNull();
  expect(selectChat(s, "other").notice?.message).toBe("z");
});

const PM = { id: "p", name: "P", description: "", onboarding: [], tabs: [], summary: [] };

test("pack.detached: 그 팩만 목록·비밀 이름·선택에서 빠지고 그 워크스페이스의 채팅이 초기화된다", () => {
  let s = apply([open("/a"), { type: "pack", workspaceId: "/a", manifest: PM }, { type: "pack", workspaceId: "/a", manifest: { ...PM, id: "q", name: "Q" } }, { type: "secrets", workspaceId: "/a", packId: "p", names: ["K"] }, { type: "chat.ready", workspaceId: "/a", chatId: "main" }]);
  s = reduce(s, { type: "local.packTab", workspaceId: "/a", tab: { packId: "p", tabId: "t" } });
  s = reduce(s, { type: "pack.detached", workspaceId: "/a", packId: "p" });
  expect(activePacks(s).map((p) => p.id)).toEqual(["q"]);
  expect(s.secretNames["/a"]?.p).toBeUndefined();
  expect(s.packTab["/a"]).toBeUndefined();
  expect(s.chats["/a\nmain"]).toBeUndefined();
});

test("pack은 그 워크스페이스에만 붙고, 처음 붙으면 그 워크스페이스의 채팅만 초기화된다", () => {
  let s = apply([open("/a"), { type: "chat.ready", workspaceId: "/a", chatId: "main" }, open("/b"), { type: "chat.ready", workspaceId: "/b", chatId: "main" }]);
  s = reduce(s, { type: "pack", workspaceId: "/b", manifest: PM });
  expect(s.wsPacks["/b"]?.map((p) => p.id)).toEqual(["p"]);
  expect(s.wsPacks["/a"]).toBeUndefined();
  expect(activePacks(s).map((p) => p.id)).toEqual(["p"]);
  expect(s.chats["/b\nmain"]).toBeUndefined();
  expect(s.chats["/a\nmain"]?.ready).toBe(true);
});

test("같은 팩을 다시 받으면(재연결) 채팅을 건드리지 않는다", () => {
  let s = apply([open("/a"), { type: "pack", workspaceId: "/a", manifest: PM }, { type: "chat.ready", workspaceId: "/a", chatId: "main" }]);
  s = reduce(s, { type: "pack", workspaceId: "/a", manifest: PM });
  expect(s.chats["/a\nmain"]?.ready).toBe(true);
});

test("비밀 이름은 팩별로 보관하고, 워크스페이스를 닫으면 팩·비밀 이름을 지운다", () => {
  let s = apply([open("/a"), { type: "pack", workspaceId: "/a", manifest: PM }, { type: "secrets", workspaceId: "/a", packId: "p", names: ["K"] }, { type: "secrets", workspaceId: "/a", packId: "q", names: ["Z"] }]);
  expect(secretsOf(s, "p")).toEqual(["K"]);
  expect(secretsOf(s, "q")).toEqual(["Z"]);
  s = reduce(s, { type: "workspace.closed", workspaceId: "/a" });
  expect(s.wsPacks["/a"]).toBeUndefined();
  expect(s.secretNames["/a"]).toBeUndefined();
});

const html = (ws: string, entry: string): ServerMsg => ({ type: "entry.result", workspaceId: ws, entry, html: "<p>x</p>" });

test("같은 팩이 갱신되면 채팅은 두고 그 워크스페이스의 위젯 캐시만 비운다", () => {
  let s = apply([open("/a"), { type: "pack", workspaceId: "/a", manifest: PM }, { type: "chat.ready", workspaceId: "/a", chatId: "main" }, html("/a", "w.html"), open("/b"), html("/b", "w.html")]);
  s = reduce(s, { type: "pack", workspaceId: "/a", manifest: { ...PM, name: "새 이름" } });
  expect(s.wsPacks["/a"]?.[0]?.manifest.name).toBe("새 이름");
  expect(s.chats["/a\nmain"]?.ready).toBe(true);
  expect(s.entries[entryKey("/a", "w.html")]).toBeUndefined();
  expect(s.entries[entryKey("/b", "w.html")]).toBeDefined();
});

test("깨진 pack은 이전 정상본과 error를 같이 보관하고 위젯 캐시는 그대로 둔다", () => {
  let s = apply([open("/a"), { type: "pack", workspaceId: "/a", manifest: PM }, html("/a", "w.html")]);
  s = reduce(s, { type: "pack", workspaceId: "/a", manifest: PM, error: "깨짐" });
  expect(s.wsPacks["/a"]).toEqual([{ id: "p", manifest: PM, error: "깨짐" }]);
  expect(s.entries[entryKey("/a", "w.html")]).toBeDefined();
});

test("reset이 붙은 pack은 같은 팩이어도 그 워크스페이스의 채팅을 초기화한다", () => {
  let s = apply([open("/a"), { type: "pack", workspaceId: "/a", manifest: PM }, { type: "chat.ready", workspaceId: "/a", chatId: "main" }]);
  s = reduce(s, { type: "pack", workspaceId: "/a", manifest: PM, reset: true });
  expect(s.chats["/a\nmain"]).toBeUndefined();
});

test("pack.confirm은 팩별로 보관되고, 반영된 pack·닫기·무시로 지워진다", () => {
  const diff = { mcp: { before: undefined, after: { x: 1 } } };
  const confirm: ServerMsg = { type: "pack.confirm", workspaceId: "/a", packId: "p", fingerprint: "fp", diff };
  let s = apply([open("/a"), confirm]);
  expect(s.packConfirm["/a"]).toEqual({ p: { fingerprint: "fp", diff } });
  expect(activeConfirm(s)).toEqual({ packId: "p", fingerprint: "fp", diff });
  expect(reduce(s, { type: "pack", workspaceId: "/a", packId: "p", manifest: { ...PM, id: "p" }, reset: true }).packConfirm["/a"]).toBeUndefined();
  expect(reduce(s, { type: "workspace.closed", workspaceId: "/a" }).packConfirm["/a"]).toBeUndefined();
  expect(reduce(s, { type: "local.pack.confirm.dismiss", workspaceId: "/a", packId: "p" }).packConfirm["/a"]).toBeUndefined();
  // 깨진 pack은 확인 요청을 지우지 않는다.
  s = reduce(s, { type: "pack", workspaceId: "/a", packId: "p", manifest: PM, error: "깨짐" });
  expect(s.packConfirm["/a"]).toEqual({ p: { fingerprint: "fp", diff } });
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
  s = reduce(s, { type: "local.packTab", workspaceId: "/a", tab: { packId: "p", tabId: "dashboard" } });
  expect(s.packTab).toEqual({ "/a": { packId: "p", tabId: "dashboard" } });
  s = reduce(s, { type: "local.chat.select", workspaceId: "/a", chatId: "main" });
  expect(s.packTab).toEqual({});
  s = reduce(s, { type: "local.packTab", workspaceId: "/a", tab: { packId: "p", tabId: "dashboard" } });
  s = reduce(s, { type: "local.chat.new", workspaceId: "/a", chatId: "c2" });
  expect(s.packTab).toEqual({});
  s = reduce(s, { type: "local.packTab", workspaceId: "/a", tab: { packId: "p", tabId: "dashboard" } });
  s = reduce(s, { type: "workspace.closed", workspaceId: "/a" });
  expect(s.packTab).toEqual({});
});

test("secrets 메시지는 워크스페이스·팩별 이름 목록만 저장", () => {
  expect(apply([{ type: "secrets", workspaceId: "/a", packId: "p", names: ["A"] }]).secretNames).toEqual({ "/a": { p: ["A"] } });
});

const PM2 = { ...PM, id: "q", name: "Q", tabs: [{ id: "t", title: "T", widgets: [] }] };

test("한 워크스페이스에 팩 둘을 붙이면 둘 다 보이고, 새 팩이 붙을 때만 채팅을 초기화한다", () => {
  let s = apply([open("/a"), { type: "pack", workspaceId: "/a", manifest: PM }, { type: "chat.ready", workspaceId: "/a", chatId: "main" }]);
  s = reduce(s, { type: "pack", workspaceId: "/a", packId: "q", manifest: PM2 });
  expect(activePacks(s).map((p) => p.id)).toEqual(["p", "q"]);
  expect(s.chats["/a\nmain"]).toBeUndefined();
  s = reduce(s, { type: "chat.ready", workspaceId: "/a", chatId: "main" });
  s = reduce(s, { type: "pack", workspaceId: "/a", packId: "q", manifest: { ...PM2, name: "Q2" } });
  expect(s.chats["/a\nmain"]?.ready).toBe(true);
  expect(activePacks(s).map((p) => p.manifest.name)).toEqual(["P", "Q2"]);
});

test("activeTab은 고른 팩의 탭을 돌려주고, 팩이나 탭이 사라지면 null", () => {
  let s = apply([open("/a"), { type: "pack", workspaceId: "/a", manifest: PM }, { type: "pack", workspaceId: "/a", packId: "q", manifest: PM2 }]);
  s = reduce(s, { type: "local.packTab", workspaceId: "/a", tab: { packId: "q", tabId: "t" } });
  expect(activeTab(s)?.pack.id).toBe("q");
  expect(activeTab(s)?.tab.title).toBe("T");
  s = reduce(s, { type: "local.packTab", workspaceId: "/a", tab: { packId: "p", tabId: "t" } });
  expect(activeTab(s)).toBeNull();
});

test("useStore 셀렉터로 쓰는 값은 같은 상태에서 같은 참조를 돌려준다(무한 렌더 방지)", () => {
  const s = apply([open("/a")]);
  expect(secretsOf(s, "p")).toBe(secretsOf(s, "q"));
  expect(activePacks(s)).toBe(activePacks(s));
});

test("entry.result는 packId별로 캐시된다", () => {
  const s = apply([open("/a"), { type: "entry.result", workspaceId: "/a", packId: "p", entry: "w.html", html: "<p>1</p>" }, { type: "entry.result", workspaceId: "/a", packId: "q", entry: "w.html", html: "<p>2</p>" }]);
  expect(s.entries[entryKey("/a", "w.html", "p")]).toEqual({ html: "<p>1</p>" });
  expect(s.entries[entryKey("/a", "w.html", "q")]).toEqual({ html: "<p>2</p>" });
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

test("서브에이전트 도구 호출은 부모 도구 칩에 개수와 마지막 호출로 쌓이고, 부모가 없으면 버린다", () => {
  const s = inW([
    ev({ type: "tool", id: "t", name: "Task", status: "started", input: { description: "조사" } }),
    ev({ type: "subtool", parent: "t", name: "Read", input: { file_path: "/a/b.ts" } }),
    ev({ type: "subtool", parent: "t", name: "Grep", input: { pattern: "foo" } }),
    ev({ type: "subtool", parent: "없음", name: "Read" }),
  ]);
  expect(selectChat(s).messages).toEqual([
    { role: "tool", text: "Task", status: "running", toolId: "t", input: { description: "조사" }, sub: { count: 2, last: { name: "Grep", input: { pattern: "foo" } } } },
  ]);
  expect(selectChat(s).notice).toBeNull();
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
  expect(selectChat(s).messages.at(-1)).toMatchObject({ role: "user", text: "a" });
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
  expect(selectChat(s).messages.at(-1)).toMatchObject({ role: "user", text: "봐", images });
});

test("대기열 항목도 이미지를 들고 있다가 보낼 때 메시지에 붙인다", () => {
  const images = [{ data: "aGk=", mediaType: "image/png" }];
  let s = reduce(inW([]), { type: "local.queue.add", workspaceId: "/w", chatId: "main", text: "봐", images });
  expect(selectChat(s).queue).toEqual([{ text: "봐", images }]);
  s = reduce(s, { type: "local.queue.send", workspaceId: "/w", chatId: "main" });
  expect(selectChat(s).messages.at(-1)).toMatchObject({ role: "user", text: "봐", images });
});

test("git 상태와 열어 본 diff를 워크스페이스별로 저장한다", () => {
  let s = reduce(inW([]), { type: "git", workspaceId: "/w", status: { branch: "main", ahead: 0, behind: 0, files: [{ path: "a", xy: " M" }] } });
  expect(s.git["/w"]?.branch).toBe("main");
  s = reduce(s, { type: "git.diff", workspaceId: "/w", path: "a", diff: { path: "a", added: 1, removed: 0, hunks: [] } });
  expect(s.gitDiff["/w"]).toEqual({ path: "a", diff: { path: "a", added: 1, removed: 0, hunks: [] } });
  s = reduce(s, { type: "git.diff", workspaceId: "/w", path: "p.png", diff: null, image: { mediaType: "image/png", after: "eA==" } });
  expect(s.gitDiff["/w"]).toEqual({ path: "p.png", diff: null, image: { mediaType: "image/png", after: "eA==" } });
  s = reduce(s, { type: "git.diffAll", workspaceId: "/w", diffs: [{ path: "a", added: 1, removed: 0, hunks: [] }], truncated: true });
  expect(s.allDiffs["/w"]).toEqual({ diffs: [{ path: "a", added: 1, removed: 0, hunks: [] }], truncated: true });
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

test("채우기는 고른 채팅의 몫이 되고, 다른 채팅이 아직 받지 않은 글은 덮지 않는다", () => {
  let s = inW([]);
  const to = (activeChat: string) => (s = { ...s, workspaces: s.workspaces.map((w) => ({ ...w, activeChat })) });
  to("a");
  s = reduce(s, { type: "local.composerFill", text: "A의 글" });
  expect(s.composerFill?.key).toBe(chatKey("/w", "a"));
  to("b");
  s = reduce(s, { type: "local.composerFill", text: "B의 글" });
  expect(s.composerFill).toMatchObject({ key: chatKey("/w", "b"), text: "B의 글" });
  expect(s.composerFor).toEqual({ [chatKey("/w", "a")]: "A의 글" });
});

test("파일 탐색기 폴더 목록을 워크스페이스·폴더별로 저장한다", () => {
  let s = reduce(inW([]), { type: "tree", workspaceId: "/w", dir: "", names: ["src/", "a.md"] });
  s = reduce(s, { type: "tree", workspaceId: "/w", dir: "src/", names: [], error: "x" });
  expect(s.tree["/w"]).toEqual({ "": { names: ["src/", "a.md"] }, "src/": { names: [], error: "x" } });
});

test("열린 파일은 경로마다 따로 내용을 받는다(파일 탭 여러 개)", () => {
  let s = reduce(inW([]), { type: "file.view", workspaceId: "/w", path: "a.md", view: { kind: "text", text: "A", size: 1 } });
  s = reduce(s, { type: "file.view", workspaceId: "/w", path: "b.md", error: "없음" });
  expect(s.openFiles["/w"]).toEqual({ "a.md": { view: { kind: "text", text: "A", size: 1 } }, "b.md": { error: "없음" } });
  s = reduce(s, { type: "local.file.close", workspaceId: "/w", path: "a.md" });
  expect(s.openFiles["/w"]).toEqual({ "b.md": { error: "없음" } });
});

test("파일 저장: 저장 중 표시, 성공하면 새 내용, 실패하면 내용은 두고 오류만. 다른 파일에는 영향이 없다", () => {
  const A = { kind: "text" as const, text: "A", size: 1 };
  const B = { kind: "text" as const, text: "B", size: 1 };
  let s = reduce(inW([]), { type: "file.view", workspaceId: "/w", path: "a.md", view: A });
  s = reduce(s, { type: "file.view", workspaceId: "/w", path: "b.md", view: B });
  s = reduce(s, { type: "local.file.saving", workspaceId: "/w", path: "a.md" });
  expect(s.openFiles["/w"]!["a.md"]).toEqual({ view: A, saving: true });
  s = reduce(s, { type: "file.save", workspaceId: "/w", path: "a.md", error: "바뀜" });
  expect(s.openFiles["/w"]!["a.md"]).toEqual({ view: A, saveError: "바뀜" });
  s = reduce(s, { type: "local.file.saving", workspaceId: "/w", path: "a.md" });
  s = reduce(s, { type: "file.save", workspaceId: "/w", path: "a.md", view: B });
  expect(s.openFiles["/w"]).toEqual({ "a.md": { view: B }, "b.md": { view: B } });
});

test("응답이 끝나면 다시 읽을 파일: 어느 칸에든 열린 파일 탭 전부(겹치지 않게)", () => {
  const layout = splitPane(initialLayout(["c1"], "c1"), "p1", "vertical", "p2", "s1", { kind: "file", path: "a.ts" });
  const l2 = { ...layout, panes: { ...layout.panes, p1: { tabs: [...layout.panes.p1!.tabs, { kind: "file" as const, path: "b.ts" }, { kind: "file" as const, path: "a.ts" }], active: 0 } } };
  expect(openFilePaths(l2).map((f) => f.path).sort()).toEqual(["a.ts", "b.ts"]);
  expect(openFilePaths(undefined)).toEqual([]);
});

test("내용 검색: 찾는 중 표시, 지금 질문의 답만 받고, 빈 질문은 지운다", () => {
  const hit = { id: "s1", title: "t", updatedAt: 1, snippet: "…redis…" };
  let s = reduce(inW([]), { type: "local.history.search", workspaceId: "/w", query: "red" });
  expect(s.historySearch["/w"]).toEqual({ query: "red" });
  s = reduce(s, { type: "local.history.search", workspaceId: "/w", query: "redis" });
  // 입력이 바뀐 뒤 늦게 온 앞 질문의 답은 버린다.
  s = reduce(s, { type: "history.search", workspaceId: "/w", query: "red", hits: [] });
  expect(s.historySearch["/w"]).toEqual({ query: "redis" });
  s = reduce(s, { type: "history.search", workspaceId: "/w", query: "redis", hits: [hit] });
  expect(s.historySearch["/w"]).toEqual({ query: "redis", hits: [hit] });
  s = reduce(s, { type: "local.history.search", workspaceId: "/w", query: " " });
  expect(s.historySearch["/w"]).toBeUndefined();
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
  expect(c.messages).toMatchObject([{ role: "user", text: "안녕" }]);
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

test("앱을 다시 켜면 저장해 둔 채팅 탭을 되살려 sessionId·worktree로 이어 열고, 활성 탭도 그대로 둔다", () => {
  const s = apply([
    open("/w"),
    { type: "local.chats.restore", workspaceId: "/w", list: [{ id: "main", sessionId: "s1" }, { id: "c3" }, { id: "c4", sessionId: "s4", worktree: "ab12" }], active: "c3" },
  ]);
  expect(s.workspaces[0]).toMatchObject({ chats: ["main", "c3", "c4"], activeChat: "c3" });
  expect(selectChat(s).requested).toBe(true);
  expect(reopenChats(s, "/w", "claude")).toEqual([
    { type: "chat.open", harness: "claude", workspaceId: "/w", chatId: "main", resume: "s1" },
    { type: "chat.open", harness: "claude", workspaceId: "/w", chatId: "c3" },
    { type: "chat.open", harness: "claude", workspaceId: "/w", chatId: "c4", resume: "s4", worktree: "ab12" },
  ]);
});

test("채팅마다 하네스를 기억해 그 하네스로 다시 연다(저장했다 되살린 탭 포함)", () => {
  const s = apply([
    open("/w"),
    { type: "local.chat.new", workspaceId: "/w", chatId: "c2", harness: "codex" },
    { type: "local.chats.restore", workspaceId: "/w", list: [{ id: "c3", sessionId: "s3", harness: "codex" }], active: "c3" },
  ]);
  expect(selectChat(s, "c2").harness).toBe("codex");
  // 되살린 탭(c3)은 stale이라 다시 열고, 새로 연 c2는 아직 열리는 중이라 빠진다. 하네스를 안 적은 탭은 기본값.
  expect(reopenChats(s, "/w", "claude").map((m) => [m.chatId, m.harness])).toEqual([["c3", "codex"]]);
  const lost = reduce(s, { type: "local.chats.restore", workspaceId: "/w", list: [{ id: "c4" }], active: "c4" });
  expect(reopenChats(lost, "/w", "claude").find((m) => m.chatId === "c4")?.harness).toBe("claude");
});

test("갈라지기: 세션이 있는 Claude 채팅만, 같은 worktree에서 그 세션을 갈라 연다", () => {
  let s = inW([{ type: "local.harness", id: "claude" }, ev({ type: "done", sessionId: "s1" })]);
  expect(forkOpen(s, "/w", "main", "c9")).toEqual({ type: "chat.open", harness: "claude", workspaceId: "/w", chatId: "c9", resume: "s1", fork: true });
  s = reduce(s, { type: "local.chat.new", workspaceId: "/w", chatId: "c2", harness: "codex", worktree: "ab" });
  s = reduce(s, { type: "chat.event", workspaceId: "/w", chatId: "c2", event: { type: "done", sessionId: "s2" } });
  expect(forkOpen(s, "/w", "c2", "c9")).toBeNull();
  s = reduce(s, { type: "local.chat.new", workspaceId: "/w", chatId: "c3", worktree: "cd" });
  expect(forkOpen(s, "/w", "c3", "c9")).toBeNull();
  s = reduce(s, { type: "chat.event", workspaceId: "/w", chatId: "c3", event: { type: "done", sessionId: "s3" } });
  expect(forkOpen(s, "/w", "c3", "c9")).toMatchObject({ resume: "s3", worktree: "cd", fork: true });
});

test("pack(manifest:null)을 받으면 그 워크스페이스에는 팩이 없다", () => {
  const after = reduce(apply([open("/w")]), { type: "pack", workspaceId: "/w", manifest: null });
  expect(activePacks(after)).toEqual([]);
});

test("만들기 직후 보낼 첫 메시지는 워크스페이스별로 쌓이고 보낸 뒤 지워진다", () => {
  let s = apply([open("/w")]);
  s = reduce(s, { type: "local.first", workspaceId: "/w", text: "원룸 월세 관리" });
  expect(s.firstMessage).toEqual({ "/w": "원룸 월세 관리" });
  s = reduce(s, { type: "local.first", workspaceId: "/w", text: null });
  expect(s.firstMessage).toEqual({});
});

test("local.user에 chatId를 주면 활성이 아닌 그 채팅에 메시지가 쌓이고 selectChat(s, id)로 읽힌다", () => {
  const s = inW([{ type: "local.chat.new", workspaceId: "/w", chatId: "c2" }, { type: "local.user", text: "첫째에게", chatId: "main" }]);
  expect(selectChat(s, "main").messages.map((m) => m.text)).toEqual(["첫째에게"]);
  expect(selectChat(s).messages).toEqual([]);
});

test("폰이 연 채팅의 에이전트와 모델, 폰에서 보낸 사진을 맥 화면이 따라간다", () => {
  const images = [{ data: "AAAA", mediaType: "image/png" }];
  const c = selectChat(inW([
    { type: "chat.settings", workspaceId: "/w", chatId: "main", harness: "codex", settings: { model: "m", permissionMode: "plan" } },
    { type: "chat.user", workspaceId: "/w", chatId: "main", text: "봐", from: "phone", images },
  ]));
  expect(c.harness).toBe("codex");
  expect(c.settings).toEqual({ model: "m", permissionMode: "plan" });
  expect(c.messages.at(-1)).toMatchObject({ role: "user", text: "봐", images });
});

test("폰에서 보낸 글(chat.user)은 사용자 메시지로 들어가고 응답 중이 된다", () => {
  const s = inW([{ type: "chat.user", workspaceId: "/w", chatId: "main", text: "폰에서", from: "phone" }, ev(text("답"))]);
  expect(selectChat(s).messages).toMatchObject([{ role: "user", text: "폰에서" }, { role: "assistant", text: "답" }]);
  expect(selectChat(inW([{ type: "chat.user", workspaceId: "/w", chatId: "main", text: "q", from: "phone" }])).streaming).toBe(true);
});

test("phone.pair 응답은 폰 연결 링크로 저장된다", () => {
  const s = apply([{ type: "phone.pair", link: "gaon://pair?x", expiresAt: 9 }]);
  expect(s.phonePair).toEqual({ link: "gaon://pair?x", expiresAt: 9 });
});

test("커밋 칸: 제안 메시지가 초안이 되고, 커밋에 성공하면 비우고, 실패하면 초안을 두고 이유를 보인다", () => {
  const busy = (busy: "commit" | "suggest"): LocalMsg => ({ type: "local.git.busy", workspaceId: "/w", busy });
  let s = inW([{ type: "local.git.draft", workspaceId: "/w", draft: "손으로" }, busy("suggest")]);
  expect(s.commitBox["/w"]).toEqual({ draft: "손으로", busy: "suggest" });
  s = reduce(s, { type: "git.suggest", workspaceId: "/w", message: "feat: 제안" });
  expect(s.commitBox["/w"]).toEqual({ draft: "feat: 제안" });
  s = reduce(reduce(s, busy("commit")), { type: "git.commit", workspaceId: "/w", error: "nothing to commit" });
  expect(s.commitBox["/w"]).toEqual({ draft: "feat: 제안", error: "nothing to commit" });
  s = reduce(reduce(s, busy("commit")), { type: "git.commit", workspaceId: "/w" });
  expect(s.commitBox["/w"]).toEqual({ draft: "" });
  // 제안이 실패해도 쓰던 초안은 지우지 않는다.
  s = reduce(reduce(s, { type: "local.git.draft", workspaceId: "/w", draft: "쓰던 것" }), { type: "git.suggest", workspaceId: "/w", error: "올린 변경이 없습니다" });
  expect(s.commitBox["/w"]).toEqual({ draft: "쓰던 것", error: "올린 변경이 없습니다" });
});

test("worktree 채팅은 이름을 기억해 재연결 때 같은 worktree로 다시 열고, chat.ready의 가지 이름을 보여 준다", () => {
  let s = inW([{ type: "local.chat.new", workspaceId: "/w", chatId: "c2", worktree: "ab12cd34" }]);
  s = reduce(s, { type: "chat.ready", workspaceId: "/w", chatId: "c2", worktree: { cwd: "/wt/w/ab12cd34", branch: "gaon/ab12cd34" } });
  expect(s.chats[chatKey("/w", "c2")]!.worktree).toEqual({ name: "ab12cd34", branch: "gaon/ab12cd34", cwd: "/wt/w/ab12cd34" });
  s = reduce(s, { type: "local.connected", connected: false });
  expect(reopenChats(s, "/w", "claude")).toContainEqual({ type: "chat.open", harness: "claude", workspaceId: "/w", chatId: "c2", worktree: "ab12cd34" });
});

test("워크스페이스를 열며 받은 pack은 되살린 채팅의 sessionId를 지우지 않는다", () => {
  const s = apply([open("/a"), { type: "local.chats.restore", workspaceId: "/a", list: [{ id: "main", sessionId: "s1" }], active: "main" }, { type: "pack", workspaceId: "/a", manifest: PM, opened: true }]);
  expect(selectChat(s).sessionId).toBe("s1");
});

test("지난 세션을 이어 연 탭은 보낸 글이 없어도 sessionId를 갖는다(껐다 켜도 이어진다)", () => {
  const s = apply([open("/a"), { type: "local.chat.new", workspaceId: "/a", chatId: "c1", sessionId: "s9" }]);
  expect(s.chats[chatKey("/a", "c1")]?.sessionId).toBe("s9");
});

test("일반 채팅 워크스페이스는 chat으로 표시한다", () => {
  const s = apply([{ type: "workspace.ready", dir: "/c", workspaceId: "/c", chat: true }, open("/a")]);
  expect(s.workspaces.map((w) => !!w.chat)).toEqual([true, false]);
});

test("목표는 채팅마다 하나: 새 목표가 보이고, 늦게 온 옛 목표의 알림은 덮지 않는다", () => {
  const goal = (id: string, createdAt: number, status: "running" | "stopped"): Goal => ({
    id, workspaceId: "/w", chatId: "main", cwd: "/w", text: id, autonomy: "ask-user", model: "sonnet",
    step: 0, maxSteps: 30, costUsd: 0, status, log: [], createdAt, updatedAt: createdAt,
  });
  const update = (g: Goal): ServerMsg => ({ type: "goal.update", goal: g });
  const s = inW([update(goal("새", 2, "running")), update(goal("옛", 1, "stopped"))]);
  expect(s.goals[chatKey("/w", "main")]?.id).toBe("새");
  const listed = inW([{ type: "goal.list", workspaceId: "/w", goals: [goal("옛", 1, "stopped"), goal("새", 2, "running")] }]);
  expect(listed.goals[chatKey("/w", "main")]?.id).toBe("새");
});

test("목표 기록은 워크스페이스별로 전부 남고 같은 목표는 덮어쓴다", () => {
  const g = (id: string, costUsd: number) => ({ id, workspaceId: "/w", chatId: "main", text: id, status: "done", costUsd, createdAt: 1 }) as Goal;
  const s = inW([
    { type: "goal.list", workspaceId: "/w", goals: [g("a", 1), g("b", 2)] },
    { type: "goal.update", goal: g("b", 3) },
  ]);
  expect(s.goalHistory["/w"]!.map((x) => [x.id, x.costUsd])).toEqual([["a", 1], ["b", 3]]);
});

test("읽어 온 이슈는 워크스페이스별로 마지막 것을 담는다", () => {
  const issue = { number: 12, title: "로그인 실패", body: "재현", url: "https://github.com/a/b/issues/12" };
  const s = inW([{ type: "git.issue", workspaceId: "/w", number: 12, issue }]);
  expect(s.gitIssue["/w"]).toEqual({ number: 12, issue });
});

test("서버가 연 worktree 채팅도 worktree를 기억해 다시 연결할 때 같은 worktree로 연다", () => {
  let s = apply([open("/w"), { type: "chat.ready", workspaceId: "/w", chatId: "sq-1-one", worktree: { cwd: "/wt/w/one", branch: "gaon/one" } }]);
  expect(s.chats[chatKey("/w", "sq-1-one")]?.worktree).toEqual({ name: "one", branch: "gaon/one", cwd: "/wt/w/one" });
  s = reduce(s, { type: "local.connected", connected: false });
  expect(reopenChats(s, "/w", "claude").find((m) => m.chatId === "sq-1-one")).toMatchObject({ worktree: "one" });
});

test("squad.update는 같은 id를 바꾸고 새 id는 더한다, squad.list는 목록을 바꾼다", () => {
  const sq: Squad = { id: "s1", workspaceId: "/w", text: "t", tasks: [], maxParallel: 3, costUsd: 0, status: "planning", createdAt: 1, updatedAt: 1 };
  let s = apply([{ type: "squad.update", squad: sq }, { type: "squad.update", squad: { ...sq, status: "awaiting-approval" } }, { type: "squad.update", squad: { ...sq, id: "s2" } }]);
  expect(s.squads["/w"]?.map((x) => [x.id, x.status])).toEqual([["s1", "awaiting-approval"], ["s2", "planning"]]);
  s = reduce(s, { type: "squad.list", workspaceId: "/w", squads: [{ ...sq, id: "s3" }] });
  expect(s.squads["/w"]?.map((x) => x.id)).toEqual(["s3"]);
});

test("worktree 파일은 원래 폴더 파일과 따로 둔다(트리·내용·초안·빠른 열기)", () => {
  const A = { kind: "text" as const, text: "A", size: 1 };
  let s = reduce(inW([]), { type: "tree", workspaceId: "/w", dir: "", names: ["x.ts"], worktree: "wt1" });
  s = reduce(s, { type: "file.view", workspaceId: "/w", path: "a.ts", view: A, worktree: "wt1" });
  s = reduce(s, { type: "local.file.draft", workspaceId: "/w", path: "a.ts", draft: { base: "A", text: "B" }, worktree: "wt1" });
  s = reduce(s, { type: "files.all", workspaceId: "/w", paths: ["x.ts"], worktree: "wt1" });
  const k = fileRootKey("/w", "wt1");
  expect(s.tree[k]).toEqual({ "": { names: ["x.ts"] } });
  expect(s.openFiles[k]).toEqual({ "a.ts": { view: A } });
  expect(s.drafts[k]).toEqual({ "a.ts": { base: "A", text: "B" } });
  expect(s.allFiles[k]).toEqual({ paths: ["x.ts"] });
  expect(s.tree["/w"]).toBeUndefined();
  expect(s.drafts["/w"]).toBeUndefined();
  expect(fileRootKey("/w")).toBe("/w");
});

test("파일 탐색기는 보고 있는 채팅의 worktree(없으면 원래 폴더)를 본다. 직접 고른 곳은 채팅을 바꿀 때까지", () => {
  let s = reduce(inW([{ type: "chat.ready", workspaceId: "/w", chatId: "main" }]), { type: "local.chat.new", workspaceId: "/w", chatId: "c2", worktree: "ab12" });
  expect(fileRootOf(s, "/w")).toBe("ab12");
  s = reduce(s, { type: "local.fileRoot", workspaceId: "/w" });
  expect(fileRootOf(s, "/w")).toBeUndefined();
  s = reduce(s, { type: "local.chat.select", workspaceId: "/w", chatId: "main" });
  expect(fileRootOf(s, "/w")).toBeUndefined();
  s = reduce(s, { type: "local.fileRoot", workspaceId: "/w", worktree: "ab12" });
  expect(fileRootOf(s, "/w")).toBe("ab12");
  s = reduce(s, { type: "local.chat.select", workspaceId: "/w", chatId: "c2" });
  expect(fileRootOf(s, "/w")).toBe("ab12");
  s = reduce(s, { type: "local.chat.select", workspaceId: "/w", chatId: "main" });
  expect(fileRootOf(s, "/w")).toBeUndefined();
});

test("stats는 앱 CPU·메모리를 그대로 담는다", () => {
  expect(apply([{ type: "stats", cpu: 12.5, memMb: 640 }]).stats).toEqual({ cpu: 12.5, memMb: 640 });
  expect(initialState().stats).toBeNull();
});

test("메시지 시각: 이번 실행에 보낸 글·시작된 답에만 at, 이어 붙는 글은 처음 시각 유지, 지난 기록에는 없다", () => {
  const before = Date.now();
  let s = apply([open("/w"), { type: "local.user", text: "질문" }, ev({ type: "text", text: "답" })]);
  const [q, a] = selectChat(s, "main").messages;
  expect(q!.at).toBeGreaterThanOrEqual(before);
  expect(a!.at).toBeGreaterThanOrEqual(before);
  s = reduce(s, ev({ type: "text", text: " 이어서" }));
  expect(selectChat(s, "main").messages[1]).toEqual({ role: "assistant", text: "답 이어서", at: a!.at });
  s = reduce(s, { type: "chat.transcript", workspaceId: "/w", chatId: "main", items: [{ type: "user", text: "옛 질문" }, { type: "text", text: "옛 답" }] });
  expect(selectChat(s, "main").messages.map((m) => m.at)).toEqual([undefined, undefined]);
});

test("채팅 비용: 턴마다 온 costUsd(실패한 턴 포함)를 더한다", () => {
  const s = apply([open("/w"), ev({ type: "done", costUsd: 0.25 }), ev({ type: "done" }), ev({ type: "error", kind: "failed", message: "x", costUsd: 0.5 })]);
  expect(selectChat(s, "main").cost).toBe(0.75);
});

test("branches 응답을 워크스페이스별로 둔다", () => {
  const list = [{ name: "main", remote: false, checkedOut: true }];
  const s = apply([open("/w"), { type: "branches", workspaceId: "/w", list }]);
  expect(s.branches["/w"]).toEqual(list);
});

test("git.issues 응답은 워크스페이스별로 담는다(null이면 못 읽음)", () => {
  const card = { number: 1, title: "t", state: "open" as const, labels: [], assignees: [], url: "https://github.com/a/b/issues/1" };
  const s = inW([{ type: "git.issues", workspaceId: "/w", issues: [card] }, { type: "git.issues", workspaceId: "/x", issues: null }]);
  expect(s.gitIssues).toEqual({ "/w": [card], "/x": null });
});

test("ssh.hosts 응답을 담는다(받기 전에는 null)", () => {
  expect(initialState().sshHosts).toBeNull();
  expect(apply([{ type: "ssh.hosts", hosts: ["dev-box"] }]).sshHosts).toEqual(["dev-box"]);
});

test("bots 응답을 담는다(받기 전에는 null)", () => {
  expect(initialState().bots).toBeNull();
  const list = [{ platform: "telegram" as const, running: false, hasToken: true }];
  expect(apply([{ type: "bots", list }]).bots).toEqual(list);
});

test("채팅을 터미널로 보면 세션 id를 기억하고, 재연결 때 채팅으로 다시 열지 않으며, 저장·복원된다", () => {
  let s = inW([{ type: "chat.ready", workspaceId: "/w", chatId: "main" }, { type: "local.chat.term", workspaceId: "/w", chatId: "main", term: { id: "t1", session: "s1" } }]);
  expect(selectChat(s)).toMatchObject({ ready: false, requested: true, sessionId: "s1", term: { id: "t1" } });
  const saved = pickLayout(s).chats!["/w"]!;
  expect(saved.list).toEqual([{ id: "main", sessionId: "s1", term: "t1" }]);
  s = reduce(s, { type: "local.connected", connected: false });
  expect(reopenChats(s, "/w", "claude")).toEqual([]);
  const restored = inW([{ type: "local.chats.restore", workspaceId: "/w", ...saved }]);
  expect(selectChat(restored)).toMatchObject({ sessionId: "s1", term: { id: "t1" } });
  expect(reopenChats(restored, "/w", "claude")).toEqual([]);
});

test("채팅으로 되돌리면 세션을 유지하고, 터미널에서 대화가 없었으면(fresh) 세션 id를 버린다", () => {
  const back = inW([{ type: "local.chat.term", workspaceId: "/w", chatId: "main", term: { id: "t1", session: "s1" } }, { type: "local.chat.term", workspaceId: "/w", chatId: "main", term: null }]);
  expect(selectChat(back).term).toBeUndefined();
  expect(selectChat(back)).toMatchObject({ requested: true, ready: false });
  expect(selectChat(reduce(back, { type: "chat.ready", workspaceId: "/w", chatId: "main" })).sessionId).toBe("s1");
  expect(selectChat(reduce(back, { type: "chat.ready", workspaceId: "/w", chatId: "main", fresh: true })).sessionId).toBeUndefined();
});

test("새 채팅은 기본 설정으로 시작하고, 이미 설정이 있는 채팅은 덮지 않는다", () => {
  const settings = { permissionMode: "bypassPermissions" as const };
  expect(selectChat(inW([{ type: "local.chat.new", workspaceId: "/w", chatId: "c1", settings }])).settings).toEqual(settings);
  expect(selectChat(inW([{ type: "local.chatRequested", settings }])).settings).toEqual(settings);
  const kept = inW([{ type: "local.chat.configure", workspaceId: "/w", chatId: "main", settings: { permissionMode: "default" } }, { type: "local.chatRequested", settings }]);
  expect(selectChat(kept).settings).toEqual({ permissionMode: "default" });
});

test("checkpoint 이벤트는 응답 중 상태와 메시지를 건드리지 않는다", () => {
  const before = inW([ev(text("답"))]);
  expect(reduce(before, ev({ type: "checkpoint", uuid: "u-1" })).chats).toEqual(before.chats);
});

test("phone.devices는 목록을 바꾸고, 이 창의 링크로 붙었을 때만 연결됨으로 표시한다", () => {
  const list = [{ id: "d", name: "내 폰", terminal: false, online: true }];
  const pair = { type: "phone.pair", link: "gaon://pair?x", expiresAt: 9, pairId: "p1" } as const;
  let s = apply([pair, { type: "phone.devices", list, paired: { pairId: "다른 창", name: "남의 폰" } }]);
  expect(s.phones).toEqual(list);
  expect(s.phonePair?.paired).toBeUndefined();
  s = reduce(s, { type: "phone.devices", list, paired: { pairId: "p1", name: "내 폰" } });
  expect(s.phonePair?.paired).toBe("내 폰");
  // 이어지는 접속 알림이 연결됨 표시를 지우지 않는다.
  s = reduce(s, { type: "phone.devices", list });
  expect(s.phonePair?.paired).toBe("내 폰");
  // 새 링크는 다시 기다리는 상태다.
  expect(reduce(s, { ...pair, pairId: "p2" }).phonePair?.paired).toBeUndefined();
  expect(reduce(s, { type: "local.phonePair.clear" }).phonePair).toBeNull();
});

test("폰에서 답한 권한 요청(permission.done)은 맥의 카드도 치운다", () => {
  const ask = (id: string) => ({ type: "permission.request", workspaceId: "/a", chatId: "main", id, tool: "Bash" }) as const;
  const s = apply([open("/a"), { type: "chat.ready", workspaceId: "/a", chatId: "main" }, ask("p1"), ask("p2"), { type: "permission.done", workspaceId: "/a", chatId: "main", id: "p1" }]);
  expect(Object.values(s.chats).flatMap((c) => c.pendingPermissions.map((p) => p.id))).toEqual(["p2"]);
});

test("goal.refine 결과는 워크스페이스별로 둔다", () => {
  const s = apply([{ type: "goal.refine", workspaceId: "/w", id: "1", text: "다듬음" }]);
  expect(s.goalRefined["/w"]).toEqual({ id: "1", text: "다듬음", error: undefined });
  const hinted = apply([{ type: "goal.refine", workspaceId: "/w", id: "2", text: "다듬음", relayHint: { relay: true, reason: "길다" } }]);
  expect(hinted.goalRefined["/w"]!.relayHint).toEqual({ relay: true, reason: "길다" });
});

test("이어달리기: 단계 대화는 탭을 만들지 않고 따로 쌓이며, 읽기 전에 온 항목은 버린다", () => {
  let s = reduce(initialState(), { type: "workspace.ready", workspaceId: "/r", dir: "/r" });
  const item = { type: "relay.item", workspaceId: "/r", chatId: "main", goalId: "g", run: 0, item: { type: "text", text: "이어" } } as const;
  expect(reduce(s, item).relayLogs).toEqual({});
  s = reduce(s, { type: "relay.log", workspaceId: "/r", goalId: "g", run: 0, items: [{ type: "user", text: "첫 지시" }] });
  s = reduce(s, item);
  expect(s.relayLogs["g:0"]!.messages.map((m) => m.text)).toEqual(["첫 지시", "이어"]);
  expect(s.workspaces[0]!.chats).toEqual([]);
  expect(s.chats).toEqual({});
});

test("pack.skipped는 닫기 전까지 남고, chat.ready가 지우지 않는다", () => {
  let s = apply([open("/a"), { type: "pack.skipped", workspaceId: "/a", packId: "p", files: ["goals.md"] }, { type: "chat.ready", workspaceId: "/a", chatId: "main" }]);
  expect(s.packSkipped).toEqual({ workspaceId: "/a", packId: "p", files: ["goals.md"] });
  s = reduce(s, { type: "local.packSkipped.dismiss" });
  expect(s.packSkipped).toBeNull();
});

test("keepChats인 팩 반영·제거는 채팅을 비우지 않는다(MCP 없는 팩)", () => {
  let s = apply([open("/a"), { type: "chat.ready", workspaceId: "/a", chatId: "main" }, { type: "pack", workspaceId: "/a", manifest: PM, keepChats: true }]);
  expect(s.chats["/a\nmain"]).toBeDefined();
  s = reduce(s, { type: "pack.detached", workspaceId: "/a", packId: "p", keepChats: true });
  expect(s.chats["/a\nmain"]).toBeDefined();
  expect(activePacks(s)).toEqual([]);
});

test("tool.added는 열 탭과 새 스킬을, tool.choose는 고를 팩을, workspace.loaded는 다 받았다는 것을 적는다", () => {
  let s = apply([open("/a"), { type: "tool.added", workspaceId: "/a", packId: "p", tabId: "t" }, { type: "tool.added", workspaceId: "/a", packId: "p", skills: ["hex"], codex: true }]);
  expect(s.openTool).toEqual({ workspaceId: "/a", packId: "p", tabId: "t" });
  expect(s.toolSkills).toEqual({ skills: ["hex"], codex: true });
  expect(s.packsLoaded["/a"]).toBeUndefined();
  s = reduce(reduce(s, { type: "workspace.loaded", workspaceId: "/a" }), { type: "tool.choose", workspaceId: "/a", draftId: "d1", title: "x", packs: [{ id: "my-1", name: "하나" }] });
  expect(s.packsLoaded["/a"]).toBe(true);
  expect(s.toolChoice?.packs).toHaveLength(1);
});

test("tool.pending은 워크스페이스별 남은 도구 전체를 갈아 끼운다", () => {
  let s = apply([open("/a"), { type: "tool.pending", workspaceId: "/a", items: [{ id: "d1", title: "x" }] }]);
  expect(s.pendingTools["/a"]).toEqual([{ id: "d1", title: "x" }]);
  s = reduce(s, { type: "tool.pending", workspaceId: "/a", items: [] });
  expect(s.pendingTools["/a"]).toEqual([]);
});

test("묶어서 저장 창: 닫았거나 다른 폴더의 창에 온 답은 버리고, 뒤로 가면 미리 보기를 지운다", () => {
  const items = [{ id: "screen:p:a", kind: "screen" as const, name: "a", pack: "p" }];
  const preview = { commands: [], commitTools: [], scripts: [], notices: [], fingerprint: "f" };
  const closed = reduce(initialState(), { type: "bundle.items", workspaceId: "w", items });
  expect(closed.bundle).toBeNull();
  let s = reduce(initialState(), { type: "local.bundle.open", workspaceId: "w" });
  s = reduce(s, { type: "bundle.items", workspaceId: "w", items });
  expect(reduce(s, { type: "bundle.preview", workspaceId: "other", preview }).bundle!.preview).toBeUndefined();
  s = reduce(s, { type: "bundle.preview", workspaceId: "w", preview });
  s = reduce(s, { type: "bundle.preview", workspaceId: "w", error: "바뀌었습니다" });
  expect(s.bundle).toMatchObject({ preview, error: "바뀌었습니다" });
  expect(reduce(s, { type: "local.bundle.back" }).bundle).toEqual({ workspaceId: "w", items });
  expect(reduce(s, { type: "bundle.saved", workspaceId: "w", name: "묶음" }).bundle!.saved).toBe("묶음");
});

test("DB 도구 줄은 끝날 때 접속 이름·행 수·시간을 받는다", () => {
  const db = { connId: "c1", name: "로컬", rows: 2, ms: 5 };
  const s = inW([ev({ type: "tool", id: "1", name: "mcp__gaon_db__query", status: "started", input: { sql: "SELECT 1" } }), ev({ type: "tool", id: "1", name: "", status: "completed", db })]);
  expect(selectChat(s).messages).toMatchObject([{ role: "tool", status: "done", db }]);
});

test("터미널 글은 지금 채팅 입력창에 넣고, 넣을 채팅이 없거나 그 터미널 자신이면 이유를 돌려준다", () => {
  const before = useStore.getState();
  const to = (termId: string, workspaceId: string, text: string) => useStore.getState().terminalToChat(termId, workspaceId, text);
  try {
    useStore.setState(initialState());
    expect(to("t1", "/w", "ls")).toBe("넣을 채팅이 없습니다");
    useStore.setState(inW([{ type: "chat.ready", workspaceId: "/w", chatId: "main" }]));
    expect(to("t1", "/other", "ls")).toBe("넣을 채팅이 없습니다");
    expect(to("t1", "/w", " \n")).toBe("넣을 글이 없습니다");
    expect(useStore.getState().composerFill).toBeNull();
    expect(to("t1", "/w", "ls")).toBeUndefined();
    expect(useStore.getState().composerFill?.text).toBe("```\nls\n```");
    useStore.setState(reduce(useStore.getState(), { type: "local.chat.term", workspaceId: "/w", chatId: "main", term: { id: "t1", session: "s" } }));
    expect(to("t1", "/w", "ls")).toContain("이 터미널");
  } finally {
    useStore.setState(before, true);
  }
});

test("chat.tool 답은 그 도구 줄에만 결과를 붙인다(채팅과 단계 대화)", () => {
  const call: ChatEvent = { type: "tool", id: "t", name: "Bash", status: "started" };
  const at = { type: "chat.tool" as const, workspaceId: "/w", chatId: "main", id: "t" };
  let s = inW([ev(call), ev({ ...call, id: "u" })]);
  const results = () => selectChat(s).messages.map((m) => m.result);
  s = reduce(s, { ...at, name: "Bash", output: "파일들" });
  expect(results()).toEqual([{ output: "파일들" }, undefined]);
  s = reduce(s, at);
  expect(results()[0]).toEqual({ missing: true });
  s = reduce(s, { ...at, name: "mcp__gateway__x", hidden: true });
  expect(results()[0]).toEqual({ hidden: true });
  s = reduce(s, { type: "relay.log", workspaceId: "/w", goalId: "g", run: 1, items: [call] });
  s = reduce(s, { ...at, goalId: "g", run: 1, name: "Bash", output: "단계 결과" });
  expect(s.relayLogs["g:1"]!.messages[0]!.result).toEqual({ output: "단계 결과" });
  expect(results()[0]).toEqual({ hidden: true });
});
