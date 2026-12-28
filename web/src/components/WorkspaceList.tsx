import { useEffect, useRef, useState } from "react";
import { ago } from "../ago";
import { resumable } from "../slash";
import { Activity, ChevronDown, FileDiff, Folder,FolderPlus, MessageSquare, Pencil, Plus, ShieldAlert, X } from "lucide-react";
import { cn } from "@/lib/class-names";
import { useShallow } from "zustand/react/shallow";
import { chatKey, useStore, type WorkspaceView } from "../store";
import { workspaceAttention } from "../attention";
import { chatGroups, workspaceSummary, type ChatGroup } from "../chatGroups";
import { StatusDot } from "./StatusDot";
import { WorktreeDialog } from "./WorktreeDialog";
import { WorktreeSetupDialog } from "./WorktreeSetupDialog";
import { Tip } from "./Tip";
import { GroupMenu, GroupSection, NameDialog } from "./WorkspaceGroups";
import { DropArea, dragSource, useWsDrag } from "./WorkspaceDrag";
import { RemoveWorktreeDialog } from "./RemoveWorktreeDialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "./ui/dropdown-menu";
import { groupedWorkspaces, useGroups } from "../groups";

// 접이식 섹션 머리말 + 활성 워크스페이스만 카드로 펼치는 구성은 Orca 사이드바(SidebarSectionHeader, WorktreeCard)를 따랐다.
export function WorkspaceList({ onAdd }: { onAdd: () => void }) {
  const { workspaces: all, activeWorkspace } = useStore();
  const workspaces = all.filter((w) => !w.chat);
  const [folded, setFolded] = useState(false);
  const groupOf = useGroups((s) => s.groupOf);
  const order = useGroups((s) => s.order);
  const { groups, rest } = groupedWorkspaces(workspaces, groupOf, order);
  const dragging = useWsDrag((s) => s.dir);
  const naming = useWsDrag((s) => s.naming);
  const item = (w: WorkspaceView) => (w.id === activeWorkspace ? <ActiveCard key={w.id} w={w} /> : <Row key={w.id} w={w} />);
  return (
    <div className="flex min-h-0 flex-col overflow-y-auto">
      <ChatSection />
      <div className="group mt-2 flex h-8 items-center justify-between gap-1.5 pr-1">
        <button
          data-slot="section-fold"
          className="flex min-w-0 flex-1 items-center gap-1 rounded-md text-xs font-semibold text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          aria-expanded={!folded}
          onClick={() => setFolded((f) => !f)}
        >
          <ChevronDown className={cn("size-3.5 shrink-0 transition-transform", folded && "-rotate-90")} />
          워크스페이스
        </button>
        <Tip label="폴더 열기">
          <button
            data-slot="section-action"
            className="grid size-6 place-items-center rounded-md text-muted-foreground hover:bg-foreground/8 hover:text-foreground"
            aria-label="폴더 열기"
            onClick={onAdd}
          >
            <FolderPlus className="size-4" />
          </button>
        </Tip>
      </div>
      {!folded && (
        <div className="flex flex-col gap-0.5">
          {workspaces.length === 0 && (
            <button
              data-slot="empty-add"
              className="flex flex-col items-start gap-0.5 rounded-lg border border-dashed border-foreground/15 px-3 py-2.5 text-left text-xs text-muted-foreground outline-none hover:border-foreground/30 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
              onClick={onAdd}
            >
              <span className="flex items-center gap-1.5 font-medium text-foreground"><FolderPlus className="size-3.5" />폴더 열기</span>
              열린 워크스페이스가 없습니다. 작업할 폴더를 고르세요.
            </button>
          )}
          {groups.map((g) => (
            <GroupSection key={g.name} name={g.name} items={g.items}>
              {g.items.map((w) => (
                <DropArea key={w.id} target={{ kind: "folder", dir: w.dir }} slot="ws-drop-item">
                  {item(w)}
                </DropArea>
              ))}
            </GroupSection>
          ))}
          {/* 그룹 밖 영역: 그룹에 있던 것을 놓으면 빠진다. 그룹에 없는 것 위에 놓으면 둘을 새 그룹으로 묶는다. */}
          <DropArea target={{ kind: "out" }} slot="ws-ungrouped" className="flex flex-col gap-0.5">
            {rest.map((w) => (
              <DropArea key={w.id} target={{ kind: "folder", dir: w.dir }} slot="ws-drop-folder">
                {item(w)}
              </DropArea>
            ))}
            {dragging && groupOf[dragging] && (
              <div data-slot="ws-ungroup" className="rounded-lg border border-dashed border-foreground/25 px-3 py-2 text-center text-xs text-muted-foreground">
                그룹에서 빼기
              </div>
            )}
          </DropArea>
        </div>
      )}
      {naming && (
        <NameDialog
          title="새 그룹"
          initial=""
          onSubmit={(name) => naming.forEach((dir) => useGroups.getState().assign(dir, name))}
          onClose={() => useWsDrag.setState({ naming: null })}
        />
      )}
    </div>
  );
}

