// Orca(stablyai/orca, MIT, Copyright (c) 2026 Lovecast Inc.)의 src/renderer/src/components/ui/menu-item-closing-focus.ts 를 그대로 복사했다. THIRD_PARTY_NOTICES.md 참조.
import type * as React from 'react'

/** Items remain mounted during dismissal animation; cancel Radix focus handling so they cannot steal focus from the opened surface. */
export function keepFocusWhileMenuCloses(
  handler: React.PointerEventHandler<HTMLDivElement> | undefined
): React.PointerEventHandler<HTMLDivElement> {
  return (event) => {
    handler?.(event)
    if (event.currentTarget.closest('[role="menu"]')?.getAttribute('data-state') === 'closed') {
      event.preventDefault()
    }
  }
}
