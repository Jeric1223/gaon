import { useEffect, useState } from "react";
import { ChevronDown, ChevronRight, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useStore } from "../store";
import { DiffView } from "./DiffView";
import { quoteDiff } from "../quote";

const REFRESH_MS = 5000;

/** 바뀐 파일 전부의 diff를 한 화면에 이어 붙인 탭. 파일마다 접을 수 있고, 줄 코멘트는 Git 패널과 같은 목록에 쌓인다. */
export function AllDiffs({ workspaceId }: { workspaceId: string }) {
  const all = useStore((s) => s.allDiffs[workspaceId]);
  const loadAllDiffs = useStore((s) => s.loadAllDiffs);
  const comments = useStore((s) => s.diffComments[workspaceId]) ?? [];
  const addComment = useStore((s) => s.addComment);
  const removeComment = useStore((s) => s.removeComment);
  const quoteToChat = useStore((s) => s.quoteToChat);
  const [folded, setFolded] = useState<Set<string>>(new Set());

  // 에이전트가 고치는 중일 수 있어 화면에 보이는 동안 새로 받는다.
  useEffect(() => {
    loadAllDiffs();
    const t = setInterval(() => {
      if (!document.hidden) loadAllDiffs();
    }, REFRESH_MS);
    return () => clearInterval(t);
  }, [workspaceId, loadAllDiffs]);

  const toggle = (p: string) =>
    setFolded((s) => {
      const n = new Set(s);
      if (!n.delete(p)) n.add(p);
      return n;
    });
  const added = all?.diffs.reduce((n, d) => n + d.added, 0) ?? 0;
  const removed = all?.diffs.reduce((n, d) => n + d.removed, 0) ?? 0;

  return (
    <section className="all-diffs" aria-label="모든 변경">
      <header className="file-tab-head">
        <span className="file-tab-path">{all ? `바뀐 파일 ${all.diffs.length}개` : "불러오는 중…"}</span>
        {all && all.diffs.length > 0 && (
          <span className="all-diffs-sum">
            <span className="ok">+{added}</span> <span className="bad">−{removed}</span>
          </span>
        )}
        <Button variant="ghost" size="sm" disabled={!all || all.diffs.length === 0} onClick={() => setFolded(folded.size > 0 ? new Set() : new Set(all?.diffs.map((d) => d.path)))}>
          {folded.size > 0 ? "모두 펼치기" : "모두 접기"}
        </Button>
        <Button variant="ghost" size="icon-sm" tooltip="새로 고침" aria-label="새로 고침" onClick={loadAllDiffs}>
          <RefreshCw className="size-3.5" />
        </Button>
      </header>
      {all?.truncated && <p className="file-tab-note">바뀐 파일이 많아 앞부분만 보여 줍니다.</p>}
      <div className="all-diffs-body">
        {all && all.diffs.length === 0 && <p className="git-empty">바뀐 파일이 없습니다(바이너리 파일은 Git 패널에서 보세요).</p>}
        {all?.diffs.map((d) => {
          const open = !folded.has(d.path);
          return (
            <article key={d.path} className="all-diffs-file">
              <button data-slot="all-diffs-toggle" className="all-diffs-head" aria-expanded={open} onClick={() => toggle(d.path)}>
                {open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
                <span className="git-name"><bdi>{d.path}</bdi></span>
                {d.created && <span className="git-dir">새 파일</span>}
                <span className="ok">+{d.added}</span>
                <span className="bad">−{d.removed}</span>
              </button>
              {open && <DiffView diff={d} comments={comments.filter((c) => c.path === d.path)} onAdd={(spot) => addComment({ ...spot, path: d.path })} onRemove={removeComment} onQuote={(rows) => { const t = quoteDiff(d.path, rows); if (t) quoteToChat(t); }} />}
            </article>
          );
        })}
      </div>
    </section>
  );
}