/** 워크스페이스와 별개인 일반 채팅: 새 채팅, 열린 채팅, 지난 대화. */
function ChatSection() {
  const state = useStore();
  const w = state.workspaces.find((x) => x.chat);
  const active = !!w && w.id === state.activeWorkspace;
  const busy = !!w && w.chats.some((c) => state.chats[chatKey(w.id, c)]?.streaming);
  // 지난 대화 목록은 이 묶음을 보고 있을 때 읽고, 응답이 끝날 때마다 새로 읽는다.
  useEffect(() => {
    if (active && !busy) state.loadHistory();
  }, [active, busy]);
  const newChat = () => {
    if (!w) return state.openChatSpace();
    state.selectWorkspace(w.id);
    state.newChat();
  };
  const open = new Set((w?.chats ?? []).flatMap((c) => state.chats[chatKey(w!.id, c)]?.sessionId ?? []));
  const past = w ? resumable(state.history[w.id] ?? [], "", open) : [];
  const rows = w ? chatGroups(state, w).flatMap((g) => g.chats) : [];
  const row = "flex h-7 min-w-0 shrink-0 items-center gap-2 rounded-md px-2 text-left text-xs hover:bg-foreground/6";
  return (
    <div className="flex shrink-0 flex-col gap-0.5">
      <div className="mt-2 flex h-8 items-center justify-between gap-1.5 pr-1">
        <button data-slot="section-head" className="flex min-w-0 flex-1 items-center gap-1 rounded-md text-xs font-semibold text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring" onClick={() => (w ? state.selectWorkspace(w.id) : state.openChatSpace())}>
          <MessageSquare className="size-3.5 shrink-0" />
          채팅
        </button>
        <Tip label="새 채팅">
          <button data-slot="section-action" className="grid size-6 place-items-center rounded-md text-muted-foreground outline-none hover:bg-foreground/8 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring" aria-label="새 일반 채팅" onClick={newChat}>
            <Plus className="size-4" />
          </button>
        </Tip>
      </div>
      {w && rows.map((c) => (
        <button
          key={c.id}
          data-slot="chat-row"
          className={cn(row, active && c.id === w.activeChat && "bg-foreground/8 font-medium")}
          onClick={() => {
            state.selectWorkspace(w.id);
            state.selectChat(c.id);
          }}
        >
          <StatusDot status={c.status} />
          <span className="min-w-0 flex-1 truncate">{c.title}</span>
          {c.goal && <span className="shrink-0 text-xs text-gaon">{c.goal}</span>}
        </button>
      ))}
      {active && past.slice(0, 15).map((x) => (
        <button key={x.id} data-slot="past-row" className={cn(row, "text-muted-foreground")} title={x.title} onClick={() => state.resumeSession(x.id)}>
          <span className="min-w-0 flex-1 truncate">{x.title}</span>
          <span className="shrink-0 text-xs">{ago(x.updatedAt)}</span>
        </button>
      ))}
    </div>
  );
}

const nameOf = (dir: string) => dir.split("/").filter(Boolean).pop() ?? dir;

