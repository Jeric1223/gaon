import { useEffect, useMemo } from "react";
import { GitBranch } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { CommandDialog, CommandEmpty, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { useStore } from "../store";
import { jumpToWorktree, worktreeTargets } from "../worktreeJump";

/** ⇧⌘O worktree 바로 가기. 모든 폴더의 가온 worktree를 찾아, 열린 채팅으로 가거나 그 worktree에서 새 채팅을 연다. */
export function WorktreeJump({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  // 목록은 매번 새 객체라 원본 상태만 골라 받고 여기서 만든다.
  const src = useStore(useShallow((s) => ({ workspaces: s.workspaces, activeWorkspace: s.activeWorkspace, chats: s.chats, worktrees: s.worktrees })));
  const targets = useMemo(() => worktreeTargets(src), [src]);
  const loadWorktrees = useStore((s) => s.loadWorktrees);

  // 열 때마다 모든 폴더의 목록을 새로 받는다(분업·다른 창에서 만들었을 수 있다).
  useEffect(() => {
    if (!open) return;
    for (const w of useStore.getState().workspaces) if (!w.chat) loadWorktrees(w.id);
  }, [open, loadWorktrees]);

  return (
    <CommandDialog open={open} onOpenChange={onOpenChange} title="worktree로 이동">
      <CommandInput placeholder="worktree·가지·폴더 이름으로 찾기…" />
      <CommandList>
        <CommandEmpty>가온 worktree가 없습니다. 탭 추가 메뉴의 "새 채팅 (worktree)"로 만들 수 있어요.</CommandEmpty>
        {targets.map((t) => (
          <CommandItem
            key={`${t.workspaceId}\n${t.name}`}
            value={`${t.label ?? ""} ${t.name} ${t.branch ?? ""} ${t.folder} ${t.workspaceId}`}
            onSelect={() => {
              onOpenChange(false);
              jumpToWorktree(t);
            }}
          >
            <GitBranch />
            <span className="truncate">{t.label ?? t.name}</span>
            {t.branch && <span className="truncate text-xs text-muted-foreground">{t.branch}</span>}
            <span className="ml-auto flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
              {t.dirty && <span className="text-status-warning">변경 있음</span>}
              {t.chatId ? <span>채팅 열림</span> : <span>새 채팅</span>}
              <span>{t.folder}</span>
            </span>
          </CommandItem>
        ))}
      </CommandList>
    </CommandDialog>
  );
}
