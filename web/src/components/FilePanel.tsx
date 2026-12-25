import { useEffect, useState } from "react";
import { ChevronDown, ChevronRight, FolderTree, RefreshCw, X } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { Button } from "@/components/ui/button";
import { usePanes } from "../panes/store";
import { chatKey, fileRootKey, fileRootOf, useStore } from "../store";

/** dir("" 또는 "a/b/") 아래 목록. 폴더는 눌러 펼친다. */
function Folder({ dir, depth, expanded, toggle }: { dir: string; depth: number; expanded: Set<string>; toggle: (dir: string) => void }) {
  const wsId = useStore((s) => s.activeWorkspace);
  const root = useStore((s) => (wsId ? fileRootOf(s, wsId) : undefined));
  const key = wsId ? fileRootKey(wsId, root) : "";
  const list = useStore((s) => s.tree[key]?.[dir]);
  // 포커스된 칸에서 보고 있는 파일 탭(같은 곳의 파일)을 트리에서 표시한다.
  const openPath = usePanes((s) => {
    const l = wsId ? s.layouts[wsId] : undefined;
    const t = l?.panes[l.focused]?.tabs[l.panes[l.focused]!.active];
    return t?.kind === "file" && t.worktree === root ? t.path : undefined;
  });
  const openFile = useStore((s) => s.openFile);
  const drafts = useStore((s) => s.drafts[key]);
  const pad = { paddingLeft: 8 + depth * 12 };
  if (!list) return <li className="git-empty" style={pad}>불러오는 중…</li>;
  if (list.error) return <li className="git-empty bad" style={pad}>{list.error}</li>;
  if (list.names.length === 0 && depth > 0) return <li className="git-empty" style={pad}>비어 있음</li>;
  return (
    <>
      {list.names.map((name) => {
        const path = dir + name;
        const isDir = name.endsWith("/");
        const open = isDir && expanded.has(path);
        // 접힌 폴더도 안에 초안이 있으면 표시한다.
        const edited = isDir ? Object.keys(drafts ?? {}).some((p) => p.startsWith(path)) : !!drafts?.[path];
        return (
          <li key={name}>
            <button className={path === openPath ? "git-file on" : "git-file"} style={pad} title={path} onClick={() => (isDir ? toggle(path) : openFile(path, root))}>
              <span className="tree-chev">{isDir && (open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />)}</span>
              <span className="git-name">{isDir ? name.slice(0, -1) : name}</span>
              {edited && <span className="ml-auto size-1.5 shrink-0 rounded-full bg-current" role="img" aria-label="저장하지 않은 편집" title="저장하지 않은 편집" />}
            </button>
            {open && (
              <ul className="tree-sub">
                <Folder dir={path} depth={depth + 1} expanded={expanded} toggle={toggle} />
              </ul>
            )}
          </li>
        );
      })}
    </>
  );
}

/** 오른쪽 파일 탐색기. 파일을 누르면 가운데 칸에 편집 탭으로 연다. */
export function FilePanel({ onClose }: { onClose: () => void }) {
  const wsId = useStore((s) => s.activeWorkspace);
  const root = useStore((s) => (wsId ? fileRootOf(s, wsId) : undefined));
  const { loadTree, loadWorktrees, setFileRoot } = useStore();
  const worktrees = useStore(useShallow((s) => (wsId ? (s.worktrees[wsId]?.list ?? []).map((w) => w.name) : [])));
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  // 새 worktree 채팅은 서버가 worktree를 다 만든 뒤(chat.ready에 가지 이름이 실림)에야 읽을 수 있다. 그때 다시 받는다.
  const ready = useStore((s) => {
    const w = s.workspaces.find((x) => x.id === wsId);
    return w ? s.chats[chatKey(w.id, w.activeChat)]?.worktree?.branch : undefined;
  });
  useEffect(() => {
    setExpanded(new Set());
    loadTree("");
  }, [wsId, root, ready, loadTree]);
  // 새 worktree 채팅을 열었을 수 있으니 보는 곳이 바뀔 때도 목록을 다시 받는다.
  useEffect(() => loadWorktrees(), [wsId, root, loadWorktrees]);
  // 고른 worktree가 목록에 아직 없어도(목록을 받기 전) 선택지에 보여 준다.
  const choices = root && !worktrees.includes(root) ? [...worktrees, root] : worktrees;

  const toggle = (dir: string) => {
    const next = new Set(expanded);
    if (next.has(dir)) next.delete(dir);
    else {
      next.add(dir);
      loadTree(dir);
    }
    setExpanded(next);
  };
  const refresh = () => {
    loadTree("");
    expanded.forEach(loadTree);
  };

  return (
    <aside className="git-panel" aria-label="파일">
      <header className="git-head">
        <FolderTree className="size-3.5" aria-hidden />
        <span className="git-branch">파일</span>
        {choices.length > 0 && (
          <select className="file-root" aria-label="볼 곳" title="원래 폴더 또는 worktree" value={root ?? ""} onChange={(e) => setFileRoot(e.target.value || undefined)}>
            <option value="">원래 폴더</option>
            {choices.map((n) => <option key={n} value={n}>worktree {n}</option>)}
          </select>
        )}
        <Button variant="ghost" size="icon-sm" tooltip="새로고침" aria-label="새로고침" onClick={refresh}>
          <RefreshCw className="size-3.5" />
        </Button>
        <Button variant="ghost" size="icon-sm" tooltip="닫기" aria-label="파일 패널 닫기" onClick={onClose}>
          <X className="size-3.5" />
        </Button>
      </header>
      <ul className="git-files full">
        <Folder dir="" depth={0} expanded={expanded} toggle={toggle} />
      </ul>
    </aside>
  );
}
