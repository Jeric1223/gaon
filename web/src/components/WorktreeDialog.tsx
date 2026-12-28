import { GitBranch } from "lucide-react";
import { useState } from "react";
import { useStore } from "../store";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "./ui/dialog";

/** 활성 워크스페이스에 가온이 만든 worktree 목록과 정리. 지우기는 한 번 더 확인한다. */
export function WorktreeDialog() {
  const { activeWorkspace, loadWorktrees, removeWorktree } = useStore();
  const state = useStore((s) => (activeWorkspace ? s.worktrees[activeWorkspace] : undefined));
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);
  const show = () => {
    loadWorktrees();
    setConfirming(null);
    setOpen(true);
  };
  return (
    <>
      <button className="inline-flex h-5 items-center gap-1 rounded-md bg-muted px-1.5 text-xs text-muted-foreground hover:text-foreground" onClick={show}>
        <GitBranch className="size-3.5" />worktree 정리
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>worktree 정리</DialogTitle>
          </DialogHeader>
          <p className="text-xs text-muted-foreground">
            폴더만 지우고 가지(branch)는 남깁니다. 커밋 안 한 변경이 있으면 지울 수 없지만, .gitignore에 있는 파일(.env, node_modules 등)은 폴더와 함께 지워집니다.
          </p>
          {state?.error && <p className="text-xs text-destructive">{state.error}</p>}
          {state && state.list.length === 0 && <p className="text-sm text-muted-foreground">가온이 만든 worktree가 없습니다.</p>}
          <ul className="flex max-h-72 flex-col gap-1 overflow-y-auto">
            {state?.list.map((w) => (
              <li key={w.name} className="flex items-center gap-2 text-sm">
                <span className="min-w-0 flex-1 truncate" title={w.path}>{w.label ? `${w.label} (${w.branch || w.name})` : w.branch || w.name}</span>
                {w.dirty ? (
                  <span className="shrink-0 text-xs text-status-warning">커밋 안 한 변경 있음</span>
                ) : confirming === w.name ? (
                  <>
                    <Button variant="ghost-muted" size="xs" onClick={() => setConfirming(null)}>취소</Button>
                    <Button variant="destructive" size="xs" onClick={() => { setConfirming(null); removeWorktree(w.name); }}>폴더 지우기</Button>
                  </>
                ) : (
                  <Button variant="ghost-destructive" size="xs" onClick={() => setConfirming(w.name)}>지우기…</Button>
                )}
              </li>
            ))}
          </ul>
        </DialogContent>
      </Dialog>
    </>
  );
}
