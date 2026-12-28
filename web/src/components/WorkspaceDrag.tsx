// 워크스페이스 줄을 끌어 그룹에 넣고 빼거나, 같은 묶음 안의 순서를 바꾼다. 탭 끌기(PaneArea)처럼 HTML 드래그를 쓴다.
// 전용 형식만 쓰므로 파인더의 파일과 탭 줄의 탭은 받지 않고, 워크스페이스를 입력창 같은 곳에 놓아도 글이 들어가지 않는다.
import type { DragEvent, ReactNode } from "react";
import { create } from "zustand";
import { cn } from "@/lib/class-names";
import { dropAction, WS_DRAG_TYPE, type DropTarget } from "../groupDrag";
import { useGroups } from "../groups";
import { useStore } from "../store";

export const useWsDrag = create<{
  /** 끄는 폴더. */
  dir: string | null;
  /** 지금 놓일 곳. */
  over: string | null;
  /** 새 그룹 이름을 물을 두 폴더. */
  naming: [string, string] | null;
}>()(() => ({ dir: null, over: null, naming: null }));

let dragged: string | null = null;
const end = () => {
  dragged = null;
  useWsDrag.setState({ dir: null, over: null });
};

export const dragSource = (dir: string) => ({
  draggable: true,
  onDragStart(e: DragEvent) {
    e.dataTransfer.setData(WS_DRAG_TYPE, dir);
    e.dataTransfer.effectAllowed = "move";
    dragged = dir;
    // 끌기를 시작하는 중에 화면이 바뀌면 Chrome이 끌기를 그만둘 수 있어 한 박자 늦춘다.
    setTimeout(() => dragged === dir && useWsDrag.setState({ dir }));
  },
  onDragEnd: end,
});

const idOf = (t: DropTarget) => (t.kind === "group" ? `group:${t.name}` : t.kind === "folder" ? `folder:${t.dir}` : "out");

/** 순서를 바꿀 가장자리인지. 그룹 안에서는 위·아래 절반, 그룹 밖에서는 가운데가 "새 그룹"이라 가장자리만 쓴다. */
function placeAt(e: DragEvent, target: DropTarget): DropTarget {
  if (target.kind !== "folder" || !dragged) return target;
  const { groupOf } = useGroups.getState();
  if (groupOf[dragged] !== groupOf[target.dir]) return target;
  const box = e.currentTarget.getBoundingClientRect();
  const edge = groupOf[target.dir] ? box.height / 2 : Math.min(box.height * 0.3, 10);
  const y = e.clientY - box.top;
  return y < edge ? { ...target, place: "before" } : y > box.height - edge ? { ...target, place: "after" } : target;
}

/** 놓을 수 있는 곳. 놓아도 바뀌는 것이 없으면 받지 않는다(바깥 영역이 대신 받는다). */
export function DropArea({ target, className, slot, children }: { target: DropTarget; className?: string; slot?: string; children: ReactNode }) {
  const id = idOf(target);
  // 놓일 곳이 여기면 "over", 순서를 바꾸는 자리면 "before"·"after".
  const over = useWsDrag((s) => (s.over === id ? "over" : s.over === `${id}|before` ? "before" : s.over === `${id}|after` ? "after" : null));
  const mine = (v: string | null) => v === id || v === `${id}|before` || v === `${id}|after`;
  const action = (e: DragEvent, at: DropTarget) => (dragged && e.dataTransfer.types.includes(WS_DRAG_TYPE) ? dropAction(useGroups.getState().groupOf, dragged, at) : null);
  return (
    <div
      data-slot={slot}
      data-drop-over={over || undefined}
      data-drop-place={over === "before" || over === "after" ? over : undefined}
      // 펼쳐진 카드는 자기 배경이 있어, 강조는 자식 위에 덮어 그린다.
      className={cn(
        "relative rounded-lg",
        over === "over" && "after:pointer-events-none after:absolute after:inset-0 after:z-10 after:rounded-lg after:border-2 after:border-ring after:bg-foreground/6 after:content-['']",
        (over === "before" || over === "after") && "after:pointer-events-none after:absolute after:inset-x-1 after:z-10 after:h-0.5 after:rounded-full after:bg-gaon after:content-['']",
        over === "before" && "after:-top-px",
        over === "after" && "after:-bottom-px",
        className,
      )}
      onDragOver={(e) => {
        const at = placeAt(e, target);
        const act = action(e, at);
        if (!act) return;
        e.preventDefault();
        e.stopPropagation();
        const next = act.type === "reorder" ? `${id}|${act.after ? "after" : "before"}` : id;
        if (useWsDrag.getState().over !== next) useWsDrag.setState({ over: next });
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null) && mine(useWsDrag.getState().over)) useWsDrag.setState({ over: null });
      }}
      onDrop={(e) => {
        const act = action(e, placeAt(e, target));
        if (!act) return;
        e.preventDefault();
        e.stopPropagation();
        const dir = dragged!;
        // 옮긴 줄은 다시 그려져 dragend가 오지 않을 수 있다.
        end();
        if (act.type === "reorder") useGroups.getState().reorder(dir, act.target, act.after, useStore.getState().workspaces.filter((w) => !w.chat).map((w) => w.dir));
        else if (act.type === "assign") useGroups.getState().assign(dir, act.name);
        else useWsDrag.setState({ naming: [dir, act.with] });
      }}
    >
      {children}
    </div>
  );
}
