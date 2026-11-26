import { useEffect, useState } from "react";
import { ChevronDown, ChevronRight, FolderTree, RefreshCw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { FileView } from "../../../shared/protocol";
import { useStore } from "../store";

function bytes(n: number) {
  return n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/** dir("" 또는 "a/b/") 아래 목록. 폴더는 눌러 펼친다. */
function Folder({ dir, depth, expanded, toggle }: { dir: string; depth: number; expanded: Set<string>; toggle: (dir: string) => void }) {
  const wsId = useStore((s) => s.activeWorkspace);
  const list = useStore((s) => (wsId ? s.tree[wsId]?.[dir] : undefined));
  const openPath = useStore((s) => (wsId ? s.fileView[wsId]?.path : undefined));
  const openFile = useStore((s) => s.openFile);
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
        return (
          <li key={name}>
            <button className={path === openPath ? "git-file on" : "git-file"} style={pad} title={path} onClick={() => (isDir ? toggle(path) : openFile(path))}>
              <span className="tree-chev">{isDir && (open ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />)}</span>
              <span className="git-name">{isDir ? name.slice(0, -1) : name}</span>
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

function Viewer({ view }: { view: FileView }) {
  if (view.kind === "image") return <div className="file-image"><img src={`data:${view.mediaType};base64,${view.data}`} alt="" /></div>;
  if (view.kind === "binary") return <p className="git-empty">미리 볼 수 없는 파일입니다({bytes(view.size)}).</p>;
  const lines = view.text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  return (
    <div className="diff-body">
      {lines.map((l, i) => (
        <div className="diff-line" key={i}>
          <span className="diff-n">{i + 1}</span>
          <span className="diff-text">{l || " "}</span>
        </div>
      ))}
      {view.truncated && <div className="diff-more">파일이 커서 앞부분({bytes(view.text.length)})만 보여 줍니다(전체 {bytes(view.size)})</div>}
    </div>
  );
}

export function FilePanel({ onClose }: { onClose: () => void }) {
  const wsId = useStore((s) => s.activeWorkspace);
  const file = useStore((s) => (wsId ? s.fileView[wsId] : undefined));
  const loadTree = useStore((s) => s.loadTree);
  const openFile = useStore((s) => s.openFile);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  useEffect(() => {
    setExpanded(new Set());
    loadTree("");
  }, [wsId, loadTree]);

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
    if (file) openFile(file.path);
  };

  return (
    <aside className="git-panel" aria-label="파일">
      <header className="git-head">
        <FolderTree className="size-3.5" aria-hidden />
        <span className="git-branch">파일</span>
        <Button variant="ghost" size="icon-sm" title="새로고침" aria-label="새로고침" onClick={refresh}>
          <RefreshCw className="size-3.5" />
        </Button>
        <Button variant="ghost" size="icon-sm" title="닫기" aria-label="파일 패널 닫기" onClick={onClose}>
          <X className="size-3.5" />
        </Button>
      </header>
      <ul className={file ? "git-files" : "git-files full"}>
        <Folder dir="" depth={0} expanded={expanded} toggle={toggle} />
      </ul>
      {file && (
        <section className="git-diff" aria-label={`${file.path} 내용`}>
          <div className="git-diff-head" title={file.path}>
            <span className="git-name"><bdi>{file.path}</bdi></span>
            {file.view && file.view.kind !== "binary" && <span className="git-count">{bytes(file.view.size)}</span>}
            <Button variant="ghost" size="icon-sm" title="닫기" aria-label="뷰어 닫기" onClick={() => openFile(null)}>
              <X className="size-3" />
            </Button>
          </div>
          {file.error ? <p className="git-empty bad">{file.error}</p> : file.view ? <Viewer view={file.view} /> : <p className="git-empty">불러오는 중…</p>}
        </section>
      )}
    </aside>
  );
}
