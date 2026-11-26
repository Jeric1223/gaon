import { useState } from "react";
import { Activity, ChevronDown, Folder, FolderPlus, MessageSquare, ShieldAlert, X } from "lucide-react";
import { cn } from "@/lib/class-names";
import { chatKey, useStore, workspaceStatus, type WorkspaceView } from "../store";
import { StatusDot } from "./StatusDot";

// 접이식 섹션 머리말 + 활성 워크스페이스만 카드로 펼치는 구성은 Orca 사이드바(SidebarSectionHeader, WorktreeCard)를 따랐다.
export function WorkspaceList({ onAdd }: { onAdd: () => void }) {
  const { workspaces, activeWorkspace } = useStore();
  const [folded, setFolded] = useState(false);
  return (
    <div className="flex min-h-0 flex-col">
      <div className="group mt-2 flex h-8 items-center justify-between gap-1.5 pr-1">
        <button
          data-slot="section-fold"
          className="flex min-w-0 flex-1 items-center gap-1 rounded-md text-xs font-semibold text-muted-foreground/80 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          aria-expanded={!folded}
          onClick={() => setFolded((f) => !f)}
        >
          <ChevronDown className={cn("size-3.5 shrink-0 transition-transform", folded && "-rotate-90")} />
          워크스페이스
        </button>
        <button
          data-slot="section-action"
          className="grid size-6 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
          aria-label="폴더 열기"
          title="폴더 열기"
          onClick={onAdd}
        >
          <FolderPlus className="size-4" />
        </button>
      </div>
      {!folded && (
        <div className="flex flex-col gap-0.5">
          {workspaces.length === 0 && <p className="px-2 py-1 text-xs text-muted-foreground">폴더를 열어 시작하세요</p>}
          {workspaces.map((w) => (w.id === activeWorkspace ? <ActiveCard key={w.id} w={w} /> : <Row key={w.id} w={w} />))}
        </div>
      )}
    </div>
  );
}

const nameOf = (dir: string) => dir.split("/").filter(Boolean).pop() ?? dir;

function Row({ w }: { w: WorkspaceView }) {
  const { selectWorkspace, closeWorkspace } = useStore();
  const status = useStore((s) => workspaceStatus(s, w));
  return (
    <div className="group/row relative flex h-8 items-center rounded-lg hover:bg-accent/60">
      <button data-slot="ws-row" className="flex min-w-0 flex-1 items-center gap-2 px-2 text-left text-[13px] font-semibold" title={w.dir} onClick={() => selectWorkspace(w.id)}>
        <Folder className="size-4 shrink-0 text-muted-foreground" />
        <span className="truncate">{nameOf(w.dir)}</span>
        <StatusDot status={status} />
      </button>
      <CloseButton w={w} onClose={() => closeWorkspace(w.id)} className="invisible group-hover/row:visible" />
    </div>
  );
}

function ActiveCard({ w }: { w: WorkspaceView }) {
  const { closeWorkspace } = useStore();
  const pack = useStore((s) => s.wsPacks[w.id]?.manifest);
  const busy = useBusy(w);
  const pending = usePending(w);
  return (
    <div className="group/row relative rounded-lg border border-foreground/40 bg-accent px-2 py-2 text-accent-foreground ring-1 ring-inset ring-ring/60">
      <div className="flex items-center gap-2">
        <Folder className="size-4 shrink-0" />
        <span className="min-w-0 flex-1 truncate text-[13px] font-semibold">{nameOf(w.dir)}</span>
        <CloseButton w={w} onClose={() => closeWorkspace(w.id)} />
      </div>
      <p className="mt-1 truncate pl-6 text-xs text-muted-foreground" title={w.dir}>{w.dir}</p>
      <div className="mt-2 flex flex-wrap gap-1 pl-6">
        <Chip>
          <MessageSquare className="size-3" />채팅 {w.chats.length}
        </Chip>
        {busy && (
          <Chip className="text-status-warning">
            <Activity className="size-3" />응답 중
          </Chip>
        )}
        {pending > 0 && (
          <Chip className="text-status-warning">
            <ShieldAlert className="size-3" />승인 {pending}
          </Chip>
        )}
        {pack && <Chip>{pack.name}</Chip>}
      </div>
    </div>
  );
}

function Chip({ className, children }: { className?: string; children: React.ReactNode }) {
  return <span className={cn("inline-flex h-5 items-center gap-1 rounded-md bg-background/60 px-1.5 text-[11px] text-muted-foreground", className)}>{children}</span>;
}

function CloseButton({ w, onClose, className }: { w: WorkspaceView; onClose: () => void; className?: string }) {
  return (
    <button
      data-slot="ws-close"
      className={cn("grid size-5 shrink-0 place-items-center rounded text-muted-foreground hover:bg-background/60 hover:text-foreground", className)}
      aria-label={`${w.dir} 닫기`}
      title="워크스페이스 닫기"
      onClick={onClose}
    >
      <X className="size-3.5" />
    </button>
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
