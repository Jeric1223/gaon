import { useEffect, useState } from "react";
import { activeWorkspaceView, useStore } from "../store";
import { useShellUi } from "../shellUi";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog";
import { Input } from "./ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";

// Select는 빈 문자열 값을 받지 않는다. 공백은 가지 이름에 쓸 수 없어 겹치지 않는다.
const HEAD = "current folder";

/** 새 worktree 채팅: 화면에 보일 이름과 갈라 낼 기준 가지를 고른다. */
export function NewWorktreeDialog() {
  const open = useShellUi((s) => s.newWorktree);
  const setOpen = useShellUi((s) => s.setNewWorktree);
  const wsId = useStore((s) => activeWorkspaceView(s)?.id);
  const list = useStore((s) => (wsId ? s.branches[wsId] : undefined));
  const current = useStore((s) => (wsId ? s.git[wsId]?.branch : undefined));
  const saved = useShellUi((s) => (wsId ? s.worktreeBase[wsId] : undefined));
  const setBase = useShellUi((s) => s.setWorktreeBase);
  const loadBranches = useStore((s) => s.loadBranches);
  const newChat = useStore((s) => s.newChat);
  const [label, setLabel] = useState("");

  useEffect(() => {
    if (!open) return;
    setLabel("");
    loadBranches();
  }, [open, wsId, loadBranches]);

  // 지난번에 고른 가지가 없어졌으면 지금 폴더로 돌아간다.
  const base = saved && list?.some((b) => b.name === saved) ? saved : "";
  // 고른 가지를 아직 확인하지 못했는데 만들면 다른 기준에서 갈라진다.
  const waiting = !!saved && !list;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>새 worktree 채팅</DialogTitle>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (waiting) return;
            setOpen(false);
            newChat({ worktree: true, ...(base ? { base } : {}), ...(label.trim() ? { label: label.trim() } : {}) });
          }}
        >
          <label className="flex flex-col gap-1 text-sm">
            이름
            <Input autoFocus aria-label="worktree 이름" maxLength={60} placeholder="비우면 가지 이름을 씁니다" value={label} onChange={(e) => setLabel(e.target.value)} />
          </label>
          <div className="flex flex-col gap-1 text-sm">
            기준 가지
            <Select value={base || HEAD} onValueChange={(v) => wsId && setBase(wsId, v === HEAD ? "" : v)}>
              <SelectTrigger aria-label="기준 가지" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent position="popper" className="max-h-64">
                <SelectItem value={HEAD}>지금 폴더{current ? ` (${current})` : ""}</SelectItem>
                {list?.map((b) => <SelectItem key={b.name} value={b.name}>{b.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          {base && <p className="text-xs text-muted-foreground">직접 고른 가지에서 만든 worktree는 그 안의 .claude 훅·설정을 읽지 않습니다. 원격 가지는 마지막으로 fetch한 상태가 기준입니다.</p>}
          <DialogFooter>
            <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(false)}>취소</Button>
            <Button type="submit" size="sm" disabled={waiting}>만들기</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
