import { PackagePlus } from "lucide-react";
import { useEffect, useState } from "react";
import { useStore } from "../store";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog";
import { Textarea } from "./ui/textarea";

/** 활성 워크스페이스의 worktree 준비 설정. 저장이 곧 실행 승인이라 적은 글을 그대로 보여 주고 저장한다. */
export function WorktreeSetupDialog() {
  const wsId = useStore((s) => s.activeWorkspace);
  const state = useStore((s) => (wsId ? s.worktreeSetup[wsId] : undefined));
  const load = useStore((s) => s.loadWorktreeSetup);
  const save = useStore((s) => s.saveWorktreeSetup);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<{ command: string; files: string } | null>(null);
  // 처음 온 답으로만 채운다. 저장이 거부돼도 고치던 글은 남는다.
  useEffect(() => {
    if (open && state && !draft) setDraft({ command: state.setup.command, files: state.setup.files.join("\n") });
  }, [open, state, draft]);
  const files = draft?.files.split("\n").map((f) => f.trim()).filter(Boolean) ?? [];
  const same = !!draft && !!state && draft.command.trim() === state.setup.command && files.join("\n") === state.setup.files.join("\n");
  return (
    <>
      <button
        className="inline-flex h-5 items-center gap-1 rounded-md bg-muted px-1.5 text-xs text-muted-foreground hover:text-foreground"
        onClick={() => {
          setDraft(null);
          setOpen(true);
          load();
        }}
      >
        <PackagePlus className="size-3.5" />worktree 준비
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent aria-describedby={undefined}>
          <DialogHeader>
            <DialogTitle>worktree 준비</DialogTitle>
          </DialogHeader>
          <p className="text-xs text-muted-foreground">이 폴더의 worktree에 필요한 명령과 파일을 정합니다. 저장하면 이 명령을 내 맥에서 실행하는 것을 승인하는 것입니다. 저장소에 든 설정 파일은 읽지 않습니다.</p>
          <label className="flex flex-col gap-1 text-sm">
            준비 명령
            <Textarea aria-label="준비 명령" rows={2} className="font-mono" placeholder="예: bun install" value={draft?.command ?? ""} disabled={!draft} onChange={(e) => setDraft((d) => d && { ...d, command: e.target.value })} />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            복사할 파일 (한 줄에 하나, 이 폴더 기준)
            <Textarea aria-label="복사할 파일" rows={3} className="font-mono" placeholder="예: .env.local" value={draft?.files ?? ""} disabled={!draft} onChange={(e) => setDraft((d) => d && { ...d, files: e.target.value })} />
          </label>
          {state?.error && <p className="text-xs text-destructive" role="alert">{state.error}</p>}
          {state?.saved && same && <p className="text-xs text-muted-foreground" role="status">저장했습니다.</p>}
          <DialogFooter>
            <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>닫기</Button>
            <Button size="sm" disabled={!draft} onClick={() => draft && save(draft.command, files)}>저장</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
