import { expect, test } from "bun:test";
import { leaves } from "../terminal/layout";
import { type PaneTab, closeTab, initialLayout, moveTab, openTab, reconcile, revealTab, sameTab, splitPane, splitToEdge, tabKey, paneRects, showBeside, type PaneLayout } from "./model";

const chat = (chatId: string): PaneTab => ({ kind: "chat", chatId });
const pack = (packId: string, tabId: string): PaneTab => ({ kind: "pack", packId, tabId });

test("처음에는 패널 하나에 채팅 탭이 모두 들어 있고 활성 채팅이 선택돼 있다", () => {
  const l = initialLayout(["c1", "c2"], "c2");
  expect(leaves(l.root)).toEqual([l.focused]);
  expect(l.panes[l.focused]).toEqual({ tabs: [chat("c1"), chat("c2")], active: 1 });
});

test("탭을 열면 끝에 붙고 활성이 되며 그 패널이 포커스된다. 이미 있으면 새로 만들지 않는다", () => {
  const l0 = splitPane(initialLayout(["c1"], "c1"), "p1", "vertical", "p2", "s1");
  const l1 = openTab(l0, "p1", pack("fin", "dash"));
  expect(l1.panes.p1).toEqual({ tabs: [chat("c1"), pack("fin", "dash")], active: 1 });
  expect(l1.focused).toBe("p1");
  const l2 = openTab(openTab(l1, "p1", chat("c1")), "p2", pack("fin", "dash"));
  expect(l2.panes.p1).toEqual({ tabs: [chat("c1"), pack("fin", "dash")], active: 0 });
  expect(l2.panes.p2!.tabs).toEqual([pack("fin", "dash")]);
  expect(l2.focused).toBe("p2");
});

test("분할하면 원래 패널 옆에 새 패널이 생기고 포커스된다. 탭을 같이 주면 그 탭이 들어간다", () => {
  const l = splitPane(initialLayout(["c1"], "c1"), "p1", "horizontal", "p2", "s1", pack("fin", "dash"));
  expect(leaves(l.root)).toEqual(["p1", "p2"]);
  expect(l.root.type === "split" && l.root.direction).toBe("horizontal");
  expect(l.panes.p2).toEqual({ tabs: [pack("fin", "dash")], active: 0 });
  expect(l.focused).toBe("p2");
});

test("탭을 닫으면 활성이 범위 안으로 당겨진다", () => {
  const l = openTab(openTab(initialLayout(["c1"], "c1"), "p1", chat("c2")), "p1", chat("c3"));
  expect(l.panes.p1!.active).toBe(2);
  const closed = closeTab(l, "p1", chat("c3"));
  expect(closed.panes.p1).toEqual({ tabs: [chat("c1"), chat("c2")], active: 1 });
});

test("마지막 탭을 닫으면 패널이 사라지고 형제가 자리를 채운다. 마지막 패널은 빈 채로 남는다", () => {
  const split2 = splitPane(initialLayout(["c1"], "c1"), "p1", "vertical", "p2", "s1", pack("fin", "dash"));
  const l = closeTab(split2, "p2", pack("fin", "dash"));
  expect(leaves(l.root)).toEqual(["p1"]);
  expect(Object.keys(l.panes)).toEqual(["p1"]);
  expect(l.focused).toBe("p1");
  const empty = closeTab(l, "p1", chat("c1"));
  expect(leaves(empty.root)).toEqual(["p1"]);
  expect(empty.panes.p1).toEqual({ tabs: [], active: 0 });
});

