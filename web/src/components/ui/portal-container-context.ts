// Orca(stablyai/orca, MIT, Copyright (c) 2026 Lovecast Inc.)의 src/renderer/src/components/ui/portal-container-context.ts 를 그대로 복사했다. THIRD_PARTY_NOTICES.md 참조.
import { createContext, useContext } from 'react'

export const PortalContainerContext = createContext<HTMLElement | null | undefined>(undefined)

export function usePortalContainer(portalContainer?: HTMLElement | null) {
  const inheritedContainer = useContext(PortalContainerContext)
  return portalContainer === undefined ? inheritedContainer : portalContainer
}
