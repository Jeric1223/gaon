import type { Widget } from "../../../shared/pack";
import { TerminalView } from "../components/terminal/TerminalView";
import { useStore } from "../store";

/** 팩 탭 안의 터미널 격자. 셸 id가 워크스페이스·팩·순번으로 고정이라 탭을 닫았다 열어도 같은 셸에 다시 붙는다. */
export function Terminals({ widget, packId }: { widget: Extract<Widget, { type: "terminal" }>; packId: string }) {
  const workspaceId = useStore((s) => s.activeWorkspace);
  const count = widget.count ?? 1;
  if (!workspaceId) return null;
  const cols = Math.ceil(Math.sqrt(count));
  return (
    <div className="w-terminals" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gridAutoRows: "minmax(0, 1fr)" }}>
      {Array.from({ length: count }, (_, i) => (
        <TerminalView key={i} workspaceId={workspaceId} termId={`pack:${workspaceId}:${packId}:${i}`} focused={false} />
      ))}
    </div>
  );
}
