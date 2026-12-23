import { useEffect, useMemo, useState } from "react";
import { FileText } from "lucide-react";
import { CommandDialog, CommandEmpty, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { rankFiles } from "../quickOpen";
import { fileRootKey, fileRootOf, useStore } from "../store";

// 수만 개를 다 그리면 느려서 상위 몇 개만 보여 준다.
const LIMIT = 50;

/** ⌘P 빠른 열기. 활성 워크스페이스(파일 탐색기가 보는 worktree가 있으면 그 안)의 파일을 이름으로 찾아 편집 탭으로 연다. */
export function QuickOpen({ onOpen }: { onOpen: (path: string) => void }) {
  const wsId = useStore((s) => s.activeWorkspace);
  const files = useStore((s) => (wsId ? s.allFiles[fileRootKey(wsId, fileRootOf(s, wsId))] : undefined));
  const loadAllFiles = useStore((s) => s.loadAllFiles);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (!wsId) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "p") {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [wsId]);

  // 열 때마다 새로 받는다(에이전트가 파일을 만들었을 수 있다). 받는 동안은 지난 목록으로 찾는다.
  useEffect(() => {
    if (open) {
      setQuery("");
      loadAllFiles();
    }
  }, [open, loadAllFiles]);

  const hits = useMemo(() => rankFiles(files?.paths ?? [], query, LIMIT), [files, query]);

  return (
    <CommandDialog open={open} onOpenChange={setOpen} shouldFilter={false} title="파일 열기">
      <CommandInput placeholder="파일 이름으로 찾기…" value={query} onValueChange={setQuery} />
      <CommandList>
        <CommandEmpty>{files ? "맞는 파일 없음" : "불러오는 중…"}</CommandEmpty>
        {hits.map((p) => {
          const cut = p.lastIndexOf("/");
          return (
            <CommandItem
              key={p}
              value={p}
              onSelect={() => {
                setOpen(false);
                onOpen(p);
              }}
            >
              <FileText />
              {p.slice(cut + 1)}
              {cut > 0 && <span className="ml-auto truncate text-xs text-muted-foreground">{p.slice(0, cut)}</span>}
            </CommandItem>
          );
        })}
        {files?.truncated && <p className="px-3 py-2 text-xs text-muted-foreground">파일이 많아 앞부분만 찾습니다.</p>}
      </CommandList>
    </CommandDialog>
  );
}
