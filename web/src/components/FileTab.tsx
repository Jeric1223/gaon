import { useEffect, useState } from "react";
import { Code, Eye, GitBranch, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { fileRootKey, useStore } from "../store";
import { ChatMarkdown } from "./ChatMarkdown";
import { CodeEditor } from "./CodeEditor";
import { useShellUi } from "../shellUi";

function bytes(n: number) {
  return n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * 가운데 칸의 파일 탭. 열자마자 편집할 수 있고 ⌘S로 저장한다.
 * 고친 내용은 스토어의 초안(drafts)에 두므로 탭을 닫거나 옮겨도 남는다. worktree면 그 worktree 안의 파일.
 */
export function FileTab({ workspaceId, path, worktree }: { workspaceId: string; path: string; worktree?: string }) {
  const key = fileRootKey(workspaceId, worktree);
  const file = useStore((s) => s.openFiles[key]?.[path]);
  const draft = useStore((s) => s.drafts[key]?.[path]);
  const store = useStore();
  const vimMode = useShellUi((s) => s.vimMode);
  const loadFile = () => store.loadFile(path, worktree);
  const editDraft = (d: { base: string; text: string } | null) => store.editDraft(path, d, worktree);
  const saveFile = (text: string, base: string, force?: boolean) => store.saveFile(path, text, base, { force, worktree });
  // 마크다운은 편집기로 먼저 열고, 미리보기로 바꿔 볼 수 있다.
  const [preview, setPreview] = useState(false);
  useEffect(() => {
    if (!file) loadFile();
  }, [key, path, !file]);

  const view = file?.view;
  const text = view?.kind === "text" ? view.text : undefined;
  const truncated = view?.kind === "text" && !!view.truncated;
  const readOnly = view?.kind === "text" ? (view.readOnly ?? (truncated ? `파일이 커서 앞부분(${bytes(view.text.length)})만 열었습니다(전체 ${bytes(view.size)})` : undefined)) : undefined;
  // 초안을 시작한 뒤 디스크가 바뀌었다(에이전트나 다른 편집기가 고침).
  const conflict = !!draft && text !== undefined && !truncated && text !== draft.base;
  const isMd = /\.(md|markdown)$/i.test(path);
  const save = () => {
    if (draft && !conflict && !file?.saving) saveFile(draft.text, draft.base);
  };

  const body = (() => {
    // 파일이 지워졌거나 못 읽어도 초안이 있으면 편집기로 보여 줘야 복사할 수 있다.
    if (draft && text === undefined) return <CodeEditor key={path} path={path} value={draft.text} readOnly={false} vimMode={vimMode} onChange={(t) => editDraft({ base: draft.base, text: t })} onSave={save} />;
    if (file?.error) return <p className="git-empty bad">{file.error}</p>;
    if (!view) return <p className="git-empty">불러오는 중…</p>;
    if (view.kind === "image") return <div className="file-image"><img src={`data:${view.mediaType};base64,${view.data}`} alt={path} /></div>;
    if (view.kind === "binary") return <p className="git-empty">편집할 수 없는 파일입니다({bytes(view.size)}).</p>;
    if (isMd && preview) return <div className="file-md"><ChatMarkdown text={draft?.text ?? view.text} /></div>;
    const base = draft?.base ?? view.text;
    return <CodeEditor key={path} path={path} value={draft?.text ?? view.text} readOnly={!!readOnly} vimMode={vimMode} onChange={(t) => editDraft({ base, text: t })} onSave={save} />;
  })();

  return (
    <section className="file-tab" aria-label={`${path} 파일`}>
      <header className="file-tab-head">
        {worktree && (
          <span className="file-tab-wt" title={`worktree ${worktree}의 파일`}><GitBranch className="size-3" aria-hidden />{worktree}</span>
        )}
        <span className="file-tab-path" title={path}><bdi>{path}</bdi></span>
        {file?.saving ? <span className="file-tab-state">저장 중…</span> : draft ? <span className="file-tab-state dirty">저장 안 됨</span> : null}
        {isMd && text !== undefined && (
          <Button variant="ghost" size="icon-sm" tooltip={preview ? "편집" : "미리보기"} aria-label={preview ? "편집" : "미리보기"} onClick={() => setPreview(!preview)}>
            {preview ? <Code className="size-3.5" /> : <Eye className="size-3.5" />}
          </Button>
        )}
        <Button variant="ghost" size="icon-sm" tooltip="디스크에서 다시 읽기" aria-label="다시 읽기" onClick={loadFile}>
          <RefreshCw className="size-3.5" />
        </Button>
        <Button size="sm" disabled={!draft || conflict || !!file?.saving} onClick={save} aria-keyshortcuts="Meta+S" tooltip="저장 (⌘S)">저장</Button>
      </header>
      {readOnly && <p className="file-tab-note">읽기 전용: {readOnly}</p>}
      {conflict && (
        <div className="file-tab-conflict" role="alert">
          <span>편집하는 사이 디스크의 파일이 바뀌었습니다(에이전트나 다른 프로그램).</span>
          <Button size="sm" variant="outline" onClick={() => editDraft(null)}>디스크 내용으로 바꾸기</Button>
          <Button size="sm" variant="destructive" onClick={() => saveFile(draft.text, draft.base, true)}>내 내용으로 덮어쓰기</Button>
        </div>
      )}
      {file?.saveError && <p className="file-tab-note bad" role="alert">{file.saveError}</p>}
      <div className="file-tab-body">{body}</div>
    </section>
  );
}
