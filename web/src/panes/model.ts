import type { ChatSettings } from "../../../shared/protocol";
import { type PaneNode, leaves, removeLeaf, split } from "../terminal/layout";

/**
 * 채팅·팩·Claude 터미널 탭을 담는 패널 배치. 칸 나누기 트리는 터미널과 같은 PaneNode를 쓰고,
 * 칸(leaf)마다 자기 탭 줄(Pane)을 가진다. 순수 함수만 두어 상태 저장소와 화면이 따로 테스트된다.
 */
/**
 * term: Claude Code를 터미널로 띄운 탭. 배치가 직접 들고 있어 reconcile이 지우지 않는다.
 * session은 이 탭의 Claude 세션 id라 앱을 다시 켜면 그 대화를 이어 연다. resumed는 지난 세션을 골라 연 탭(이름 표시용).
 * file: 워크스페이스 기준 경로의 파일 편집 탭(worktree면 그 worktree 안). term처럼 배치가 직접 들고 있다.
 * diff: 바뀐 파일 전부를 한 화면에 보는 탭. 워크스페이스에 하나.
 */
export type PaneTab =
  | { kind: "chat"; chatId: string }
  | { kind: "pack"; packId: string; tabId: string }
  /** ssh가 있으면 그 Host로 접속한 원격 터미널, shell이면 일반 로그인 셸, 그 밖에는 Claude 터미널. */
  | { kind: "term"; termId: string; session?: string; resumed?: true; ssh?: string; shell?: true; /** 열 때의 기본 설정(모델·권한 등). */ settings?: ChatSettings }
  | { kind: "file"; path: string; worktree?: string }
  | { kind: "diff" }
  /** 로컬 개발 서버를 보는 브라우저 칸(localUrl로 거른 주소). */
  | { kind: "web"; url: string }
  /** 업무 앱 화면. 페이지는 탭 밖(WebApps)에 있어 탭을 옮기거나 닫아도 남는다. */
  | { kind: "app"; appId: string }
  /** GitHub 이슈 칸반. */
  | { kind: "issues" }
  /** 데이터베이스. 접속과 SQL은 db/store가 dbId로 들고 있고, 탭마다 DB 세션이 따로다. */
  | { kind: "db"; dbId: string };
export type Pane = { tabs: PaneTab[]; active: number };
export type PaneLayout = { root: PaneNode; focused: string; panes: Record<string, Pane> };

export const tabKey = (t: PaneTab) =>
  t.kind === "chat" ? `c:${t.chatId}` : t.kind === "term" ? `t:${t.termId}` : t.kind === "file" ? `f:${t.worktree ?? ""}:${t.path}` : t.kind === "diff" ? "d" : t.kind === "web" ? `w:${t.url}` : t.kind === "app" ? `a:${t.appId}` : t.kind === "issues" ? "i" : t.kind === "db" ? `db:${t.dbId}` : `p:${t.packId}/${t.tabId}`;

export const sameTab = (a: PaneTab, b: PaneTab) => tabKey(a) === tabKey(b);

export function initialLayout(chatIds: string[], activeChat?: string): PaneLayout {
  const active = Math.max(0, chatIds.indexOf(activeChat ?? ""));
  return { root: { type: "leaf", id: "p1" }, focused: "p1", panes: { p1: { tabs: chatIds.map((chatId) => ({ kind: "chat", chatId })), active } } };
}

/** 패널을 트리에서 빼고(마지막 패널이면 그대로) 포커스를 남은 첫 패널로 옮긴다. */
function withoutPane(l: PaneLayout, paneId: string): PaneLayout {
  const root = removeLeaf(l.root, paneId);
  if (!root) return l;
  const { [paneId]: _, ...panes } = l.panes;
  return { root, panes, focused: l.focused === paneId ? leaves(root)[0]! : l.focused };
}

export function openTab(l: PaneLayout, paneId: string, tab: PaneTab): PaneLayout {
  const pane = l.panes[paneId];
  if (!pane) return l;
  const at = pane.tabs.findIndex((t) => sameTab(t, tab));
  const next: Pane = at === -1 ? { tabs: [...pane.tabs, tab], active: pane.tabs.length } : { ...pane, active: at };
  return { ...l, focused: paneId, panes: { ...l.panes, [paneId]: next } };
}