function Row({ w }: { w: WorkspaceView }) {
  const { selectWorkspace, closeWorkspace } = useStore();
  const att = useStore(useShallow((s) => workspaceAttention(s, w)));
  const goal = useStore((s) => chatGroups(s, w).flatMap((g) => g.chats).find((c) => c.goal)?.goal);
  return (
    <div className="group/row relative flex h-8 items-center rounded-lg hover:bg-foreground/6">
      <button data-slot="ws-row" {...dragSource(w.dir)} className="flex min-w-0 flex-1 items-center gap-2 px-2 text-left text-sm font-semibold" title={w.dir} onClick={() => selectWorkspace(w.id)}>
        <Folder className="size-4 shrink-0 text-muted-foreground" />
        <span className="truncate">{nameOf(w.dir)}</span>
        {/* 접힌 행에서도 급한 것을 글자로 보여 준다(색 점만으로는 흘끗 볼 때 놓친다). */}
        {att.waiting > 0 && <RowChip className="text-status-warning"><ShieldAlert className="size-3.5" />승인 {att.waiting}</RowChip>}
        {att.working > 0 && <RowChip className="text-status-warning"><Activity className="size-3.5" />응답 중</RowChip>}
        {att.unread > 0 && <RowChip>새 답 {att.unread}</RowChip>}
        {goal && <span className="shrink-0 text-xs font-normal text-gaon">{goal}</span>}
      </button>
      <GroupMenu dir={w.dir} className="invisible group-focus-within/row:visible group-hover/row:visible" />
      <CloseButton w={w} onClose={() => closeWorkspace(w.id)} className="invisible group-hover/row:visible" />
    </div>
  );
}

function ActiveCard({ w }: { w: WorkspaceView }) {
  const { closeWorkspace } = useStore();
  const packs = useStore((s) => s.wsPacks[w.id]);
  const busy = useBusy(w);
  const pending = usePending(w);
  const state = useStore();
  const { changed, cost } = workspaceSummary(state, w.id);
  // 응답이 끝날 때마다 변경 파일 수를 새로 읽는다.
  useEffect(() => {
    if (!busy) state.loadGit();
  }, [w.id, busy]);
  // dev 서버는 터미널에서도 뜨므로, 창으로 돌아올 때도 다시 읽는다.
  useEffect(() => {
    const load = () => state.loadPorts();
    if (!busy) load();
    window.addEventListener("focus", load);
    return () => window.removeEventListener("focus", load);
  }, [w.id, busy]);
  return (
    // 활성 카드는 물든 틀 위에 작업 패널과 같은 바탕으로 떠 있고, 폴더 아이콘만 가온 색을 쓴다.
    <div className="group/row relative rounded-lg bg-background px-2 py-2 shadow-panel">
      <div data-slot="ws-card-head" className="flex items-center gap-2" {...dragSource(w.dir)}>
        <Folder className="size-4 shrink-0 text-gaon" />
        <span className="min-w-0 flex-1 truncate text-sm font-semibold">{nameOf(w.dir)}</span>
        <GroupMenu dir={w.dir} />
        <CloseButton w={w} onClose={() => closeWorkspace(w.id)} />
      </div>
      <p className="mt-1 truncate pl-6 text-xs text-muted-foreground" title={w.dir}>{w.dir}</p>
      <div className="mt-2 flex flex-wrap gap-1 pl-6">
        <Chip>
          <MessageSquare className="size-3.5" />채팅 {w.chats.length}
        </Chip>
        {busy && (
          <Chip className="text-status-warning">
            <Activity className="size-3.5" />응답 중
          </Chip>
        )}
        {pending > 0 && (
          <Chip className="text-status-warning">
            <ShieldAlert className="size-3.5" />승인 {pending}
          </Chip>
        )}
        {changed && (
          <Chip>
            <FileDiff className="size-3.5" />변경 {changed}
          </Chip>
        )}
        {cost && <Chip>목표 {cost}</Chip>}
        {state.ports[w.id]?.map((port) => (
          <a key={port} href={`http://localhost:${port}`} target="_blank" rel="noreferrer" title="브라우저로 열기">
            <Chip>:{port}</Chip>
          </a>
        ))}
        {packs?.map((p) => <Chip key={p.id}>{p.manifest.name}</Chip>)}
        <WorktreeDialog />
        <WorktreeSetupDialog />
      </div>
      <ChatTree w={w} />
    </div>
  );
}

