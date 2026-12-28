import { Bot, ChevronDown, Columns2, FileDiff, FileText, GitBranch, Globe, KanbanSquare, GitBranchPlus, History, LayoutPanelTop, Server, MessageSquare, Plus, Rows2, ShieldOff, SquareDashed, SquareTerminal, X } from "lucide-react";
import { useShellUi } from "../../shellUi";
import { useEffect, useMemo, useRef, useState, type DragEvent, type PointerEvent, type ReactNode } from "react";
import { create } from "zustand";
import { cn } from "@/lib/class-names";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from "../ui/dropdown-menu";
import { Chat } from "../../screens/Chat";
import { type Edge, type PaneLayout, type PaneTab, sameTab, tabKey, paneRects, type Divider } from "../../panes/model";
import { type RecentEntry, recentTabs, stepIndex, useRecent } from "../../panes/recent";
import { usePanes } from "../../panes/store";
import { shortcutFor } from "../../panes/shortcuts";
import { jumpToAttention } from "../../attention";
import { closeTarget, closeWarning, isCloseTabKey } from "../../panes/closeShortcut";
import { activePacks, activeWorkspaceView, chatKey, chatStatus, fileRootKey, useStore } from "../../store";
import { useTerminals } from "../../terminal/store";
import { TerminalView } from "../terminal/TerminalView";
import { StatusDot } from "../StatusDot";
import { PackTabView } from "./PackTabView";
import { ErrorBoundary } from "../ErrorBoundary";
import { FileTab } from "../FileTab";
import { AllDiffs } from "../AllDiffs";
import { WebPane } from "../WebPane";
import { IssueBoard } from "../IssueBoard";
import { packAccent } from "../../packAccent";
import { ago } from "../../ago";
import { chatHarnesses, harnessBadge } from "../../harness";

/** 끌고 있는 탭. 패널 안의 iframe·webview가 drag 이벤트를 삼키므로 끄는 동안에는 패널 위에 덮개를 씌운다. */
const useDrag = create<{ d: { from: string; tab: PaneTab } | null }>(() => ({ d: null }));

/** 팩 대표색 점. 같은 이름의 탭이 여러 팩에 있어도 구분된다. */
const Dot = ({ color }: { color: string }) => <span className="size-2 shrink-0 rounded-full" style={{ background: color }} />;

function drag(e: PointerEvent, move: (ev: globalThis.PointerEvent) => void) {
  e.preventDefault();
  const target = e.currentTarget as HTMLElement;
  target.setPointerCapture(e.pointerId);
  const up = () => {
    target.removeEventListener("pointermove", move);
    target.removeEventListener("pointerup", up);
  };
  target.addEventListener("pointermove", move);
  target.addEventListener("pointerup", up);
}

type Actions = { onSkill: () => void; onPack: () => void; onNewPack: () => void };
type Ctx = Actions & { workspaceId: string; layout: PaneLayout; chatIds: string[]; packs: ReturnType<typeof activePacks>; tabs: { pack: ReturnType<typeof activePacks>[number]; tab: ReturnType<typeof activePacks>[number]["manifest"]["tabs"][number] }[] };