test("탭을 다른 패널로 옮긴다. 원래 패널이 비면 사라지고, 옮긴 패널이 포커스된다", () => {
  const l0 = splitPane(initialLayout(["c1", "c2"], "c1"), "p1", "vertical", "p2", "s1", pack("fin", "dash"));
  const l1 = moveTab(l0, "p1", "p2", chat("c2"));
  expect(l1.panes.p1).toEqual({ tabs: [chat("c1")], active: 0 });
  expect(l1.panes.p2).toEqual({ tabs: [pack("fin", "dash"), chat("c2")], active: 1 });
  expect(l1.focused).toBe("p2");
  const l2 = moveTab(l1, "p1", "p2", chat("c1"));
  expect(leaves(l2.root)).toEqual(["p2"]);
  expect(l2.panes.p2!.tabs).toEqual([pack("fin", "dash"), chat("c2"), chat("c1")]);
});

test("같은 패널 안에서 index 자리로 탭 순서를 바꾸고, 자기 자리에 놓으면 그대로 둔다", () => {
  const l0 = initialLayout(["c1", "c2", "c3"], "c1");
  const l1 = moveTab(l0, "p1", "p1", chat("c1"), 3);
  expect(l1.panes.p1).toEqual({ tabs: [chat("c2"), chat("c3"), chat("c1")], active: 2 });
  const l2 = moveTab(l1, "p1", "p1", chat("c1"), 0);
  expect(l2.panes.p1).toEqual({ tabs: [chat("c1"), chat("c2"), chat("c3")], active: 0 });
  expect(moveTab(l0, "p1", "p1", chat("c2"), 1)).toBe(l0);
  expect(moveTab(l0, "p1", "p1", chat("c2"), 2)).toBe(l0);
  expect(moveTab(l0, "p1", "p1", chat("c2"))).toBe(l0);
});

test("다른 패널로 옮길 때 index를 주면 그 자리에 끼운다", () => {
  const l0 = splitPane(initialLayout(["c1", "c2"], "c1"), "p1", "vertical", "p2", "s1", pack("fin", "dash"));
  const l1 = moveTab(l0, "p1", "p2", chat("c2"), 0);
  expect(l1.panes.p2).toEqual({ tabs: [chat("c2"), pack("fin", "dash")], active: 0 });
  expect(l1.focused).toBe("p2");
});

test("reconcile: 사라진 채팅·팩 탭은 빼고, 새 채팅은 포커스된 패널에 붙여 활성으로 만든다", () => {
  const l0 = splitPane(initialLayout(["c1", "c2"], "c1"), "p1", "vertical", "p2", "s1", pack("fin", "dash"));
  const l1 = reconcile(l0, ["c1", "c2", "c3"], [pack("fin", "dash")]);
  expect(l1.panes.p2).toEqual({ tabs: [pack("fin", "dash"), chat("c3")], active: 1 });
  const l2 = reconcile(l1, ["c1", "c3"], []);
  expect(l2.panes.p1).toEqual({ tabs: [chat("c1")], active: 0 });
  expect(leaves(l2.root)).toEqual(["p1", "p2"]);
  expect(l2.panes.p2).toEqual({ tabs: [chat("c3")], active: 0 });
});

test("diff 탭은 워크스페이스에 하나고 reconcile이 지우지 않는다", () => {
  const l = revealTab(initialLayout(["c1"], "c1"), "p1", { kind: "diff" });
  expect(revealTab(l, "p1", { kind: "diff" }).panes.p1!.tabs).toEqual([chat("c1"), { kind: "diff" }]);
  expect(reconcile(l, ["c1"], [])).toBe(l);
  expect(tabKey({ kind: "diff" })).toBe("d");
});

test("reconcile: 바뀐 게 없으면 같은 객체를 돌려준다", () => {
  const l = splitPane(initialLayout(["c1"], "c1"), "p1", "vertical", "p2", "s1", pack("fin", "dash"));
  expect(reconcile(l, ["c1"], [pack("fin", "dash")])).toBe(l);
});

test("reconcile: 탭이 모두 사라져 빈 패널이 여럿이면 빈 패널은 접힌다", () => {
  const l = splitPane(initialLayout(["c1"], "c1"), "p1", "vertical", "p2", "s1", pack("fin", "dash"));
  const r = reconcile(l, ["c1"], []);
  expect(leaves(r.root)).toEqual(["p1"]);
  expect(r.focused).toBe("p1");
});