/** worktree 묶음 머리: 윗줄은 이름(없으면 가지), 아랫줄은 가지. 누르면 그 묶음의 채팅으로 가고, 없으면 거기서 새 채팅을 연다. */
function GroupHead({ w, group }: { w: WorkspaceView; group: ChatGroup }) {
  const { selectChat, newChat, renameWorktree } = useStore();
  const base = useStore((s) => s.git[w.id]?.branch);
  const [editing, setEditing] = useState(false);
  // 오른쪽 클릭 메뉴가 뜨는 자리(줄 안의 좌표).
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [removing, setRemoving] = useState(false);
  const row = useRef<HTMLButtonElement>(null);
  // 메뉴가 닫힌 뒤에 한다: 그 전에 열면 메뉴가 초점을 가져가 이름 칸이 바로 닫힌다.
  const after = useRef<() => void>(null);
  const name = group.worktree;
  const branch = name ? group.branch ?? `gaon/${name}` : base;
  const title = name ? group.label ?? branch : base ?? "기본";
  // 채팅 상태는 급한 것부터(승인 대기 > 응답 중 > 안 읽음 > 완료) 하나만 보인다.
  const status = (["waiting", "working", "unread", "done"] as const).find((x) => group.chats.some((c) => c.status === x));
  const open = () => {
    const first = group.chats.find((c) => c.id === w.activeChat) ?? group.chats[0];
    if (first) selectChat(first.id);
    else newChat(name ? { worktree: name, untrusted: group.untrusted } : undefined);
  };
  /** at이 없으면(키보드) 줄 아래에 연다. */
  const openMenu = (box: HTMLElement, at?: { x: number; y: number }) => {
    const r = box.getBoundingClientRect();
    setMenu(at && (at.x || at.y) ? { x: at.x - r.x, y: at.y - r.y } : { x: 24, y: r.height });
  };
  return (
    <div
      data-slot="wt-head"
      className="group/wt relative flex min-w-0 items-start gap-2 rounded-md px-2 py-1 hover:bg-foreground/6"
      onContextMenu={(e) => {
        if (!name || editing) return;
        e.preventDefault();
        openMenu(e.currentTarget, { x: e.clientX, y: e.clientY });
      }}
      onKeyDown={(e) => {
        if (!name || editing || !(e.key === "ContextMenu" || (e.shiftKey && e.key === "F10"))) return;
        e.preventDefault();
        openMenu(e.currentTarget);
      }}
    >
      <span className="grid h-5 w-2 shrink-0 place-items-center">
        {status ? <StatusDot status={status} /> : <span className="size-2 rounded-full bg-foreground/20" />}
      </span>
      {editing && name ? (
        <input
          autoFocus
          aria-label="worktree 이름"
          placeholder="비우면 가지 이름을 씁니다"
          defaultValue={group.label ?? ""}
          className="h-7 min-w-0 flex-1 rounded-md border border-foreground/20 bg-transparent px-2 text-sm"
          onFocus={(e) => e.currentTarget.select()}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Enter") e.currentTarget.blur();
            if (e.key === "Escape") setEditing(false);
          }}
          onBlur={(e) => {
            if (e.currentTarget.value !== (group.label ?? "")) renameWorktree(name, e.currentTarget.value, w.id);
            setEditing(false);
          }}
        />
      ) : (
        <button ref={row} data-slot="wt-row" className="flex min-w-0 flex-1 flex-col text-left" title={branch} onClick={open} onKeyDown={(e) => name && e.key === "F2" && setEditing(true)}>
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-sm font-medium">{title}</span>
            {!name && base && <span className="shrink-0 rounded bg-muted px-1 text-xs text-muted-foreground">기본</span>}
          </span>
          {branch && <span className="truncate text-xs text-muted-foreground">{branch}</span>}
        </button>
      )}
      {name && !editing && (
        <button data-slot="wt-rename" className="invisible grid size-5 shrink-0 place-items-center rounded text-muted-foreground hover:bg-foreground/8 hover:text-foreground group-hover/wt:visible focus-visible:visible" aria-label={`${title} 이름 바꾸기`} title="이름 바꾸기 (F2)" onClick={() => setEditing(true)}>
          <Pencil className="size-3.5" />
        </button>
      )}
      {name && (
        <DropdownMenu open={!!menu} onOpenChange={(o) => !o && setMenu(null)}>
          <DropdownMenuTrigger asChild>
            <span aria-hidden className="pointer-events-none absolute size-0" style={{ left: menu?.x ?? 0, top: menu?.y ?? 0 }} />
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="start"
            aria-label={`${title} 메뉴`}
            onCloseAutoFocus={(e) => {
              e.preventDefault();
              const run = after.current;
              after.current = null;
              if (run) run();
              else row.current?.focus();
            }}
          >
            <DropdownMenuItem onSelect={() => (after.current = () => setEditing(true))}>이름 바꾸기</DropdownMenuItem>
            <DropdownMenuItem variant="destructive" onSelect={() => (after.current = () => setRemoving(true))}>삭제…</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {name && removing && <RemoveWorktreeDialog workspaceId={w.id} name={name} title={title ?? name} onClose={() => setRemoving(false)} />}
    </div>
  );
}