/** 채팅·팩 탭을 칸마다 자기 탭 줄로 나눠 보여 준다(VS Code 편집기 그룹과 같은 방식). */
export function PaneArea(actions: Actions) {
  const w = useStore(activeWorkspaceView);
  const revealed = useStore((s) => s.revealed);
  const packs = useStore(activePacks);
  const layout = usePanes((s) => (w ? s.layouts[w.id] : undefined));
  // 채팅 위젯만 있는 팩 탭은 채팅 탭과 겹치므로 목록에서 뺀다.
  const tabs = useMemo(() => packs.flatMap((pack) => pack.manifest.tabs.filter((t) => !t.widgets.every((x) => x.type === "chat")).map((tab) => ({ pack, tab }))), [packs]);
  const chatIds = w ? (w.chats.length > 0 ? w.chats : [w.activeChat]) : [];
  const chatKeyList = chatIds.join("\n");
  const packTabKeys = tabs.map((t) => `${t.pack.id}/${t.tab.id}`).join("\n");

  useEffect(() => {
    if (!w) return;
    usePanes.getState().sync(w.id, chatIds, tabs.map((t): PaneTab => ({ kind: "pack", packId: t.pack.id, tabId: t.tab.id })), w.activeChat);
  }, [w?.id, chatKeyList, packTabKeys]);

  // 알림 등 다른 곳에서 활성 채팅이 바뀌면 그 채팅이 있는 칸으로 포커스를 옮긴다.
  // revealed는 활성 채팅이 그대로여도 앞에 있는 파일 탭 등을 넘기고 채팅을 보이게 한다.
  useEffect(() => {
    if (w && layout) usePanes.getState().reveal(w.id, layout.focused, { kind: "chat", chatId: w.activeChat });
  }, [w?.id, w?.activeChat, revealed]);

  // 지금 보는 탭이 바뀔 때마다 최근 순서에 올린다(⌃Tab 목록).
  const focusedPane = layout?.panes[layout.focused];
  const currentTab = focusedPane?.tabs[focusedPane.active];
  const currentKey = currentTab ? tabKey(currentTab) : undefined;
  useEffect(() => {
    if (w && currentKey) useRecent.getState().touch(w.id, currentKey);
  }, [w?.id, currentKey]);

  // ⌘W: 포커스된 칸의 탭을 닫는다. 창은 닫지 않는다(창 닫기는 ⇧⌘W, desktop/menu.ts).
  useEffect(() => {
    if (!w) return;
    const onKey = (e: KeyboardEvent) => {
      if (!isCloseTabKey(e)) return;
      e.preventDefault();
      // 대화상자나 비서 화면이 떠 있으면 뒤의 탭을 닫지 않는다. 하단 터미널 패널의 ⌘W는 패널 몫이다.
      if (useStore.getState().chiefOpen || document.querySelector('[role="dialog"]') || (e.target as Element | null)?.closest?.(".term-panel")) return;
      const l = usePanes.getState().layouts[w.id];
      const { workspaces, chats } = useStore.getState();
      const hit = l && closeTarget(l, workspaces.find((x) => x.id === w.id)?.chats.length ?? 0);
      if (!hit) return;
      const c = hit.tab.kind === "chat" ? chats[chatKey(w.id, hit.tab.chatId)] : undefined;
      const status = c?.term ? "terminal" : chatStatus(c);
      const warning = closeWarning(hit.tab, status);
      if (warning && !window.confirm(warning)) return;
      closePaneTab(w.id, hit.paneId, hit.tab);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [w?.id]);

  // ⌘T 새 채팅, ⌘D·⇧⌘D 칸 나누기, ⌘1~9 워크스페이스.
  useEffect(() => {
    if (!w) return;
    const onKey = (e: KeyboardEvent) => {
      const hit = shortcutFor(e);
      // 대화상자가 떠 있거나 하단 터미널 패널(⌘D는 그쪽 몫)이면 지나친다.
      if (!hit || document.querySelector('[role="dialog"]') || (e.target as Element | null)?.closest?.(".term-panel")) return;
      e.preventDefault();
      const s = useStore.getState();
      if (hit.type === "new-chat") return s.newChat();
      if (hit.type === "next-attention") return void jumpToAttention();
      if (hit.type === "workspace") {
        const target = s.workspaces.filter((x) => !x.chat)[hit.index];
        return target ? s.selectWorkspace(target.id) : undefined;
      }
      const l = usePanes.getState().layouts[w.id];
      // 보이지 않는 칸은 나누지 않는다.
      if (l && !s.chiefOpen) usePanes.getState().split(w.id, l.focused, hit.direction);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [w?.id]);

  if (!w || !layout) return null;
  const ctx: Ctx = { ...actions, workspaceId: w.id, layout, chatIds, packs, tabs };
  return (
    <div className="pane-area">
      <PaneGrid ctx={ctx} />
      <RecentTabs ctx={ctx} />
    </div>
  );
}

function tabLabel(t: PaneTab, ctx: Ctx, chats: ReturnType<typeof useStore.getState>["chats"]): string {
  if (t.kind === "chat") return chats[chatKey(ctx.workspaceId, t.chatId)]?.title ?? `채팅 ${Math.max(0, ctx.chatIds.indexOf(t.chatId)) + 1}`;
  if (t.kind === "term") return t.ssh ? `SSH · ${t.ssh}` : t.resumed ? "Claude 터미널 · 이어서" : "Claude 터미널";
  if (t.kind === "file") return t.path.slice(t.path.lastIndexOf("/") + 1);
  if (t.kind === "diff") return "모든 변경";
  if (t.kind === "web") return new URL(t.url).host;
  if (t.kind === "issues") return "이슈";
  const hit = ctx.tabs.find((x) => x.pack.id === t.packId && x.tab.id === t.tabId);
  return hit ? `${hit.pack.manifest.name} · ${hit.tab.title}` : t.tabId;
}

const TAB_ICON = { chat: MessageSquare, term: SquareTerminal, file: FileText, diff: FileDiff, web: Globe, issues: KanbanSquare, pack: LayoutPanelTop } as const;

/**
 * ⌃Tab 최근 탭 전환. ⌃를 누른 채 Tab(⇧Tab은 거꾸로)으로 고르고, ⌃를 떼면 그 탭으로 간다. Esc는 취소.
 * 모든 칸의 탭을 최근에 본 순서로 보여 준다. 터미널이 키를 먹기 전에 캡처 단계에서 받는다.
 */
function RecentTabs({ ctx }: { ctx: Ctx }) {
  const chats = useStore((s) => s.chats);
  const mru = useRecent((s) => s.mru[ctx.workspaceId]);
  const list = useMemo(() => recentTabs(ctx.layout, mru ?? []), [ctx.layout, mru]);
  const [sel, setSel] = useState<number | null>(null);
  const live = useRef({ list, sel });
  live.current = { list, sel };
  const go = (e: RecentEntry) => {
    setSel(null);
    usePanes.getState().activate(ctx.workspaceId, e.paneId, e.tab);
    if (e.tab.kind === "chat") useStore.getState().selectChat(e.tab.chatId);
  };
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (live.current.sel !== null && e.key === "Escape") {
        e.preventDefault();
        return setSel(null);
      }
      if (!e.ctrlKey || e.metaKey || e.altKey || e.key !== "Tab" || document.querySelector('[role="dialog"]')) return;
      const n = live.current.list.length;
      if (n < 2) return;
      e.preventDefault();
      e.stopPropagation();
      setSel((i) => stepIndex(i ?? 0, n, e.shiftKey ? -1 : 1));
    };
    const up = (e: KeyboardEvent) => {
      const { list: l, sel: i } = live.current;
      if (e.key !== "Control" || i === null) return;
      const hit = l[i];
      if (hit) go(hit);
      else setSel(null);
    };
    const cancel = () => setSel(null);
    window.addEventListener("keydown", down, true);
    window.addEventListener("keyup", up, true);
    window.addEventListener("blur", cancel);
    return () => {
      window.removeEventListener("keydown", down, true);
      window.removeEventListener("keyup", up, true);
      window.removeEventListener("blur", cancel);
    };
  }, [ctx.workspaceId]);
  if (sel === null) return null;
  return (
    <div className="recent-tabs" role="listbox" aria-label="최근 탭 (⌃를 떼면 이동)">
      {list.map((e, i) => {
        const Icon = TAB_ICON[e.tab.kind];
        return (
          <div key={tabKey(e.tab)} role="option" aria-selected={i === sel} className="recent-tab" onMouseDown={(ev) => ev.preventDefault()} onClick={() => go(e)}>
            <Icon aria-hidden />
            <span className="truncate">{tabLabel(e.tab, ctx, chats)}</span>
            {e.tab.kind === "file" && (e.tab.worktree || e.tab.path.includes("/")) && <span className="recent-tab-path">{e.tab.worktree ? `${e.tab.worktree}: ` : ""}{e.tab.path}</span>}
          </div>
        );
      })}
    </div>
  );
}

/** 터미널 탭은 닫을 때 서버의 claude 프로세스도 끝낸다(하단 터미널과 달리 숨겨 두지 않는다). */
function closePaneTab(workspaceId: string, paneId: string, t: PaneTab) {
  if (t.kind === "chat") return useStore.getState().closeChat(t.chatId);
  usePanes.getState().close(workspaceId, paneId, t);
  if (t.kind === "term") useTerminals.getState().send({ type: "term.close", termId: t.termId });
  // 다른 칸에 같은 파일이 없으니 내용은 버린다. 초안은 남아 다시 열면 이어 쓴다.
  if (t.kind === "file") useStore.getState().forgetFile(t.path, t.worktree);
}

/** 칸을 나란히 놓는다(paneRects). 순서는 칸이 생긴 순서로 고정해, 나누거나 닫아도 남은 칸의 DOM을 옮기지 않는다. */
function PaneGrid({ ctx }: { ctx: Ctx }) {
  const resize = usePanes((s) => s.resize);
  const { panes, dividers } = paneRects(ctx.layout.root);
  const pct = (n: number) => `${n * 100}%`;
  const onDivider = (d: Divider) => (e: PointerEvent<HTMLDivElement>) => {
    const area = e.currentTarget.parentElement!.getBoundingClientRect();
    drag(e, (ev) =>
      resize(ctx.workspaceId, d.id, d.direction === "vertical" ? ((ev.clientX - area.left) / area.width - d.box.x) / d.box.w : ((ev.clientY - area.top) / area.height - d.box.y) / d.box.h),
    );
  };
  return (
    <>
      {Object.keys(ctx.layout.panes).map((id) => {
        const r = panes[id];
        return (
          r && (
            <div key={id} className="pane-slot" style={{ left: pct(r.x), top: pct(r.y), width: pct(r.w), height: pct(r.h) }}>
              <ErrorBoundary name="이 칸" className="flex-1">
                <PaneLeaf paneId={id} ctx={ctx} />
              </ErrorBoundary>
            </div>
          )
        );
      })}
      {dividers.map((d) => {
        const row = d.direction === "vertical";
        const style = row
          ? { left: pct(d.box.x + d.box.w * d.ratio), top: pct(d.box.y), height: pct(d.box.h) }
          : { top: pct(d.box.y + d.box.h * d.ratio), left: pct(d.box.x), width: pct(d.box.w) };
        return <div key={d.id} className={row ? "pane-divider pane-divider-col" : "pane-divider pane-divider-row"} style={style} role="separator" aria-orientation={row ? "vertical" : "horizontal"} onPointerDown={onDivider(d)} />;
      })}
    </>
  );
}

const ZONE_RATIO = 0.25;
const zoneAt = (e: DragEvent, el: HTMLElement): Edge | "center" => {
  const r = el.getBoundingClientRect();
  const x = (e.clientX - r.left) / r.width;
  const y = (e.clientY - r.top) / r.height;
  if (x < ZONE_RATIO) return "left";
  if (x > 1 - ZONE_RATIO) return "right";
  if (y < ZONE_RATIO) return "top";
  if (y > 1 - ZONE_RATIO) return "bottom";
  return "center";
};

function PaneLeaf({ paneId, ctx }: { paneId: string; ctx: Ctx }) {
  const { workspaceId, layout, chatIds } = ctx;
  const pane = layout.panes[paneId];
  const { focus, activate, split, move, moveToEdge, reveal } = usePanes();
  const { selectChat, newChat } = useStore();
  const chats = useStore((s) => s.chats);
  const drafts = useStore((s) => s.drafts);
  const dragging = useDrag((s) => s.d);
  const [zone, setZone] = useState<Edge | "center" | null>(null);
  /** 끄는 탭을 놓을 자리(이 index의 탭 왼쪽, tabs.length면 맨 끝). 그 자리에 세로 선을 그린다. */
  const [insertAt, setInsertAt] = useState<number | null>(null);
  useEffect(() => {
    if (!dragging) setInsertAt(null);
  }, [dragging]);
  const termActivity = useTerminals((s) => s.activity);
  // 탭 줄은 스크롤바를 숨기므로, 가려진 탭이 있는 쪽을 data-more로 알려 CSS가 그 끝을 흐리게 한다.
  const stripRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = stripRef.current;
    if (!el) return;
    const update = () => {
      const left = el.scrollLeft > 1;
      const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
      if (left || right) el.dataset.more = left && right ? "both" : left ? "left" : "right";
      else delete el.dataset.more;
    };
    update();
    el.addEventListener("scroll", update, { passive: true });
    // 탭 줄 크기뿐 아니라 탭마다(제목·배지가 바뀌어 넓어질 때)도 본다.
    const ro = new ResizeObserver(update);
    ro.observe(el);
    for (const tab of el.children) ro.observe(tab);
    return () => {
      el.removeEventListener("scroll", update);
      ro.disconnect();
    };
  }, [pane?.tabs.length]);
  if (!pane) return null;
  const focused = layout.focused === paneId;
  const current = pane.tabs[pane.active];
  const multiChat = chatIds.length > 1;

  const labelOf = (t: PaneTab) => tabLabel(t, ctx, chats);
  const focusPane = (tab: PaneTab | undefined) => {
    focus(workspaceId, paneId);
    if (tab?.kind === "chat") selectChat(tab.chatId);
  };
  const open = (t: PaneTab) => {
    activate(workspaceId, paneId, t);
    if (t.kind === "chat") selectChat(t.chatId);
  };
  const closeAny = (t: PaneTab) => closePaneTab(workspaceId, paneId, t);
  const newChatHere = (opts?: { worktree?: boolean; harness?: string }) => {
    focus(workspaceId, paneId);
    newChat(opts);
  };
  const onTabDrop = (e: DragEvent) => {
    const d = useDrag.getState().d;
    const index = insertAt;
    setInsertAt(null);
    if (!d) return;
    e.preventDefault();
    move(workspaceId, d.from, paneId, d.tab, index ?? undefined);
    if (d.tab.kind === "chat") selectChat(d.tab.chatId);
    useDrag.setState({ d: null });
  };
  // 같은 칸의 끄는 탭 바로 양옆은 놓아도 그대로라 선을 그리지 않는다.
  const dragFrom = dragging?.from === paneId ? pane.tabs.findIndex((t) => sameTab(t, dragging.tab)) : -1;
  const showMarker = (i: number) => insertAt === i && (dragFrom === -1 || (i !== dragFrom && i !== dragFrom + 1));
  const onBodyDrop = (e: DragEvent) => {
    const d = useDrag.getState().d;
    const z = zone;
    setZone(null);
    useDrag.setState({ d: null });
    if (!d || !z) return;
    e.preventDefault();
    if (z === "center") move(workspaceId, d.from, paneId, d.tab);
    else moveToEdge(workspaceId, d.from, paneId, z, d.tab);
    if (d.tab.kind === "chat") selectChat(d.tab.chatId);
  };

  return (
    <div className={cn("pane-leaf", focused && "on")} onPointerDownCapture={() => focusPane(current)}>
      {/* 아래 경계선은 inset 그림자로 그린다. 선택된 탭의 배경이 그 위를 덮어 본문과 이어진다. */}
      <div className="flex h-9 shrink-0 items-center gap-1 bg-muted/40 px-2 shadow-[inset_0_-1px_0_var(--border)]" onDragOver={(e) => dragging && e.preventDefault()}
        onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setInsertAt(null)}
        onDrop={onTabDrop}
      >
        <PackChips ctx={ctx} onPick={(t) => reveal(workspaceId, paneId, t)} />
        {/* 탭이 아닌 빈 자리 위에서는 맨 끝에 놓는다. 탭 위에서는 탭의 onDragOver가 자리를 정한다. */}
        <div ref={stripRef} className="tab-strip flex min-w-0 flex-1 self-stretch overflow-x-auto" role="tablist" onDragOver={() => dragging && setInsertAt(pane.tabs.length)} onWheel={(e) => { if (!e.deltaX) e.currentTarget.scrollLeft += e.deltaY; }}>
        {pane.tabs.map((t, i) => {
          const on = i === pane.active;
          const c = t.kind === "chat" ? chats[chatKey(workspaceId, t.chatId)] : undefined;
          const closable = t.kind !== "chat" || multiChat;
          const pack = t.kind === "pack" ? ctx.packs.find((p) => p.id === t.packId) : undefined;
          const accent = pack ? packAccent(pack.manifest) : undefined;
          return (
            <div
              key={tabKey(t)}
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData("text/plain", tabKey(t));
                e.dataTransfer.effectAllowed = "move";
                useDrag.setState({ d: { from: paneId, tab: t } });
              }}
              onDragEnd={() => useDrag.setState({ d: null })}
              onDragOver={(e) => {
                if (!dragging) return;
                e.preventDefault();
                e.stopPropagation();
                // 탭의 왼쪽 절반이면 이 탭 앞, 오른쪽 절반이면 뒤.
                const r = e.currentTarget.getBoundingClientRect();
                setInsertAt(e.clientX < r.left + r.width / 2 ? i : i + 1);
              }}
              onMouseDown={(e) => e.button === 1 && e.preventDefault()}
              onAuxClick={(e) => {
                if (e.button !== 1 || !closable) return;
                e.preventDefault();
                closeAny(t);
              }}
              className={cn(
                "group/tab relative flex h-full max-w-56 shrink-0 items-center border-x text-sm transition-colors",
                on ? "border-border bg-background text-foreground" : "border-transparent text-muted-foreground hover:bg-foreground/5 hover:text-foreground",
              )}
            >
              {showMarker(i) && <span className="tab-insert left" />}
              {i === pane.tabs.length - 1 && showMarker(i + 1) && <span className="tab-insert right" />}
              {/* 선택된 탭 위 줄: 팩 탭은 팩 대표색, 그 밖에는 이 칸에 포커스가 있을 때만 가온 색. */}
              {on && (
                <span
                  className="pointer-events-none absolute inset-x-0 top-0 h-0.5"
                  style={{ background: accent ?? (focused ? "var(--gaon)" : "var(--border)") }}
                />
              )}
              <button role="tab" aria-selected={on} className={cn("flex h-full min-w-0 items-center gap-1.5 border-0 bg-transparent px-3 text-inherit outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring", closable && "pr-1")} onClick={() => open(t)}>
                {t.kind === "chat" && !c?.term ? <StatusDot status={chatStatus(c)} /> : t.kind === "term" || t.kind === "chat" ? (
                  <>
                    <SquareTerminal className="size-3.5 shrink-0" />
                    <StatusDot status={termActivity[t.kind === "term" ? t.termId : (c?.term?.id ?? "")] ?? "idle"} />
                  </>
                ) : t.kind === "file" ? <FileText className="size-3.5 shrink-0" /> : t.kind === "diff" ? <FileDiff className="size-3.5 shrink-0" /> : t.kind === "web" ? <Globe className="size-3.5 shrink-0" /> : t.kind === "issues" ? <KanbanSquare className="size-3.5 shrink-0" /> : accent && <Dot color={accent} />}
                <span className="truncate" title={t.kind === "file" ? (t.worktree ? `${t.worktree}: ${t.path}` : t.path) : undefined}>{labelOf(t)}</span>
                {t.kind === "chat" && harnessBadge(c?.harness) && <span className="shrink-0 rounded bg-muted px-1 text-xs text-muted-foreground">{harnessBadge(c?.harness)}</span>}
                {(t.kind === "term" ? t.settings : c?.settings)?.permissionMode === "bypassPermissions" && <ShieldOff className="size-3.5 shrink-0 text-destructive" role="img" aria-label="전체 허용: 도구를 묻지 않고 실행" />}
                {t.kind === "file" && t.worktree && <GitBranch className="size-3.5 shrink-0 text-muted-foreground" aria-label={`worktree ${t.worktree}`} />}
                {t.kind === "file" && drafts[fileRootKey(workspaceId, t.worktree)]?.[t.path] && <span className="size-1.5 shrink-0 rounded-full bg-current" role="img" aria-label="저장하지 않은 편집" />}
                {c?.worktree && (
                  <span className="shrink-0 text-muted-foreground" title={c.worktree.branch ?? "worktree 준비 중"} aria-label={`worktree ${c.worktree.branch ?? ""}`}>
                    <GitBranch className="size-3.5" />
                  </span>
                )}
              </button>
              {closable && (
                <button
                  className={cn(
                    "mr-1.5 flex size-5 shrink-0 items-center justify-center rounded border-0 bg-transparent p-0 text-muted-foreground outline-none hover:bg-foreground/10 hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring group-hover/tab:opacity-100",
                    on ? "opacity-70" : "opacity-0",
                  )}
                  aria-label={`${labelOf(t)} 닫기`}
                  onClick={() => closeAny(t)}
                >
                  <X className="size-3.5" />
                </button>
              )}
            </div>
          );
        })}
        </div>
        <AddMenu ctx={ctx} paneId={paneId} onNewChat={newChatHere} onNewWorktree={() => { focus(workspaceId, paneId); useShellUi.getState().setNewWorktree(true); }} />
        <ViewToggle paneId={paneId} tab={current} />
        <div className="flex shrink-0 items-center">
          <Button variant="ghost-muted" size="icon-sm" aria-label="오른쪽으로 나누기" tooltip="오른쪽으로 나누기" onClick={() => split(workspaceId, paneId, "vertical")}><Columns2 /></Button>
          <Button variant="ghost-muted" size="icon-sm" aria-label="아래로 나누기" tooltip="아래로 나누기" onClick={() => split(workspaceId, paneId, "horizontal")}><Rows2 /></Button>
        </div>
      </div>
      <div className="pane-body">
        {/* 본문의 예외는 탭 줄을 남긴 채 여기서 멈춘다. key: 다른 탭으로 옮기면 오류 화면을 걷는다. */}
        <ErrorBoundary key={current ? tabKey(current) : "empty"} name="이 칸" className="flex-1">
        {!current ? (
          // 빈 칸: 여기서 할 수 있는 일(채팅·터미널 열기, 탭 끌어오기)을 바로 보여 준다.
          <div className="pane-empty">
            <SquareDashed className="size-7 text-muted-foreground/60" aria-hidden />
            <p className="font-medium text-foreground">빈 칸</p>
            <p>새로 열거나, 다른 칸의 탭을 여기로 끌어 오세요.</p>
            <div className="mt-1 flex gap-2">
              <Button size="sm" onClick={() => newChatHere()}><Plus />새 채팅</Button>
              <Button size="sm" variant="outline" onClick={() => usePanes.getState().openTerm(workspaceId, paneId)}><SquareTerminal />Claude 터미널</Button>
            </div>
            <small className="mt-1">⌘K 명령 팔레트 · ⌘P 파일 찾기</small>
          </div>
        ) : current.kind === "chat" ? (
          <ChatOrTerminal key={current.chatId} workspaceId={workspaceId} chatId={current.chatId} focused={focused} />
        ) : current.kind === "file" ? (
          <FileTab key={tabKey(current)} workspaceId={workspaceId} path={current.path} worktree={current.worktree} />
        ) : current.kind === "diff" ? (
          <AllDiffs workspaceId={workspaceId} />
        ) : current.kind === "web" ? (
          <WebPane key={current.url} url={current.url} />
        ) : current.kind === "issues" ? (
          <IssueBoard workspaceId={workspaceId} />
        ) : current.kind === "term" ? (
          (() => {
            const view = <TerminalView key={current.termId} workspaceId={workspaceId} termId={current.termId} focused={focused} {...(current.ssh ? { ssh: current.ssh } : { agent: { ...(current.session ? { session: current.session } : {}), ...(current.settings ? { settings: current.settings } : {}) } })} onClose={() => closePaneTab(workspaceId, paneId, current)} />;
            // SSH는 Claude 세션이 아니다.
            return current.ssh ? view : <RewindUnavailable>{view}</RewindUnavailable>;
          })()
        ) : (
          (() => {
            const hit = ctx.tabs.find((x) => x.pack.id === current.packId && x.tab.id === current.tabId);
            return hit ? <PackTabView pack={hit.pack} tab={hit.tab} onOpenChat={() => reveal(workspaceId, paneId, { kind: "chat", chatId: activeChatOf(workspaceId) })} onSkill={ctx.onSkill} onPack={ctx.onPack} /> : null;
          })()
        )}
        </ErrorBoundary>
        {dragging && (
          <div
            className="pane-drop"
            onDragOver={(e) => {
              e.preventDefault();
              setZone(zoneAt(e, e.currentTarget));
            }}
            onDragLeave={() => setZone(null)}
            onDrop={onBodyDrop}
          >
            {zone && <div className={`pane-drop-hint ${zone}`} />}
          </div>
        )}
      </div>
    </div>
  );
}