export function closeTab(l: PaneLayout, paneId: string, tab: PaneTab): PaneLayout {
  const pane = l.panes[paneId];
  const at = pane?.tabs.findIndex((t) => sameTab(t, tab)) ?? -1;
  if (!pane || at === -1) return l;
  const tabs = pane.tabs.filter((_, i) => i !== at);
  const active = Math.max(0, Math.min(at < pane.active ? pane.active - 1 : pane.active, tabs.length - 1));
  const next = { ...l, panes: { ...l.panes, [paneId]: { tabs, active } } };
  return tabs.length === 0 ? withoutPane(next, paneId) : next;
}

/** paneId 옆(vertical = 오른쪽, horizontal = 아래)에 새 패널을 만들고 포커스한다. tab을 주면 그 탭으로 시작한다. */
export function splitPane(l: PaneLayout, paneId: string, direction: "vertical" | "horizontal", newPaneId: string, splitId: string, tab?: PaneTab): PaneLayout {
  if (!leaves(l.root).includes(paneId)) return l;
  return {
    root: split(l.root, paneId, direction, newPaneId, splitId),
    focused: newPaneId,
    panes: { ...l.panes, [newPaneId]: { tabs: tab ? [tab] : [], active: 0 } },
  };
}

/**
 * tab을 to 패널로 옮겨 활성으로 만든다. index는 옮기기 전 to의 탭 기준 끼울 자리(그 탭의 왼쪽)이고, 없으면 맨 끝에 붙인다.
 * 같은 패널이면 index 자리로 순서만 바꾼다.
 */
export function moveTab(l: PaneLayout, from: string, to: string, tab: PaneTab, index?: number): PaneLayout {
  const src = l.panes[from];
  const at = src?.tabs.findIndex((t) => sameTab(t, tab)) ?? -1;
  if (!src || !l.panes[to] || at === -1) return l;
  if (from === to) {
    // 자기 자리(바로 왼쪽이나 오른쪽 경계)에 놓으면 그대로.
    const pos = index === undefined ? at : index > at ? index - 1 : index;
    if (pos === at) return l;
    const tabs = src.tabs.filter((_, i) => i !== at);
    tabs.splice(pos, 0, tab);
    return { ...l, focused: to, panes: { ...l.panes, [to]: { tabs, active: pos } } };
  }
  const left = closeTab(l, from, tab);
  const dst = left.panes[to]!;
  const pos = Math.min(index ?? dst.tabs.length, dst.tabs.length);
  const tabs = [...dst.tabs];
  tabs.splice(pos, 0, tab);
  return { ...left, focused: to, panes: { ...left.panes, [to]: { tabs, active: pos } } };
}

/**
 * 실제 채팅·팩 탭 목록에 배치를 맞춘다: 사라진 탭을 빼고, 어느 패널에도 없는 새 채팅은 포커스된 패널에 붙여 활성으로 만들고,
 * 비게 된 패널은 접는다. 바뀐 게 없으면 같은 객체를 돌려준다(상태 갱신이 렌더를 되먹이지 않도록).
 */
export function reconcile(l: PaneLayout, chatIds: string[], packTabs: PaneTab[]): PaneLayout {
  const valid = (t: PaneTab) => (t.kind === "chat" ? chatIds.includes(t.chatId) : t.kind === "term" || t.kind === "file" || t.kind === "diff" || t.kind === "web" || t.kind === "app" || t.kind === "issues" || t.kind === "db" || packTabs.some((p) => sameTab(p, t)));
  let changed = false;
  const panes: Record<string, Pane> = {};
  for (const [id, pane] of Object.entries(l.panes)) {
    const tabs = pane.tabs.filter(valid);
    if (tabs.length === pane.tabs.length) {
      panes[id] = pane;
      continue;
    }
    changed = true;
    const was = pane.tabs[pane.active];
    const kept = was ? tabs.findIndex((t) => sameTab(t, was)) : -1;
    panes[id] = { tabs, active: kept !== -1 ? kept : Math.max(0, Math.min(pane.active, tabs.length - 1)) };
  }
  const shown = new Set(Object.values(panes).flatMap((p) => p.tabs.flatMap((t) => (t.kind === "chat" ? [t.chatId] : []))));
  const added = chatIds.filter((c) => !shown.has(c));
  const focus = panes[l.focused];
  if (added.length > 0 && focus) {
    changed = true;
    panes[l.focused] = { tabs: [...focus.tabs, ...added.map((chatId): PaneTab => ({ kind: "chat", chatId }))], active: focus.tabs.length + added.length - 1 };
  }
  if (!changed) return l;
  let next: PaneLayout = { ...l, panes };
  for (const id of leaves(next.root)) {
    if (next.panes[id]!.tabs.length === 0 && leaves(next.root).length > 1) next = withoutPane(next, id);
  }
  return next;
}

