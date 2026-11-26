import { useEffect, useState } from "react";
import { FolderOpen, FolderTree, MessageSquarePlus, Package, Settings } from "lucide-react";
import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { activePack, useStore } from "../store";

/** ⌘K 명령 팔레트. 워크스페이스·팩 전환과 자주 쓰는 동작을 검색해서 실행한다. */
export function CommandPalette({ onOpenFolder, onOpenSettings }: { onOpenFolder: () => void; onOpenSettings: () => void }) {
  const { workspaces, activeWorkspace, selectWorkspace, newChat, packs, attachPack } = useStore();
  const pack = useStore(activePack);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // 실행하면 팔레트를 닫는다.
  const run = (fn: () => void) => () => {
    setOpen(false);
    fn();
  };

  return (
    <CommandDialog open={open} onOpenChange={setOpen}>
      <CommandInput placeholder="명령이나 워크스페이스 검색…" />
      <CommandList>
        <CommandEmpty>결과 없음</CommandEmpty>
        <CommandGroup heading="동작">
          {activeWorkspace && (
            <CommandItem onSelect={run(newChat)}>
              <MessageSquarePlus />새 채팅
            </CommandItem>
          )}
          <CommandItem onSelect={run(onOpenFolder)}>
            <FolderOpen />폴더 열기
          </CommandItem>
          <CommandItem onSelect={run(onOpenSettings)}>
            <Settings />설정
          </CommandItem>
        </CommandGroup>
        {workspaces.length > 0 && (
          <CommandGroup heading="워크스페이스">
            {workspaces.map((w) => (
              <CommandItem key={w.id} value={w.dir} onSelect={run(() => selectWorkspace(w.id))} disabled={w.id === activeWorkspace}>
                <FolderTree />
                {w.dir.split("/").filter(Boolean).pop() ?? w.dir}
                <span className="ml-auto truncate text-xs text-muted-foreground">{w.dir}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {activeWorkspace && !pack && packs.length > 0 && (
          <CommandGroup heading="이 워크스페이스에 팩 붙이기">
            {packs.map((p) => (
              <CommandItem key={p.id} value={`팩 ${p.name}`} onSelect={run(() => attachPack(p.id))}>
                <Package />
                {p.name}
              </CommandItem>
            ))}
          </CommandGroup>
        )}
      </CommandList>
    </CommandDialog>
  );
}