/** 채팅 탭의 본문. 터미널로 보기로 했으면 같은 세션의 Claude 터미널을 그린다. */
function ChatOrTerminal({ workspaceId, chatId, focused }: { workspaceId: string; chatId: string; focused: boolean }) {
  const c = useStore((s) => s.chats[chatKey(workspaceId, chatId)]);
  const viewAsChat = useStore((s) => s.viewAsChat);
  if (!c?.term) return <Chat chatId={chatId} />;
  const agent = {
    ...(c.sessionId ? { session: c.sessionId } : {}),
    ...(Object.values(c.settings).some(Boolean) ? { settings: c.settings } : {}),
    chat: { chatId, ...(c.worktree ? { worktree: c.worktree.name } : {}) },
  };
  return (
    <RewindUnavailable>
      <TerminalView key={c.term.id} workspaceId={workspaceId} termId={c.term.id} focused={focused} agent={agent} onClose={() => viewAsChat(chatId)} closeLabel="채팅으로 보기" />
    </RewindUnavailable>
  );
}

/** Claude 세션을 터미널로 보는 동안에는 메시지가 없어 되돌리기 버튼도 없다. 그 이유를 터미널 위에 적는다. */
function RewindUnavailable({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <p className="term-rewind-note">터미널로 보는 중에는 파일을 되돌릴 수 없습니다. 채팅으로 보면 내 메시지에서 되돌릴 수 있습니다.</p>
      {children}
    </div>
  );
}

