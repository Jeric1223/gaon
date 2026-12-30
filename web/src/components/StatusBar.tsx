import { useEffect } from "react";
import { Cpu, FileDiff, GitBranch, GitFork, Inbox, Radio } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { cn } from "@/lib/class-names";
import { useStore } from "../store";
import { useShellUi } from "../shellUi";
import { statusItems } from "../statusBar";
import { inboxItems } from "../inbox";

/** 앱 맨 아래 한 줄: 연결·가지·변경·포트, 오른쪽에 앱 CPU·메모리. */
export function StatusBar() {
  const it = useStore(useShallow(statusItems));
  const loadStats = useStore((s) => s.loadStats);
  const setPanel = useShellUi((s) => s.setPanel);
  const asking = useStore((s) => inboxItems(s).length);

  // 창이 보일 때만 5초마다 묻는다. ps 한 번이라 가볍다.
  useEffect(() => {
    if (!it.connected) return;
    const tick = () => !document.hidden && loadStats();
    tick();
    const t = setInterval(tick, 5000);
    return () => clearInterval(t);
  }, [it.connected, loadStats]);

  return (
    <footer className="status-bar" aria-label="상태 표시줄">
      <span className="status-item">
        <span className={cn("dot", it.connected && "on")} aria-hidden />
        {it.connected ? "연결됨" : "서버에 연결 중…"}
      </span>
      {asking > 0 && (
        <button data-slot="status-inbox" className="status-item" title="답할 것 모아 보기 (⇧⌘J)" onClick={() => setPanel("inbox")}>
          <Inbox aria-hidden />
          답할 것 {asking}
        </button>
      )}
      {it.branch && (
        <button data-slot="status-item" className="status-item" title="Git 변경 패널 열기" onClick={() => setPanel("git")}>
          <GitBranch aria-hidden />
          {it.branch}
          {it.sync && <span className="status-dim">{it.sync}</span>}
        </button>
      )}
      {it.changed > 0 && (
        <button data-slot="status-item" className="status-item" title="Git 변경 패널 열기" onClick={() => setPanel("git")}>
          <FileDiff aria-hidden />
          변경 {it.changed}
        </button>
      )}
      {it.worktree && (
        <span className="status-item" title="보고 있는 채팅은 이 worktree에서 돕니다">
          <GitFork aria-hidden />
          worktree {it.worktree}
        </span>
      )}
      {it.ports.length > 0 && (
        <button data-slot="status-port" className="status-item" onClick={() => useStore.getState().openWeb(String(it.ports[0]))} title={`열린 포트 ${it.ports.join(", ")} · 누르면 ${it.ports[0]}을 브라우저 칸으로 엽니다 (⌘K에서 다른 포트)`}>
          <Radio aria-hidden />
          포트 {it.ports.length === 1 ? it.ports[0] : `${it.ports.length}개`}
        </button>
      )}
      {it.stats && (
        <span className="status-item status-end" title="가온 전체(화면·터미널 포함)의 CPU와 메모리">
          <Cpu aria-hidden />
          {it.stats}
        </span>
      )}
    </footer>
  );
}
