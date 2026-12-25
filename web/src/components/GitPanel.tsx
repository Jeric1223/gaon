import { useEffect, useState } from "react";
import { CircleCheck, CircleMinus, CircleX, FileDiff, FilePen, GitBranch, LoaderCircle, MessageSquarePlus, Minus, Plus, RefreshCw, Sparkles, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { pushBehind, useStore } from "../store";
import { DiffView } from "./DiffView";
import { DiscardConfirm, DISCARD_LABEL, type DiscardAsk } from "./DiscardConfirm";
import { GitPush } from "./GitPush";
import { PrCreate } from "./PrCreate";
import { PrComments } from "./PrComments";
import { quoteDiff } from "../quote";
import { ImageCompare } from "./viewers";
import { Tip } from "./Tip";
import { checkSummary } from "../prChecks";

// 에이전트가 파일을 고치는 동안에도 목록이 따라오게, 패널이 열려 있고 창이 보일 때만 주기적으로 다시 묻는다.
const REFRESH_MS = 4000;
// 진행 중인 CI 체크가 있을 때만 PR을 다시 묻는다(GitHub 요청이라 길게).
const CHECKS_MS = 30_000;
const CHECK_ICON = { pass: CircleCheck, fail: CircleX, pending: LoaderCircle, skip: CircleMinus } as const;
const CHECK_LABEL = { pass: "통과", fail: "실패", pending: "진행 중", skip: "건너뜀" } as const;

/** git status 두 글자 중 한쪽(올린 쪽 x 또는 작업 트리 쪽 y)을 한 글자 표시로. 새 파일(??)은 U. */
const mark = (xy: string, staged: boolean) => (xy === "??" ? "U" : (staged ? xy[0] : xy[1]) ?? "?");
const isStaged = (xy: string) => xy[0] !== " " && xy[0] !== "?";
const isUnstaged = (xy: string) => xy[1] !== " ";

export function GitPanel({ onClose }: { onClose: () => void }) {
  const wsId = useStore((s) => s.activeWorkspace);
  const status = useStore((s) => (wsId ? s.git[wsId] : undefined));
  const open = useStore((s) => (wsId ? s.gitDiff[wsId] : undefined));
  const loadGit = useStore((s) => s.loadGit);
  const pr = useStore((s) => (wsId ? s.gitPr[wsId] : undefined));
  const loadGitPr = useStore((s) => s.loadGitPr);
  const prHelp = useStore((s) => (wsId ? s.gitPrHelp[wsId] : undefined));
  const loadGitDiff = useStore((s) => s.loadGitDiff);
  const comments = useStore((s) => (wsId ? s.diffComments[wsId] : undefined)) ?? [];
  const addComment = useStore((s) => s.addComment);
  const removeComment = useStore((s) => s.removeComment);
  const commentsToChat = useStore((s) => s.commentsToChat);
  const stageFiles = useStore((s) => s.stageFiles);
  const box = useStore((s) => (wsId ? s.commitBox[wsId] : undefined));
  const setCommitDraft = useStore((s) => s.setCommitDraft);
  const commit = useStore((s) => s.commit);
  const suggestCommit = useStore((s) => s.suggestCommit);
  const openAllDiffs = useStore((s) => s.openAllDiffs);
  const fixCi = useStore((s) => s.fixCi);
  const ci = useStore((s) => (wsId ? s.ciBox[wsId] : undefined));
  const quoteToChat = useStore((s) => s.quoteToChat);
  const discardHunk = useStore((s) => s.discardHunk);
  const discardError = useStore((s) => (wsId ? s.discardError[wsId] : undefined));
  const [asking, setAsking] = useState<DiscardAsk | null>(null);
  const discard = open?.discard;

  useEffect(() => {
    loadGit();
    const t = setInterval(() => {
      if (!document.hidden) loadGit();
    }, REFRESH_MS);
    return () => clearInterval(t);
  }, [wsId, loadGit]);

  // PR 조회는 GitHub에 요청하므로 주기적으로 하지 않고, 패널을 열거나 가지가 바뀔 때만 한다.
  useEffect(() => {
    if (status?.branch) loadGitPr();
  }, [wsId, status?.branch, loadGitPr]);
  const checks = pr ? checkSummary(pr.checks) : null;
  useEffect(() => {
    if (!checks?.pending) return;
    const t = setInterval(() => !document.hidden && loadGitPr(), CHECKS_MS);
    return () => clearInterval(t);
  }, [checks?.pending, loadGitPr]);

  // 보고 있던 파일의 diff도 상태가 새로 올 때마다 다시 받는다(에이전트가 그 파일을 고치는 중일 수 있다).
  const openPath = open?.path;
  const stillChanged = !!openPath && !!status?.files.some((f) => f.path === openPath);
  const openFile = useStore((s) => s.openFile);
  // git 경로는 저장소 루트 기준이다. 워크스페이스가 하위 폴더면 prefix를 떼야 파일 탭으로 열 수 있다(밖의 파일은 열 수 없음).
  const editPath = openPath && (!status?.prefix ? openPath : openPath.startsWith(status.prefix) ? openPath.slice(status.prefix.length) : null);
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
        {!!status?.files.length && (
          <Button variant="ghost" size="icon-sm" tooltip="모든 변경 한 화면에" aria-label="모든 변경 한 화면에" onClick={openAllDiffs}>
            <FileDiff className="size-3.5" />
          </Button>
        )}
        <Button variant="ghost" size="icon-sm" tooltip="새로고침" aria-label="새로고침" onClick={() => { loadGit(); loadGitPr(); }}>
          <RefreshCw className="size-3.5" />
        </Button>
        <Button variant="ghost" size="icon-sm" tooltip="닫기" aria-label="Git 패널 닫기" onClick={onClose}>
          <X className="size-3.5" />
        </Button>
      </header>
      {status && wsId && <GitPush
        key={wsId}
        workspaceId={wsId}
        branch={status.branch}
        behind={pushBehind(status)}
      />}
      {status?.branch && prHelp && <p className="git-empty" role="note">{prHelp}</p>}
      {/* 열린 PR이 있으면 새로 만들 것이 없다. */}
      {status?.branch && wsId && pr?.state !== "OPEN" && <PrCreate key={wsId} workspaceId={wsId} />}
      {pr && (
        <a className="block truncate px-3 py-1 text-xs underline-offset-2 hover:underline" href={pr.url} target="_blank" rel="noreferrer noopener" title={pr.title}>
          PR #{pr.number} · {pr.state === "OPEN" ? "열림" : pr.state === "MERGED" ? "병합됨" : "닫힘"} — {pr.title}
        </a>
      )}
      {pr && wsId && <PrComments key={wsId} workspaceId={wsId} />}
      {pr && checks && (
        <details className="pr-checks">
          <summary className={checks.level}>{checks.label}</summary>
          <ul>
            {pr.checks.map((c, i) => {
              const Icon = CHECK_ICON[c.state];
              return (
                <li key={i} className={c.state}>
                  <Icon className={`size-3.5 shrink-0 ${c.state === "pending" ? "animate-spin" : ""}`} aria-label={CHECK_LABEL[c.state]} />
                  {c.url ? <a href={c.url} target="_blank" rel="noreferrer noopener" title={`${c.name} · ${CHECK_LABEL[c.state]}`}>{c.name}</a> : <span title={CHECK_LABEL[c.state]}>{c.name}</span>}
                </li>
              );
            })}
          </ul>
        </details>
      )}
      {pr && checks?.level === "bad" && (
        <div className="git-push">
          <Button size="sm" variant="outline" disabled={!!ci?.busy} onClick={fixCi}>
            {ci?.busy ? <LoaderCircle className="size-3.5 animate-spin" /> : <MessageSquarePlus className="size-3.5" />}
            {ci?.busy ? "로그 읽는 중…" : "채팅에서 고치기"}
          </Button>
          {ci?.filled && <p role="status">입력창에 로그를 채웠습니다. 확인한 뒤 직접 보내세요.</p>}
          {ci?.error && <p className="git-commit-error" role="alert">{ci.error}</p>}
        </div>
      )}
      {discardError && <p className="git-commit-error px-3 py-1" role="alert">{discardError.path}: {discardError.error}</p>}
      {status === undefined && <p className="git-empty">불러오는 중…</p>}
      {status === null && <p className="git-empty">이 폴더는 git 저장소가 아닙니다. 터미널(⌃`)에서 <code>git init</code>을 실행하면 바뀐 파일을 여기서 봅니다.</p>}
      {status && status.files.length === 0 && <p className="git-empty">바뀐 파일이 없습니다.</p>}
      {status && status.files.length > 0 && (
        <ul className={open && stillChanged ? "git-files" : "git-files full"}>
          {[true, false].map((staged) => {
            const files = status.files.filter((f) => (staged ? isStaged(f.xy) : isUnstaged(f.xy)));
            if (files.length === 0) return null;
            const paths = files.map((f) => f.path);
            return (
              <li key={staged ? "staged" : "changes"}>
                <div className="git-group">
                  <span>{staged ? "올린 변경" : "변경"} {files.length}</span>
                  <Tip label={staged ? "모두 내리기" : "모두 올리기"}>
                    <button aria-label={staged ? "모두 내리기" : "모두 올리기"} onClick={() => stageFiles(paths, !staged)}>
                      {staged ? <Minus className="size-3.5" /> : <Plus className="size-3.5" />}
                    </button>
                  </Tip>
                </div>
                <ul>
                  {files.map((f) => {
                    const cut = f.path.lastIndexOf("/");
                    const m = mark(f.xy, staged);
                    return (
                      <li key={f.path} className="git-row">
                        <button className={f.path === openPath ? "git-file on" : "git-file"} title={f.path} onClick={() => loadGitDiff(f.path)}>
                          <span className={`git-mark m-${m}`}>{m}</span>
                          <span className="git-name">{f.path.slice(cut + 1)}</span>
                          {cut > 0 && <span className="git-dir"><bdi>{f.path.slice(0, cut)}</bdi></span>}
                        </button>
                        <Tip label={staged ? "내리기" : "올리기"}>
                          <button className="git-stage" aria-label={`${f.path} ${staged ? "내리기" : "올리기"}`} onClick={() => stageFiles([f.path], !staged)}>
                            {staged ? <Minus className="size-3.5" /> : <Plus className="size-3.5" />}
                          </button>
                        </Tip>
                      </li>
                    );
                  })}
                </ul>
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
            {editPath && (
              <Button variant="ghost" size="icon-sm" tooltip="파일 열어 고치기" aria-label={`${editPath} 열기`} onClick={() => openFile(editPath)}>
                <FilePen className="size-3.5" />
              </Button>
            )}
          </div>
          {discard && "reason" in discard && <p className="git-empty">버릴 수 없음: {discard.reason}</p>}
          {open.image && (open.image.before || open.image.after) ? (
            <ImageCompare image={open.image} path={open.path} />
          ) : open.diff ? (
            <DiffView
              diff={open.diff}
              {...(discard && "rev" in discard && {
                discard: {
                  label: DISCARD_LABEL[discard.kind],
                  ...(discard.staged && { staged: discard.staged }),
                  // 창을 연 때의 값을 잡아 둔다. 그 뒤에 바뀌면 서버가 거부한다.
                  onPick: (hunk: number) => wsId && setAsking({ workspaceId: wsId, path: open.path, hunk, rev: discard.rev, kind: discard.kind }),
                },
              })}
              comments={comments.filter((c) => c.path === open.path)}
              onAdd={(spot) => addComment({ ...spot, path: open.path })}
              onRemove={removeComment}
              onQuote={(rows) => {
                const t = quoteDiff(open.path, rows);
                if (t) quoteToChat(t);
              }}
            />
          ) : <p className="git-empty">보여 줄 변경이 없습니다(바이너리이거나 내용이 같음).</p>}
        </section>
      )}
      {status && status.files.length > 0 && (
        <form
          className="git-commit"
          onSubmit={(e) => {
            e.preventDefault();
            commit();
          }}
        >
          <textarea
            value={box?.draft ?? ""}
            onChange={(e) => setCommitDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                commit();
              }
            }}
            placeholder="커밋 메시지 (⌘Enter)"
            aria-label="커밋 메시지"
            rows={2}
            disabled={!!box?.busy}
          />
          {box?.error && <p className="git-commit-error" role="alert">{box.error}</p>}
          <div className="git-commit-actions">
            <Button type="button" variant="ghost" size="sm" disabled={!!box?.busy || !status.files.some((f) => isStaged(f.xy))} onClick={suggestCommit} tooltip="올린 변경으로 메시지 쓰기">
              {box?.busy === "suggest" ? <LoaderCircle className="size-3.5 animate-spin" /> : <Sparkles className="size-3.5" />}
              AI로 쓰기
            </Button>
            <Button type="submit" size="sm" disabled={!!box?.busy || !box?.draft.trim() || !status.files.some((f) => isStaged(f.xy))}>
              {box?.busy === "commit" && <LoaderCircle className="size-3.5 animate-spin" />}
              커밋
            </Button>
          </div>
        </form>
      )}
      {comments.length > 0 && (
        <footer className="git-foot">
          <button onClick={commentsToChat}>
            <MessageSquarePlus className="size-3.5" aria-hidden />
            코멘트 {comments.length}개 채팅에 넣기
          </button>
        </footer>
      )}
      {asking && asking.workspaceId === wsId && (
        <DiscardConfirm
          ask={asking}
          onCancel={() => setAsking(null)}
          onConfirm={() => {
            discardHunk(asking.path, asking.hunk, asking.rev);
            setAsking(null);
          }}
        />
      )}
    </aside>
  );
}
