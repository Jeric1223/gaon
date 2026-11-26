// Orca(stablyai/orca, MIT, Copyright (c) 2026 Lovecast Inc.)의 src/renderer/src/lib/wheel-scroll-delta.ts 를 그대로 복사했다. THIRD_PARTY_NOTICES.md 참조.
export function getWheelScrollDeltaY(
  event: Pick<WheelEvent, 'deltaMode' | 'deltaY'>,
  pageHeight: number
): number {
  if (event.deltaMode === WheelEvent.DOM_DELTA_LINE) {
    return event.deltaY * 16
  }
  if (event.deltaMode === WheelEvent.DOM_DELTA_PAGE) {
    return event.deltaY * pageHeight
  }
  return event.deltaY
}
