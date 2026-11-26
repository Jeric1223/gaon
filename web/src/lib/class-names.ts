// Orca(stablyai/orca, MIT, Copyright (c) 2026 Lovecast Inc.)의 src/renderer/src/lib/class-names.ts 를 그대로 복사했다. THIRD_PARTY_NOTICES.md 참조.
import { clsx, type ClassValue } from 'clsx'
import { extendTailwindMerge } from 'tailwind-merge'

// Unregistered, tailwind-merge reads the theme's extra text steps as colors and drops them.
const twMerge = extendTailwindMerge({
  extend: { theme: { text: ['2xs', '3xs', 'chat-code'] } }
})

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}
