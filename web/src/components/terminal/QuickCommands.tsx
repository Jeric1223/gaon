import { useState } from "react";
import { Plus, Play, X, Zap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useQuickCommands } from "../../quickCommands";
import { useShellUi } from "../../shellUi";
import { useStore } from "../../store";
import { useTerminals } from "../../terminal/store";

const EMPTY: never[] = [];

/** 터미널 패널 머리의 빠른 명령 메뉴: 누르면 활성 칸에서 돌리고, x로 지운다. */
export function QuickCommandsMenu({ workspaceId }: { workspaceId: string }) {
  const list = useQuickCommands((s) => s.byWorkspace[workspaceId]) ?? EMPTY;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-xs" tooltip="빠른 명령" aria-label="빠른 명령">
          <Zap />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72">
        <DropdownMenuLabel>빠른 명령 (이 폴더)</DropdownMenuLabel>
        {list.map((q) => (
          <DropdownMenuItem key={q.id} onSelect={() => useTerminals.getState().runCommand(workspaceId, q.command)} title={q.command}>
            <Play />
            <span className="min-w-0 flex-1 truncate">{q.name}</span>
            <button
              data-slot="quick-remove"
              className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
              aria-label={`${q.name} 지우기`}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                e.preventDefault();
                useQuickCommands.getState().remove(workspaceId, q.id);
              }}
            >
              <X className="size-3.5" />
            </button>
          </DropdownMenuItem>
        ))}
        {list.length > 0 && <DropdownMenuSeparator />}
        <DropdownMenuItem onSelect={() => useShellUi.getState().setQuickAdd(true)}>
          <Plus />새 빠른 명령…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** 빠른 명령 추가 창(터미널 메뉴·⌘K에서 연다). 지금 워크스페이스에 저장한다. */
export function QuickCommandDialog() {
  const open = useShellUi((s) => s.quickAdd);
  const setOpen = useShellUi((s) => s.setQuickAdd);
  const workspaceId = useStore((s) => s.activeWorkspace);
  const [name, setName] = useState("");
  const [command, setCommand] = useState("");
  const close = (o: boolean) => {
    setOpen(o);
    if (!o) {
      setName("");
      setCommand("");
    }
  };
  const save = () => {
    if (workspaceId && useQuickCommands.getState().add(workspaceId, name, command)) close(false);
  };
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle>새 빠른 명령</DialogTitle>
          <DialogDescription>이 폴더의 터미널에서 자주 치는 명령을 저장합니다. 누르면 터미널 칸에 그대로 쳐서 실행합니다.</DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <Label className="flex flex-col items-stretch gap-1.5 text-xs font-medium text-muted-foreground">
            이름
            <Input autoFocus value={name} placeholder="테스트" onChange={(e) => setName(e.target.value)} />
          </Label>
          <Label className="flex flex-col items-stretch gap-1.5 text-xs font-medium text-muted-foreground">
            명령
            <Input className="font-mono" value={command} placeholder="bun test" onChange={(e) => setCommand(e.target.value)} />
          </Label>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => close(false)}>취소</Button>
            <Button type="submit" disabled={!workspaceId || !name.trim() || !command.trim()}>저장</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
