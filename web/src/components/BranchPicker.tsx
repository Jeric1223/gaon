import { useEffect } from "react";
import { Cloud, GitBranch } from "lucide-react";
import { CommandDialog, CommandEmpty, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { activeWorkspaceView, useStore } from "../store";
import { useShellUi } from "../shellUi";
import { worktreeNameFor } from "../branches";

/** 가지 골라 새 채팅: 고른 가지 자체를 worktree로 꺼내 그 안에서 채팅을 연다. 이미 체크아웃된 가지는 git이 거부하므로 막는다. */
export function BranchPicker() {
  const open = useShellUi((s) => s.branchPicker);
  const setOpen = useShellUi((s) => s.setBranchPicker);
  const wsId = useStore((s) => activeWorkspaceView(s)?.id);
  const list = useStore((s) => (wsId ? s.branches[wsId] : undefined));
  const loadBranches = useStore((s) => s.loadBranches);
  const newChat = useStore((s) => s.newChat);

  // 열 때마다 새로 받는다(다른 곳에서 가지를 만들거나 체크아웃했을 수 있다).
  useEffect(() => {
    if (open) loadBranches();
  }, [open, wsId, loadBranches]);

  return (
    <CommandDialog open={open} onOpenChange={setOpen} title="가지 골라 새 채팅">
      <CommandInput placeholder="가지 이름으로 찾기…" />
      <CommandList>
        <CommandEmpty>{list ? "맞는 가지가 없습니다. 검색어를 바꿔 보세요(저장소가 아니면 터미널에서 git init)." : "가지 목록을 받는 중…"}</CommandEmpty>
        {list?.map((b) => (
          <CommandItem
            key={b.name}
            value={b.name}
            disabled={b.checkedOut}
            onSelect={() => {
              setOpen(false);
              newChat({ worktree: worktreeNameFor(b.name, b.remote), branch: b.name });
            }}
          >
            {b.remote ? <Cloud /> : <GitBranch />}
            <span className="truncate">{b.name}</span>
            {b.checkedOut && <span className="ml-auto text-xs text-muted-foreground">이미 열려 있음</span>}
            {b.remote && <span className="ml-auto text-xs text-muted-foreground">원격</span>}
          </CommandItem>
        ))}
      </CommandList>
    </CommandDialog>
  );
}
