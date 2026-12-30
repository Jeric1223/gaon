import type { DbCell } from "../../../shared/protocol";

export const ROW_HEIGHT = 24;
/** 브라우저가 그릴 수 있는 높이에 끝이 있다. 넘으면 스크롤 자리를 비율로 바꾼다. */
const MAX_HEIGHT = 15_000_000;
const OVERSCAN = 8;

export interface RowWindow {
  /** 스크롤 영역의 전체 높이. */
  height: number;
  from: number;
  to: number;
  /** from번째 행을 놓을 자리. */
  top: number;
}

/** 스크롤 자리에서 그릴 행의 범위. */
export function rowWindow(scrollTop: number, viewport: number, rows: number): RowWindow {
  const full = rows * ROW_HEIGHT;
  const height = Math.min(full, MAX_HEIGHT);
  const max = Math.max(0, height - viewport);
  const at = Math.min(Math.max(0, scrollTop), max);
  // 다 들어가면 그대로, 넘으면 끝까지 내렸을 때 마지막 행이 오게 늘려 잡는다.
  const real = height === full || max === 0 ? at : (at / max) * (full - viewport);
  const from = Math.max(0, Math.floor(real / ROW_HEIGHT) - OVERSCAN);
  const to = Math.min(rows, Math.ceil((real + viewport) / ROW_HEIGHT) + OVERSCAN);
  return { height, from, to, top: at - (real - from * ROW_HEIGHT) };
}

const MIN_WIDTH = 64;
const MAX_WIDTH = 360;
/** 한글·한자는 글자 폭이 두 배쯤이다. */
const textWidth = (s: string) => {
  let n = 0;
  for (const c of s.slice(0, 60)) n += c > "\u1100" ? 12 : 7.3;
  return n;
};

/** 이름과 앞의 행들로 정한 칸 너비. */
export function columnWidths(columns: string[], rows: DbCell[][]): number[] {
  return columns.map((name, i) => {
    let w = textWidth(name);
    for (let r = 0; r < Math.min(rows.length, 100); r++) w = Math.max(w, textWidth(rows[r]![i] ?? "NULL"));
    return Math.round(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, w + 20)));
  });
}

/** 가로로 보이는 칸의 범위. lefts는 칸마다의 왼쪽 자리(끝에 전체 너비 하나 더). */
export function columnWindow(lefts: number[], scrollLeft: number, viewport: number): { from: number; to: number } {
  const n = lefts.length - 1;
  let from = 0;
  while (from < n - 1 && lefts[from + 1]! <= scrollLeft) from++;
  let to = from;
  while (to < n && lefts[to]! < scrollLeft + viewport) to++;
  return { from: Math.max(0, from - 1), to: Math.min(n, to + 1) };
}
