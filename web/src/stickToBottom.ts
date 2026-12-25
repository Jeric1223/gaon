/** 스크롤 상자의 지금 위치. */
export interface ScrollPos {
  top: number;
  height: number;
  client: number;
}

/** 이 안쪽까지 내려오면 다시 따라간다. 메시지 목록의 아래 여백(24px)보다 넉넉하게 둔다. */
const NEAR = 40;

/**
 * 새 글을 따라 내려갈지 정한다(스크롤이 움직일 때마다). 위로 올리면 끄고, 맨 아래 근처로 내려오면 켠다.
 * 위치만 보지 않고 방향을 보는 이유: 글이 막 늘어난 순간의 스크롤 이벤트는 맨 아래에서 멀어 보여도 사용자가 올린 것이 아니다.
 */
export function nextPinned(prev: boolean, lastTop: number, p: ScrollPos): boolean {
  const below = p.height - p.top - p.client;
  // 조금만 올려도 끈다. 2px는 배율 때문에 생기는 소수점 차이.
  if (p.top < lastTop && below > 2) return false;
  if (below <= NEAR) return true;
  return prev;
}