test("revealTab: 이미 어느 패널에 열려 있으면 거기를 활성·포커스하고, 없으면 지정한 패널에 연다", () => {
  const l0 = splitPane(initialLayout(["c1"], "c1"), "p1", "vertical", "p2", "s1", pack("fin", "dash"));
  const l1 = revealTab(l0, "p1", pack("fin", "dash"));
  expect(l1.focused).toBe("p2");
  expect(l1.panes.p1!.tabs).toEqual([chat("c1")]);
  const l2 = revealTab(l1, "p1", pack("fin", "list"));
  expect(l2.panes.p1!.tabs).toEqual([chat("c1"), pack("fin", "list")]);
  expect(l2.focused).toBe("p1");
});

test("splitToEdge: 오른쪽·아래는 새 패널이 뒤에, 왼쪽·위는 앞에 놓이고 탭이 그리로 옮겨진다", () => {
  const base = openTab(initialLayout(["c1"], "c1"), "p1", chat("c2"));
  const right = splitToEdge(base, "p1", "p1", "right", "p2", "s1", chat("c2"));
  expect(leaves(right.root)).toEqual(["p1", "p2"]);
  expect(right.root.type === "split" && right.root.direction).toBe("vertical");
  expect(right.panes.p1!.tabs).toEqual([chat("c1")]);
  expect(right.panes.p2!.tabs).toEqual([chat("c2")]);
  expect(right.focused).toBe("p2");
  const left = splitToEdge(base, "p1", "p1", "left", "p2", "s1", chat("c2"));
  expect(leaves(left.root)).toEqual(["p2", "p1"]);
  const top = splitToEdge(base, "p1", "p1", "top", "p2", "s1", chat("c2"));
  expect(leaves(top.root)).toEqual(["p2", "p1"]);
  expect(top.root.type === "split" && top.root.direction).toBe("horizontal");
});

test("splitToEdge: 탭이 하나뿐인 패널을 자기 가장자리로 끌면 아무 일도 없다", () => {
  const l = initialLayout(["c1"], "c1");
  expect(splitToEdge(l, "p1", "p1", "right", "p2", "s1", chat("c1"))).toBe(l);
});

test("splitToEdge: 다른 패널의 탭을 이쪽 가장자리로 끌어오면, 원래 패널이 비어 접힌다", () => {
  const l0 = splitPane(initialLayout(["c1"], "c1"), "p1", "vertical", "p2", "s1", pack("fin", "dash"));
  const l1 = splitToEdge(l0, "p2", "p1", "bottom", "p3", "s2", pack("fin", "dash"));
  expect(leaves(l1.root)).toEqual(["p1", "p3"]);
  expect(l1.panes.p3!.tabs).toEqual([pack("fin", "dash")]);
});

test("Claude 터미널 탭은 reconcile이 지우지 않는다(셸이 끝나도 탭은 남아 다시 시작할 수 있다)", () => {
  const term: PaneTab = { kind: "term", termId: "k1" };
  const l = openTab(initialLayout(["c1"]), "p1", term);
  expect(reconcile(l, ["c1"], [])).toBe(l);
});

test("파일 탭은 경로로 구분되고, reconcile이 지우지 않으며, 이미 열린 파일은 그 칸에서 다시 보여 준다", () => {
  const file = (path: string): PaneTab => ({ kind: "file", path });
  const l0 = splitPane(initialLayout(["c1"], "c1"), "p1", "vertical", "p2", "s1");
  const l1 = revealTab(l0, "p2", file("src/a.ts"));
  expect(l1.panes.p2!.tabs).toEqual([file("src/a.ts")]);
  expect(revealTab(l1, "p1", file("src/a.ts")).focused).toBe("p2");
  expect(revealTab(l1, "p1", file("src/b.ts")).panes.p1!.tabs).toEqual([chat("c1"), file("src/b.ts")]);
  expect(reconcile(l1, ["c1"], [])).toBe(l1);
  expect(tabKey(file("src/a.ts"))).not.toBe(tabKey(file("src/b.ts")));
  // worktree 안의 같은 경로는 다른 파일이다.
  expect(sameTab(file("src/a.ts"), { kind: "file", path: "src/a.ts", worktree: "wt1" })).toBe(false);
});

