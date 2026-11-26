/**
 * 터미널 칸 나누기 트리. Orca의 TerminalPaneLayoutNode와 같은 모양이다.
 * direction "vertical" = 좌우로 나눔(오른쪽에 새 칸), "horizontal" = 위아래로 나눔(아래에 새 칸).
 * 분할에도 id가 있는 것은 경계선을 끌어 비율을 바꿀 때 어느 분할인지 가리키기 위해서다.
 */
export type PaneNode =
  | { type: "leaf"; id: string }
  | { type: "split"; id: string; direction: "vertical" | "horizontal"; ratio: number; first: PaneNode; second: PaneNode };

export function leaves(node: PaneNode): string[] {
  return node.type === "leaf" ? [node.id] : [...leaves(node.first), ...leaves(node.second)];
}

export function split(node: PaneNode, leafId: string, direction: "vertical" | "horizontal", newId: string, splitId: string): PaneNode {
  if (node.type === "leaf") {
    return node.id === leafId ? { type: "split", id: splitId, direction, ratio: 0.5, first: node, second: { type: "leaf", id: newId } } : node;
  }
  return { ...node, first: split(node.first, leafId, direction, newId, splitId), second: split(node.second, leafId, direction, newId, splitId) };
}

/** 칸을 빼고 남은 트리. 부모 분할은 남은 형제로 대체된다. 마지막 칸이면 null. */
export function removeLeaf(node: PaneNode, leafId: string): PaneNode | null {
  if (node.type === "leaf") return node.id === leafId ? null : node;
  const first = removeLeaf(node.first, leafId);
  const second = removeLeaf(node.second, leafId);
  if (!first) return second;
  if (!second) return first;
  return first === node.first && second === node.second ? node : { ...node, first, second };
}

export function setRatio(node: PaneNode, splitId: string, ratio: number): PaneNode {
  if (node.type === "leaf") return node;
  if (node.id === splitId) return { ...node, ratio: Math.min(0.9, Math.max(0.1, ratio)) };
  return { ...node, first: setRatio(node.first, splitId, ratio), second: setRatio(node.second, splitId, ratio) };
}
