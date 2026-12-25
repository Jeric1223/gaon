/** 숨기거나 최소화한 창을 다시 띄우고 앞으로 가져온다. */
export function showWindow(win: { isDestroyed(): boolean; isMinimized(): boolean; restore(): void; show(): void; focus(): void }): void {
  if (win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}
