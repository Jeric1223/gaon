// Orca(stablyai/orca, MIT, Copyright (c) 2026 Lovecast Inc.)의 src/renderer/src/components/ui/menu-surface.ts 를 복사했다. 테두리·그림자 직접값은 가온 토큰(--edge-floating·--shadow-menu)으로 바꿨다. THIRD_PARTY_NOTICES.md 참조.
/** Solid --popover so plugin themes tint every menu; blur let busy content muddy the rows. */
export const MENU_SURFACE_CLASS =
  'rounded-xl border border-(--edge-floating) bg-popover p-[6px] text-popover-foreground shadow-(--shadow-menu)'
