import { useState } from "react";
import { Activity, ChevronDown, Ellipsis, ShieldAlert, Tag } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { cn } from "@/lib/class-names";
import { workspaceAttention } from "../attention";
import { groupNames, groupedWorkspaces, useGroups } from "../groups";
import { useStore, type WorkspaceView } from "../store";
import { DropArea } from "./WorkspaceDrag";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "./ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "./ui/dropdown-menu";
import { Input } from "./ui/input";

const trigger = "grid size-5 shrink-0 place-items-center rounded text-muted-foreground outline-none hover:bg-foreground/8 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:visible";

/** 워크스페이스를 어느 그룹에 둘지 고른다. */
export function GroupMenu({ dir, className }: { dir: string; className?: string }) {
  const { groupOf, order, assign, reorder } = useGroups();
  // 끌지 않고도 순서를 바꾸게: 같은 묶음의 앞·뒤 폴더.
  const open = useStore(useShallow((s) => s.workspaces.filter((w) => !w.chat).map((w) => w.dir)));
  const { groups, rest } = groupedWorkspaces(open.map((d) => ({ dir: d })), groupOf, order);
  const bundle = (groupOf[dir] ? (groups.find((g) => g.name === groupOf[dir])?.items ?? []) : rest).map((w) => w.dir);
  const at = bundle.indexOf(dir);
  const [naming, setNaming] = useState(false);
  const current = groupOf[dir];
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button data-slot="ws-group" className={cn(trigger, className)} aria-label={`${dir} 그룹 지정`} title="그룹 지정·순서">
            <Tag className="size-3.5" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem disabled={at <= 0} onSelect={() => reorder(dir, bundle[at - 1]!, false, open)}>위로 옮기기</DropdownMenuItem>
          <DropdownMenuItem disabled={at < 0 || at >= bundle.length - 1} onSelect={() => reorder(dir, bundle[at + 1]!, true, open)}>아래로 옮기기</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuLabel>그룹</DropdownMenuLabel>
          {groupNames(groupOf).filter((n) => n !== current).map((n) => (
            <DropdownMenuItem key={n} onSelect={() => assign(dir, n)}>{n}</DropdownMenuItem>
          ))}
          <DropdownMenuItem onSelect={() => setNaming(true)}>새 그룹…</DropdownMenuItem>
          {current && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => assign(dir, null)}>그룹에서 빼기</DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {naming && <NameDialog title="새 그룹" initial="" onSubmit={(name) => assign(dir, name)} onClose={() => setNaming(false)} />}
    </>
  );
}

/** 그룹 머리말과 그 안의 워크스페이스. 접으면 머리말에 급한 것(승인·응답 중)만 남긴다. */
export function GroupSection({ name, items, children }: { name: string; items: WorkspaceView[]; children: React.ReactNode }) {
  const { folded, toggle, rename, dissolve } = useGroups();
  const [renaming, setRenaming] = useState(false);
  const closed = folded.includes(name);
  const att = useStore(
    useShallow((s) => {
      const all = items.map((w) => workspaceAttention(s, w));
      return { waiting: all.reduce((n, a) => n + a.waiting, 0), working: all.reduce((n, a) => n + a.working, 0) };
    }),
  );
  return (
    <DropArea target={{ kind: "group", name }} slot="ws-group-section" className="flex flex-col gap-0.5">
      <div className="group/head flex h-7 items-center gap-1 pr-1">
        <button
          data-slot="group-fold"
          className="flex min-w-0 flex-1 items-center gap-1 rounded-md text-left text-xs font-semibold text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          aria-expanded={!closed}
          onClick={() => toggle(name)}
        >
          <ChevronDown className={cn("size-3.5 shrink-0 transition-transform", closed && "-rotate-90")} />
          <span className="truncate">{name}</span>
          <span className="shrink-0 font-normal">{items.length}</span>
          {closed && att.waiting > 0 && <span className="inline-flex shrink-0 items-center gap-1 text-status-warning"><ShieldAlert className="size-3.5" />승인 {att.waiting}</span>}
          {closed && att.working > 0 && <span className="inline-flex shrink-0 items-center gap-1 text-status-warning"><Activity className="size-3.5" />응답 중</span>}
        </button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button className={cn(trigger, "invisible group-focus-within/head:visible group-hover/head:visible")} aria-label={`${name} 그룹 메뉴`}>
              <Ellipsis className="size-3.5" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => setRenaming(true)}>이름 바꾸기…</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => dissolve(name)}>그룹 해제</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {!closed && <div className="ml-1.5 flex flex-col gap-0.5 border-l border-foreground/10 pl-1.5">{children}</div>}
      {renaming && <NameDialog title="그룹 이름 바꾸기" initial={name} onSubmit={(next) => rename(name, next)} onClose={() => setRenaming(false)} />}
    </DropArea>
  );
}

export function NameDialog({ title, initial, onSubmit, onClose }: { title: string; initial: string; onSubmit: (name: string) => void; onClose: () => void }) {
  const [name, setName] = useState(initial);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!name.trim()) return;
            onSubmit(name);
            onClose();
          }}
        >
          <Input autoFocus aria-label="그룹 이름" placeholder="예: 회사 프로젝트" value={name} onChange={(e) => setName(e.target.value)} />
          <Button type="submit" disabled={!name.trim()}>저장</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
