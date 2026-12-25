// Orca(stablyai/orca, MIT, Copyright (c) 2026 Lovecast Inc.)의 src/renderer/src/components/ui/label.tsx 를 복사했다. 글자 크기·둥글기·그림자 직접값은 가온 토큰으로 바꿨다. THIRD_PARTY_NOTICES.md 참조.
'use client'

import * as React from 'react'
import * as LabelPrimitive from 'radix-ui/label'
import { cva, type VariantProps } from 'class-variance-authority'

import { cn } from '@/lib/class-names'

const labelVariants = cva('', {
  variants: {
    variant: {
      default: '',
      settings: 'text-xs text-muted-foreground',
      // Unified dialogs: a field label, a checkbox choice, and a quiet opt-out like "Don’t ask again".
      'dialog-field': 'text-sm',
      dialog: 'text-sm leading-snug font-normal',
      'dialog-muted': 'text-sm leading-snug font-normal text-muted-foreground',
      // Beside a size-4 Checkbox or RadioGroupItem with mt-0.5: a 20px line centres the text on the control.
      control: 'leading-5'
    }
  },
  defaultVariants: { variant: 'default' }
})

function Label({
  className,
  variant,
  ...props
}: React.ComponentProps<typeof LabelPrimitive.Root> & VariantProps<typeof labelVariants>) {
  return (
    <LabelPrimitive.Root
      data-slot="label"
      className={cn(
        'flex items-center gap-2 text-sm leading-none font-medium select-none group-data-[disabled=true]:pointer-events-none group-data-[disabled=true]:opacity-50 peer-disabled:cursor-not-allowed peer-disabled:opacity-50',
        labelVariants({ variant }),
        className
      )}
      {...props}
    />
  )
}

export { Label }