// Orca처럼 프로젝트 아래에 worktree 묶음, 그 아래에 채팅 행을 둔다. 기본 묶음은 폴더 자체.
function ChatTree({ w }: { w: WorkspaceView }) {
  const state = useStore();
  const groups = chatGroups(state, w);
  const [renaming, setRenaming] = useState<string | null>(null);
  // 채팅이 없는 worktree와 붙인 이름은 서버 목록에 있다. worktree 채팅이 열리면(가지가 생기면) 다시 읽는다.
  const opened = groups.filter((g) => g.chats.length > 0).map((g) => `${g.worktree ?? ""}:${g.branch ?? ""}`).join("\n");
  useEffect(() => {
    state.loadWorktrees(w.id);
  }, [w.id, opened, state.connected]);
  return (
    <div className="mt-2 flex flex-col gap-1.5 border-t border-foreground/8 pt-2">
      {groups.map((g) => (
        <div key={g.worktree ?? ""} className="flex flex-col gap-0.5">
          <GroupHead w={w} group={g} />
          {g.chats.map((c) => c.id === renaming ? (
            <input
              key={c.id}
              autoFocus
              aria-label="채팅 이름"
              placeholder="비우면 첫 메시지를 씁니다"
              defaultValue={c.title}
              className="ml-4 h-7 min-w-0 rounded-md border border-foreground/20 bg-transparent px-2 text-xs"
              onFocus={(e) => e.currentTarget.select()}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === "Enter") e.currentTarget.blur();
                if (e.key === "Escape") setRenaming(null);
              }}
              onBlur={(e) => {
                // 고치지 않고 나가면 자동 제목을 고정하지 않는다.
                if (e.currentTarget.value !== c.title) state.renameChat(c.id, e.currentTarget.value);
                setRenaming(null);
              }}
            />
          ) : (
            <button
              key={c.id}
              data-slot="chat-row"
              className={cn("ml-4 flex h-7 min-w-0 items-center gap-2 rounded-md px-2 text-left text-xs hover:bg-foreground/6", c.id === w.activeChat && "bg-foreground/8 font-medium")}
              title="두 번 누르거나 F2로 이름 바꾸기"
              onClick={() => state.selectChat(c.id)}
              onDoubleClick={() => setRenaming(c.id)}
              onKeyDown={(e) => e.key === "F2" && setRenaming(c.id)}
            >
              <StatusDot status={c.status} />
              <span className="min-w-0 flex-1 truncate">{c.title}</span>
              {c.goal && <span className="shrink-0 text-xs text-gaon">{c.goal}</span>}
              {c.model && <span className="shrink-0 text-xs text-muted-foreground">{c.model.replace(/^claude-/, "")}</span>}
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}

function RowChip({ className, children }: { className?: string; children: React.ReactNode }) {
  // 물든 틀 위에 놓이므로 바탕을 패널색으로 깐다(틀 위 상태색 글자는 4.5:1이 안 나온다).
  return <span className={cn("inline-flex h-5 shrink-0 items-center gap-1 rounded-md bg-background px-1.5 text-xs font-medium text-muted-foreground", className)}>{children}</span>;
}

function Chip({ className, children }: { className?: string; children: React.ReactNode }) {
  return <span className={cn("inline-flex h-5 items-center gap-1 rounded-md bg-muted px-1.5 text-xs text-muted-foreground", className)}>{children}</span>;
}

function CloseButton({ w, onClose, className }: { w: WorkspaceView; onClose: () => void; className?: string }) {
  return (
    <Tip label="워크스페이스 닫기">
      <button
        data-slot="ws-close"
        className={cn("grid size-5 shrink-0 place-items-center rounded text-muted-foreground hover:bg-foreground/8 hover:text-foreground", className)}
        aria-label={`${w.dir} 닫기`}
        onClick={onClose}
      >
        <X className="size-3.5" />
      </button>
    </Tip>
  );
}

/** 이 워크스페이스의 채팅 중 하나라도 응답 중인지. */
function useBusy(w: WorkspaceView) {
  return useStore((s) => w.chats.some((c) => s.chats[chatKey(w.id, c)]?.streaming));
}

/** 이 워크스페이스에서 승인을 기다리는 도구 호출 수. */
function usePending(w: WorkspaceView) {
  return useStore((s) => w.chats.reduce((n, c) => n + (s.chats[chatKey(w.id, c)]?.pendingPermissions.length ?? 0), 0));
}