/** 탭이 이미 어느 패널에 열려 있으면 거기를 활성·포커스하고, 없으면 paneId에 연다(같은 탭을 두 패널에 중복해서 열지 않는다). */
export function revealTab(l: PaneLayout, paneId: string, tab: PaneTab): PaneLayout {
  const at = Object.entries(l.panes).find(([, p]) => p.tabs.some((t) => sameTab(t, tab)))?.[0];
  return openTab(l, at ?? paneId, tab);
}

/** 포커스된 패널에서 step(±1)만큼 옆 탭. 탭이 하나뿐이면 null. */
export type Edge = "left" | "right" | "top" | "bottom";

/** 칸 영역 전체를 1로 본 위치. */
export type Rect = { x: number; y: number; w: number; h: number };
export type Divider = { id: string; direction: "vertical" | "horizontal"; ratio: number; box: Rect };

/**
 * 트리의 칸 위치와 경계선. 칸을 중첩해 그리지 않고 나란히 놓기 위한 것이다: 그래야 나누거나 닫아도 남은 칸이
 * 다시 마운트되지 않는다(webview는 다시 마운트되면 페이지를 처음부터 읽는다).
 */
export function paneRects(node: PaneNode, box: Rect = { x: 0, y: 0, w: 1, h: 1 }): { panes: Record<string, Rect>; dividers: Divider[] } {
  if (node.type === "leaf") return { panes: { [node.id]: box }, dividers: [] };
  const row = node.direction === "vertical";
  const size = (row ? box.w : box.h) * node.ratio;
  const a = paneRects(node.first, row ? { ...box, w: size } : { ...box, h: size });
  const b = paneRects(node.second, row ? { ...box, x: box.x + size, w: box.w - size } : { ...box, y: box.y + size, h: box.h - size });
  return { panes: { ...a.panes, ...b.panes }, dividers: [{ id: node.id, direction: node.direction, ratio: node.ratio, box }, ...a.dividers, ...b.dividers] };
}

/** anchor 탭(브라우저 칸)을 그대로 두고 tab이 함께 보이게 한다. 같은 칸이면 오른쪽에 새 칸으로, 다른 칸이면 거기서 켠다. */
export function showBeside(l: PaneLayout, anchor: PaneTab, tab: PaneTab, newPaneId: string, splitId: string): PaneLayout {
  const holds = (t: PaneTab) => Object.entries(l.panes).find(([, p]) => p.tabs.some((x) => sameTab(x, t)))?.[0];
  const home = holds(anchor);
  const at = holds(tab);
  if (!home) return l;
  if (!at) return splitPane(l, home, "vertical", newPaneId, splitId, tab);
  if (at === home) return splitToEdge(l, home, home, "right", newPaneId, splitId, tab);
  const pane = l.panes[at]!;
  return sameTab(pane.tabs[pane.active]!, tab) ? l : openTab(l, at, tab);
}

function swapChildren(node: PaneNode, splitId: string): PaneNode {
  if (node.type === "leaf") return node;
  if (node.id === splitId) return { ...node, first: node.second, second: node.first };
  return { ...node, first: swapChildren(node.first, splitId), second: swapChildren(node.second, splitId) };
}

/** from 패널의 탭을 target 패널의 가장자리에 새 패널로 떼어 낸다(탭을 칸 가장자리로 끌 때). */
export function splitToEdge(l: PaneLayout, from: string, target: string, edge: Edge, newPaneId: string, splitId: string, tab: PaneTab): PaneLayout {
  const src = l.panes[from];
  if (!src?.tabs.some((t) => sameTab(t, tab)) || !leaves(l.root).includes(target)) return l;
  if (from === target && src.tabs.length === 1) return l;
  const direction = edge === "left" || edge === "right" ? "vertical" : "horizontal";
  let next = splitPane(l, target, direction, newPaneId, splitId);
  if (edge === "left" || edge === "top") next = { ...next, root: swapChildren(next.root, splitId) };
  return moveTab(next, from, newPaneId, tab);
}
