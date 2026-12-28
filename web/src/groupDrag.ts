/** 사이드바에서 워크스페이스를 끌어 그룹에 넣고 뺄 때, 어디에 놓으면 무엇이 바뀌는지. */
export const WS_DRAG_TYPE = "application/x-gaon-workspace";

export type DropTarget =
  | { kind: "group"; name: string }
  /** 그룹에 없는 워크스페이스 위. */
  | { kind: "folder"; dir: string }
  /** 그룹 밖 영역. */
  | { kind: "out" };

export type DropAction = { type: "assign"; name: string | null } | { type: "new-group"; with: string };

/** 끄는 폴더 dir을 target에 놓을 때 할 일. 아무것도 바뀌지 않으면 null. */
export function dropAction(groupOf: Record<string, string>, dir: string, target: DropTarget): DropAction | null {
  const current = groupOf[dir];
  if (target.kind === "out") return current ? { type: "assign", name: null } : null;
  if (target.kind === "group") return current === target.name ? null : { type: "assign", name: target.name };
  if (target.dir === dir) return null;
  const theirs = groupOf[target.dir];
  if (!theirs) return { type: "new-group", with: target.dir };
  return current === theirs ? null : { type: "assign", name: theirs };
}
