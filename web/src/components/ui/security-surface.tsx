// Orca(stablyai/orca, MIT, Copyright (c) 2026 Lovecast Inc.)의 src/renderer/src/components/ui/security-surface.tsx 를 그대로 복사했다. THIRD_PARTY_NOTICES.md 참조.
import type React from 'react'
import * as Slot from 'radix-ui/slot'

/** Host-owned tokens a plugin theme cannot restyle; see `.plugin-security-chrome` in main.css. */
export const SECURITY_SURFACE_CLASS = 'plugin-security-chrome'

/** Apply host-owned tokens to non-dialog trust decisions; dialogs use surface="security". */
export function SecuritySurface({ children }: { children: React.ReactElement }): React.JSX.Element {
  return (
    <Slot.Root data-slot="security-surface" className={SECURITY_SURFACE_CLASS}>
      {children}
    </Slot.Root>
  )
}
