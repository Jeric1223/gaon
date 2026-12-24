import { Columns2, PanelBottomClose, Rows2, X } from "lucide-react";
import { useEffect, type KeyboardEvent, type PointerEvent } from "react";
import { Button } from "@/components/ui/button";
import { useStore } from "../../store";
import type { PaneNode } from "../../terminal/layout";
import { useTerminals } from "../../terminal/store";
import { TerminalView } from "./TerminalView";
import { QuickCommandsMenu } from "./QuickCommands";

/** 포인터를 끄는 동안 move 콜백을 부르고 놓으면 멈춘다. */
function drag(e: PointerEvent, move: (ev: globalThis.PointerEvent) => void) {
  e.preventDefault();
  const target = e.currentTarget as HTMLElement;
  target.setPointerCapture(e.pointerId);
  const up = () => {
    target.removeEventListener("pointermove", move);
    target.removeEventListener("pointerup", up);
  };
  target.addEventListener("pointermove", move);
  target.addEventListener("pointerup", up);
}

function Pane({ node, workspaceId, active }: { node: PaneNode; workspaceId: string; active: string }) {
  const { focusPane, resizeSplit } = useTerminals();
  if (node.type === "leaf") {
    return (
      <div className={node.id === active ? "term-pane on" : "term-pane"} onPointerDown={() => focusPane(workspaceId, node.id)}>
        <TerminalView workspaceId={workspaceId} termId={node.id} focused={node.id === active} onClose={() => useTerminals.getState().closePane(workspaceId, node.id)} />
      </div>
    );
  }
  const row = node.direction === "vertical";
  const onDivider = (e: PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.parentElement!.getBoundingClientRect();
    drag(e, (ev) => resizeSplit(workspaceId, node.id, row ? (ev.clientX - box.left) / box.width : (ev.clientY - box.top) / box.height));
  };
  return (
    <div className={row ? "term-split term-split-row" : "term-split term-split-col"}>
      <div className="term-split-part" style={{ flexBasis: `${node.ratio * 100}%` }}>
        <Pane node={node.first} workspaceId={workspaceId} active={active} />
      </div>
      <div className="term-divider" role="separator" aria-orientation={row ? "vertical" : "horizontal"} onPointerDown={onDivider} />
      <div className="term-split-part" style={{ flexBasis: `${(1 - node.ratio) * 100}%` }}>
        <Pane node={node.second} workspaceId={workspaceId} active={active} />
      </div>
    </div>
  );
}

/**
 * 하단 터미널 패널. Orca처럼 활성 칸을 ⌘D(오른쪽) / ⌘⇧D(아래)로 나누고 ⌘W로 닫는다.
 * 이 단축키는 포커스가 패널 안에 있을 때만 동작한다. ⌃`는 어디서든 패널을 열고 닫는다.
 */
export function TerminalPanel() {
  const workspaceId = useStore((s) => s.activeWorkspace);
  const { open, height, layouts, toggle, splitPane, closePane, setHeight } = useTerminals();
  const layout = workspaceId ? layouts[workspaceId] : undefined;

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (!(e.ctrlKey && !e.metaKey && e.code === "Backquote") || !workspaceId) return;
      e.preventDefault();
      e.stopPropagation();
      toggle(workspaceId);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [workspaceId, toggle]);

  if (!open || !workspaceId || !layout) return null;

  // xterm이 키를 먹기 전에 캡처 단계에서 가로챈다.
  const onKeyDownCapture = (e: KeyboardEvent) => {
    if (!e.metaKey || e.ctrlKey || e.altKey) return;
    const key = e.key.toLowerCase();
    if (key === "d") splitPane(workspaceId, e.shiftKey ? "horizontal" : "vertical");
    else if (key === "w" && !e.shiftKey) closePane(workspaceId, layout.active);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  const onEdge = (e: PointerEvent<HTMLDivElement>) => {
    const bottom = e.currentTarget.parentElement!.getBoundingClientRect().bottom;
    drag(e, (ev) => setHeight(bottom - ev.clientY));
  };

  return (
    <section className="term-panel" style={{ height }} aria-label="터미널" onKeyDownCapture={onKeyDownCapture}>
      <div className="term-edge" role="separator" aria-orientation="horizontal" onPointerDown={onEdge} />
      <header className="term-head">
        <span>터미널</span>
        <div className="term-actions">
          <QuickCommandsMenu workspaceId={workspaceId} />
          <Button variant="ghost" size="icon-xs" tooltip="오른쪽으로 나누기 (⌘D)" aria-label="오른쪽으로 나누기" onClick={() => splitPane(workspaceId, "vertical")}>
            <Columns2 />
          </Button>
          <Button variant="ghost" size="icon-xs" tooltip="아래로 나누기 (⌘⇧D)" aria-label="아래로 나누기" onClick={() => splitPane(workspaceId, "horizontal")}>
            <Rows2 />
          </Button>
          <Button variant="ghost" size="icon-xs" tooltip="이 칸 닫기 (⌘W)" aria-label="이 칸 닫기" onClick={() => closePane(workspaceId, layout.active)}>
            <X />
          </Button>
          <Button variant="ghost" size="icon-xs" tooltip="패널 숨기기 (⌃`)" aria-label="패널 숨기기" onClick={() => toggle(workspaceId)}>
            <PanelBottomClose />
          </Button>
        </div>
      </header>
      <div className="term-body">
        <Pane node={layout.root} workspaceId={workspaceId} active={layout.active} />
      </div>
    </section>
  );
}