/** 보고 있는 Claude 세션을 채팅과 터미널 사이에서 바꾼다. 세션이 없는 탭(파일·SSH·Codex·일반 채팅)에는 나오지 않는다. */
function ViewToggle({ paneId, tab }: { paneId: string; tab: PaneTab | undefined }) {
  const { viewAsTerminal, viewAsChat, termToChat } = useStore();
  const w = useStore(activeWorkspaceView);
  const c = useStore((s) => (w && tab?.kind === "chat" ? s.chats[chatKey(w.id, tab.chatId)] : undefined));
  const harness = useStore((s) => c?.harness ?? s.harness);
  const goal = useStore((s) => (w && tab?.kind === "chat" ? s.goals[chatKey(w.id, tab.chatId)]?.status : undefined));
  const termId = tab?.kind === "term" ? tab.termId : c?.term?.id;
  // 출력으로 추정한 값이라 쉬고 있어도 잠깐 working일 수 있다.
  const working = useTerminals((s) => !!termId && s.activity[termId] === "working");
  if (!w || w.chat || !tab) return null;
  if (tab.kind === "term" ? !tab.session : tab.kind !== "chat" || harness !== "claude") return null;
  const inTerm = termId !== undefined;
  // 채팅이 열리는 중이거나, 첫 응답 중이라 아직 세션 id를 모르면 옮길 수 없다.
  const canTerm = !!c?.ready && !(c.streaming && !c.sessionId);
  const toTerm = () => {
    if (tab.kind !== "chat") return;
    const busy = c?.streaming || !!c?.pendingPermissions.length;
    const inGoal = goal === "running" || goal === "deciding" || goal === "waiting-user" || goal === "scheduled";
    if ((busy || inGoal) && !window.confirm(`터미널로 바꾸면 ${inGoal ? "진행 중인 목표가 일시정지되고 응답이" : "지금 응답이"} 중단됩니다. 바꿀까요?`)) return;
    viewAsTerminal(tab.chatId);
  };
  const toChat = () => {
    if (working && !window.confirm("터미널에 아직 출력이 나오고 있습니다. Claude가 작업 중이면 채팅으로 바꿀 때 중단됩니다. 바꿀까요?")) return;
    if (tab.kind === "term") termToChat(paneId, tab);
    else if (tab.kind === "chat") viewAsChat(tab.chatId);
  };
  const item = (on: boolean) => cn("flex h-6 items-center gap-1 rounded-md px-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50", on ? "bg-background font-medium text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground");
  return (
    <div role="radiogroup" aria-label="이 세션 보기 방식" className="inline-flex shrink-0 rounded-lg bg-muted p-0.5">
      <button data-slot="view-option" role="radio" aria-checked={!inTerm} className={item(!inTerm)} title="이 세션을 채팅으로 보기" onClick={() => inTerm && toChat()}><MessageSquare className="size-3.5" />채팅</button>
      <button data-slot="view-option" role="radio" aria-checked={inTerm} className={item(inTerm)} disabled={!inTerm && !canTerm} title="이 세션을 Claude 터미널로 보기" onClick={() => !inTerm && toTerm()}><SquareTerminal className="size-3.5" />터미널</button>
    </div>
  );
}