test("브라우저 칸 탭은 주소로 구분되고 reconcile이 지우지 않는다", () => {
  const web: PaneTab = { kind: "web", url: "http://localhost:3000/" };
  expect(tabKey(web)).toBe("w:http://localhost:3000/");
  const l = openTab(initialLayout(["c1"]), "p1", web);
  expect(reconcile(l, ["c1"], [])).toBe(l);
});

test("이슈 칸반 탭은 하나뿐이고 reconcile이 지우지 않는다", () => {
  const board: PaneTab = { kind: "issues" };
  expect(tabKey(board)).toBe("i");
  const l = openTab(initialLayout(["c1"]), "p1", board);
  expect(reconcile(l, ["c1"], [])).toBe(l);
});

test("칸 위치는 트리의 비율대로이고 경계선은 그 분할의 영역을 안다", () => {
  const leaf = (id: string) => ({ type: "leaf" as const, id });
  const { panes, dividers } = paneRects({ type: "split", id: "s1", direction: "vertical", ratio: 0.25, first: leaf("a"), second: { type: "split", id: "s2", direction: "horizontal", ratio: 0.5, first: leaf("b"), second: leaf("c") } });
  expect(panes).toEqual({ a: { x: 0, y: 0, w: 0.25, h: 1 }, b: { x: 0.25, y: 0, w: 0.75, h: 0.5 }, c: { x: 0.25, y: 0.5, w: 0.75, h: 0.5 } });
  expect(dividers.map((d) => [d.id, d.box])).toEqual([["s1", { x: 0, y: 0, w: 1, h: 1 }], ["s2", { x: 0.25, y: 0, w: 0.75, h: 1 }]]);
});

test("브라우저 칸을 둔 채 채팅을 옆에 보인다", () => {
  const web: PaneTab = { kind: "web", url: "http://localhost:3000/" };
  const chat: PaneTab = { kind: "chat", chatId: "main" };
  const one: PaneLayout = { root: { type: "leaf", id: "p1" }, focused: "p1", panes: { p1: { tabs: [chat, web], active: 1 } } };
  const split = showBeside(one, web, chat, "p2", "s1");
  expect(split.panes).toEqual({ p1: { tabs: [web], active: 0 }, p2: { tabs: [chat], active: 0 } });
  expect(split.focused).toBe("p2");
  expect(Object.keys(split.panes)).toEqual(["p1", "p2"]);
  // 이미 옆에 보이면 그대로, 뒤에 가려 있으면 그 칸에서 켠다.
  expect(showBeside(split, web, chat, "p3", "s2")).toBe(split);
  const hidden: PaneLayout = { ...split, panes: { ...split.panes, p2: { tabs: [chat, { kind: "diff" }], active: 1 } } };
  expect(showBeside(hidden, web, chat, "p3", "s2").panes.p2).toEqual({ tabs: [chat, { kind: "diff" }], active: 0 });
  expect(Object.keys(showBeside(hidden, web, chat, "p3", "s2").panes)).toEqual(["p1", "p2"]);
});

test("데이터베이스 탭은 여러 개를 열 수 있고 reconcile이 지우지 않는다", () => {
  const a = { kind: "db", dbId: "db-1" } as const, b = { kind: "db", dbId: "db-2" } as const;
  const l = reconcile(openTab(openTab(initialLayout(["main"]), "p1", a), "p1", b), ["main"], []);
  expect(l.panes.p1!.tabs).toEqual([{ kind: "chat", chatId: "main" }, a, b]);
});
