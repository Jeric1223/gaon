import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronRight, Code, Eye, FolderTree, Pencil, RefreshCw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { FileView } from "../../../shared/protocol";
import { useStore } from "../store";
import { ChatMarkdown } from "./ChatMarkdown";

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

/** 뷰어 안 편집기. 저장이 끝나면(saving이 풀리고 오류가 없으면) 보기로 돌아간다. */
function Editor({ path, base, onDone }: { path: string; base: string; onDone: () => void }) {
  const [draft, setDraft] = useState(base);
  const saving = useStore((s) => (s.activeWorkspace ? s.fileView[s.activeWorkspace]?.saving : undefined));
  const saveError = useStore((s) => (s.activeWorkspace ? s.fileView[s.activeWorkspace]?.saveError : undefined));
  const saveFile = useStore((s) => s.saveFile);
  const wasSaving = useRef(false);
  useEffect(() => {
    if (wasSaving.current && !saving && !saveError) onDone();
    wasSaving.current = !!saving;
  }, [saving, saveError, onDone]);
  const save = () => {
    if (!saving && draft !== base) saveFile(path, draft, base);
  };
  return (
    <div className="file-edit">
      <textarea
        aria-label={`${path} 편집`}
        value={draft}
        spellCheck={false}
        autoFocus
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === "s") {
            e.preventDefault();
            save();
          }
        }}
      />
      {saveError && <p className="git-commit-error" role="alert">{saveError}</p>}
      <div className="git-commit-actions">
        <Button variant="ghost" size="sm" onClick={onDone}>취소</Button>
        <Button size="sm" disabled={!!saving || draft === base} onClick={save} aria-keyshortcuts="Meta+S">{saving ? "저장 중…" : "저장"}</Button>
      </div>
    </div>
  );
}

export function FilePanel({ onClose }: { onClose: () => void }) {
  const wsId = useStore((s) => s.activeWorkspace);
  const file = useStore((s) => (wsId ? s.fileView[wsId] : undefined));
  const loadTree = useStore((s) => s.loadTree);
  const openFile = useStore((s) => s.openFile);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState(false);
  // 마크다운은 그려서 먼저 보여 주고, 원문 보기로 바꿀 수 있다.
  const [raw, setRaw] = useState(false);
  const path = file?.path;
  useEffect(() => setEditing(false), [path, wsId]);
  const text = file?.view?.kind === "text" && !file.view.truncated ? file.view.text : undefined;
  const isMd = !!path && /\.(md|markdown)$/i.test(path);

  useEffect(() => {
    setExpanded(new Set());
    loadTree("");
  }, [wsId, loadTree]);

  const stopEditing = useCallback(() => setEditing(false), []);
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
    // 편집 중에 다시 읽으면 쓰던 내용이 사라진다.
    if (file && !editing) openFile(file.path);
  };

  return (
    <aside className="git-panel" aria-label="파일">
      <header className="git-head">
        <FolderTree className="size-3.5" aria-hidden />
        <span className="git-branch">파일</span>
        <Button variant="ghost" size="icon-sm" tooltip="새로고침" aria-label="새로고침" onClick={refresh}>
          <RefreshCw className="size-3.5" />
        </Button>
        <Button variant="ghost" size="icon-sm" tooltip="닫기" aria-label="파일 패널 닫기" onClick={onClose}>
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
            {isMd && text !== undefined && !editing && (
              <Button variant="ghost" size="icon-sm" tooltip={raw ? "미리보기" : "원문 보기"} aria-label={raw ? "미리보기" : "원문 보기"} onClick={() => setRaw(!raw)}>
                {raw ? <Eye className="size-3" /> : <Code className="size-3" />}
              </Button>
            )}
            {text !== undefined && !editing && (
              <Button variant="ghost" size="icon-sm" tooltip="편집" aria-label="편집" onClick={() => setEditing(true)}>
                <Pencil className="size-3" />
              </Button>
            )}
            <Button variant="ghost" size="icon-sm" tooltip="닫기" aria-label="뷰어 닫기" onClick={() => openFile(null)}>
              <X className="size-3" />
            </Button>
          </div>
          {file.error ? (
            <p className="git-empty bad">{file.error}</p>
          ) : editing && text !== undefined ? (
            <Editor key={path} path={file.path} base={text} onDone={stopEditing} />
          ) : isMd && !raw && text !== undefined ? (
            <div className="file-md"><ChatMarkdown text={text} /></div>
          ) : file.view ? (
            <Viewer view={file.view} />
          ) : (
            <p className="git-empty">불러오는 중…</p>
          )}
        </section>
      )}
    </aside>
  );
}