function activeChatOf(workspaceId: string): string {
  return useStore.getState().workspaces.find((w) => w.id === workspaceId)?.activeChat ?? "main";
}

/** 팩마다 칩 하나. 누르면 그 팩의 탭 목록이 뜨고, 고른 탭만 이 칸에 열린다. */
function PackChips({ ctx, onPick }: { ctx: Ctx; onPick: (t: PaneTab) => void }) {
  const detachPack = useStore((s) => s.detachPack);
  const [removing, setRemoving] = useState<Ctx["packs"][number] | null>(null);
  const opened = (t: PaneTab) => Object.values(ctx.layout.panes).some((p) => p.tabs.some((x) => sameTab(x, t)));
  const groups = ctx.packs.map((pack) => ({ pack, tabs: ctx.tabs.filter((x) => x.pack.id === pack.id) })).filter((g) => g.tabs.length > 0);
  return (
    <>
      {groups.map(({ pack, tabs }) => (
        <DropdownMenu key={pack.id}>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost-muted" size="sm" className="shrink-0 gap-1.5" tooltip={`${pack.manifest.name} 탭 열기`}>
              <Dot color={packAccent(pack.manifest)} />
              {pack.manifest.name}
              <ChevronDown className="size-3.5" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-56">
            {tabs.map(({ tab }) => {
              const t: PaneTab = { kind: "pack", packId: pack.id, tabId: tab.id };
              return <DropdownMenuItem key={tab.id} onSelect={() => onPick(t)}>{tab.title}{opened(t) && <span className="ml-auto text-xs text-muted-foreground">열림</span>}</DropdownMenuItem>;
            })}
            <DropdownMenuSeparator />
            <DropdownMenuItem className="text-destructive" onSelect={() => setRemoving(pack)}>
              이 워크스페이스에서 제거
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ))}
      <Dialog open={!!removing} onOpenChange={(o) => !o && setRemoving(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>'{removing?.manifest.name}' 팩을 제거할까요?</DialogTitle>
            <DialogDescription>
              이 워크스페이스의 <code>.gaon/packs/{removing?.id}/</code> 폴더가 지워지고 열린 팩 채팅이 닫힙니다.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRemoving(null)}>취소</Button>
            <Button
              variant="destructive"
              onClick={() => {
                if (removing) detachPack(removing.id);
                setRemoving(null);
              }}
            >
              제거
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {groups.length > 0 && <span className="mx-0.5 h-4 w-px shrink-0 bg-border" />}
    </>
  );
}

/** 이 칸에 채팅을 더하고 스킬·지난 세션을 연다. */
function AddMenu({ ctx, paneId, onNewChat, onNewWorktree }: { ctx: Ctx; paneId: string; onNewChat: (opts?: { harness?: string }) => void; onNewWorktree: () => void }) {
  const { loadHistory, resumeSession } = useStore();
  const harnesses = chatHarnesses(useStore((s) => s.harnesses));
  const history = useStore((s) => s.history[ctx.workspaceId]);
  const sshHosts = useStore((s) => s.sshHosts);
  const chatSpace = useStore((s) => !!s.workspaces.find((w) => w.id === ctx.workspaceId)?.chat);
  const { focus, openTerm } = usePanes();
  return (
    <DropdownMenu
      onOpenChange={(o) => {
        if (!o) return;
        loadHistory();
        useStore.getState().loadSshHosts();
      }}
    >
        <DropdownMenuTrigger asChild>
          <Button variant="ghost-muted" size="icon-sm" aria-label="탭 추가" tooltip="채팅·터미널·팩 탭 추가"><Plus /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="max-h-96 w-72 overflow-y-auto">
          <DropdownMenuItem onSelect={() => onNewChat()}><Plus />새 채팅</DropdownMenuItem>
          {!chatSpace && (
            <>
              <DropdownMenuItem onSelect={onNewWorktree}><GitBranch />새 채팅 (worktree)</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => useShellUi.getState().setBranchPicker(true)}><GitBranchPlus />가지 골라 새 채팅 (worktree)</DropdownMenuItem>
              {harnesses.length > 1 && (
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger><Bot />다른 에이전트로 새 채팅</DropdownMenuSubTrigger>
                  <DropdownMenuSubContent className="w-72">
                    {harnesses.map((h) => (
                      <DropdownMenuItem key={h.id} disabled={!h.installed} onSelect={() => onNewChat({ harness: h.id })}>
                        <span className="min-w-0 flex-1 truncate">{h.label}</span>
                        {!h.installed && <span className="shrink-0 truncate text-xs text-muted-foreground" title={h.hint}>설치 필요: {h.hint}</span>}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
              )}
              <DropdownMenuItem onSelect={() => openTerm(ctx.workspaceId, paneId)}><SquareTerminal />새 Claude 터미널</DropdownMenuItem>
              <DropdownMenuSub>
                <DropdownMenuSubTrigger><Server />원격 터미널 (SSH)</DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="max-h-80 w-64 overflow-y-auto">
                  {!sshHosts && <DropdownMenuItem disabled>불러오는 중…</DropdownMenuItem>}
                  {sshHosts?.length === 0 && <DropdownMenuItem disabled>~/.ssh/config에 Host가 없습니다</DropdownMenuItem>}
                  {sshHosts?.map((h) => (
                    <DropdownMenuItem key={h} onSelect={() => usePanes.getState().openSsh(ctx.workspaceId, paneId, h)}>
                      <span className="min-w-0 flex-1 truncate font-mono text-xs">{h}</span>
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuSubContent>
              </DropdownMenuSub>
              {history && history.length > 0 && (
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger><SquareTerminal />지난 세션을 터미널로</DropdownMenuSubTrigger>
                  <DropdownMenuSubContent className="max-h-80 w-72 overflow-y-auto">
                    {history.slice(0, 8).map((x) => (
                      <DropdownMenuItem key={x.id} onSelect={() => openTerm(ctx.workspaceId, paneId, x.id)}>
                        <span className="min-w-0 flex-1 truncate">{x.title}</span>
                        <span className="shrink-0 text-xs text-muted-foreground">{ago(x.updatedAt)}</span>
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={ctx.onNewPack}>내 팩 만들기</DropdownMenuItem>
              <DropdownMenuItem onSelect={ctx.onSkill}>스킬 만들기</DropdownMenuItem>
            </>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuLabel className="flex items-center gap-1.5"><History className="size-3.5" />지난 세션</DropdownMenuLabel>
          {!history && <DropdownMenuItem disabled>불러오는 중…</DropdownMenuItem>}
          {history?.length === 0 && <DropdownMenuItem disabled>이 폴더의 기록이 없습니다</DropdownMenuItem>}
          {history?.slice(0, 8).map((x) => (
            <DropdownMenuItem key={x.id} onSelect={() => { focus(ctx.workspaceId, paneId); resumeSession(x.id); }}>
              <span className="min-w-0 flex-1 truncate">{x.title}</span>
              <span className="shrink-0 text-xs text-muted-foreground">{ago(x.updatedAt)}</span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
    </DropdownMenu>
  );
}
