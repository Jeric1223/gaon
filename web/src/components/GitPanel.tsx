import { useEffect } from "react";
import { GitBranch, MessageSquarePlus, RefreshCw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useStore } from "../store";
import { DiffView } from "./DiffView";

// 에이전트가 파일을 고치는 동안에도 목록이 따라오게, 패널이 열려 있고 창이 보일 때만 주기적으로 다시 묻는다.
const REFRESH_MS = 4000;

/** git status 두 글자를 한 글자 표시로. 스테이징 쪽(x)이 비면 작업 트리 쪽(y)을 쓴다. */
function mark(xy: string) {
  if (xy === "??") return "U";
  const c = xy[0] !== " " ? xy[0] : xy[1];
  return c ?? "?";
}

export function GitPanel({ onClose }: { onClose: () => void }) {
  const wsId = useStore((s) => s.activeWorkspace);
  const status = useStore((s) => (wsId ? s.git[wsId] : undefined));
  const open = useStore((s) => (wsId ? s.gitDiff[wsId] : undefined));
  const loadGit = useStore((s) => s.loadGit);
  const loadGitDiff = useStore((s) => s.loadGitDiff);
  const comments = useStore((s) => (wsId ? s.diffComments[wsId] : undefined)) ?? [];
  const addComment = useStore((s) => s.addComment);
  const removeComment = useStore((s) => s.removeComment);
  const commentsToChat = useStore((s) => s.commentsToChat);

  useEffect(() => {
    loadGit();
    const t = setInterval(() => {
      if (!document.hidden) loadGit();
    }, REFRESH_MS);
    return () => clearInterval(t);
  }, [wsId, loadGit]);

  // 보고 있던 파일의 diff도 상태가 새로 올 때마다 다시 받는다(에이전트가 그 파일을 고치는 중일 수 있다).
  const openPath = open?.path;
  const stillChanged = !!openPath && !!status?.files.some((f) => f.path === openPath);
  useEffect(() => {
    if (openPath && stillChanged) loadGitDiff(openPath);
  }, [status, openPath, stillChanged, loadGitDiff]);

  return (
    <aside className="git-panel" aria-label="Git">
      <header className="git-head">
        <GitBranch className="size-3.5" aria-hidden />
        <span className="git-branch" title={status?.upstream ? `${status.branch} → ${status.upstream}` : status?.branch}>
          {status ? status.branch || "(분리된 HEAD)" : "Git"}
        </span>
        {!!status?.ahead && <span className="git-count" title="올리지 않은 커밋">↑{status.ahead}</span>}
        {!!status?.behind && <span className="git-count" title="받지 않은 커밋">↓{status.behind}</span>}
        <Button variant="ghost" size="icon-sm" title="새로고침" aria-label="새로고침" onClick={loadGit}>
          <RefreshCw className="size-3.5" />
        </Button>
        <Button variant="ghost" size="icon-sm" title="닫기" aria-label="Git 패널 닫기" onClick={onClose}>
          <X className="size-3.5" />
        </Button>
      </header>
      {status === undefined && <p className="git-empty">불러오는 중…</p>}
      {status === null && <p className="git-empty">이 폴더는 git 저장소가 아닙니다.</p>}
      {status && status.files.length === 0 && <p className="git-empty">바뀐 파일이 없습니다.</p>}
      {status && status.files.length > 0 && (
        <ul className={open && stillChanged ? "git-files" : "git-files full"}>
          {status.files.map((f) => {
            const cut = f.path.lastIndexOf("/");
            return (
              <li key={f.path}>
                <button className={f.path === openPath ? "git-file on" : "git-file"} title={f.path} onClick={() => loadGitDiff(f.path)}>
                  <span className={`git-mark m-${mark(f.xy)}`}>{mark(f.xy)}</span>
                  <span className="git-name">{f.path.slice(cut + 1)}</span>
                  {cut > 0 && <span className="git-dir"><bdi>{f.path.slice(0, cut)}</bdi></span>}
                </button>
              </li>
            );
          })}
          {status.truncated && <li className="git-empty">파일이 많아 일부만 보여 줍니다.</li>}
        </ul>
      )}
      {open && stillChanged && (
        <section className="git-diff" aria-label={`${open.path} 변경`}>
          <div className="git-diff-head" title={open.path}>
            <span className="git-name"><bdi>{open.path}</bdi></span>
            {open.diff && (
              <>
                {open.diff.created && <span className="git-dir">새 파일</span>}
                <span className="ok">+{open.diff.added}</span>
                <span className="bad">−{open.diff.removed}</span>
              </>
            )}
          </div>
          {open.diff ? (
            <DiffView
              diff={open.diff}
              comments={comments.filter((c) => c.path === open.path)}
              onAdd={(spot) => addComment({ ...spot, path: open.path })}
              onRemove={removeComment}
            />
          ) : <p className="git-empty">보여 줄 변경이 없습니다(바이너리이거나 내용이 같음).</p>}
        </section>
      )}
      {comments.length > 0 && (
        <footer className="git-foot">
          <button onClick={commentsToChat}>
            <MessageSquarePlus className="size-3.5" aria-hidden />
            코멘트 {comments.length}개 채팅에 넣기
          </button>
        </footer>
      )}
    </aside>
  );
}
