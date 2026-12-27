"use client"
import { cn } from '@/lib/utils'

export function ProfileSwitch({ checked, onChange, disabled = false, label }: { checked: boolean; onChange: (next: boolean) => void; disabled?: boolean; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled}
      onClick={() => onChange(!checked)}
      className="flex min-h-11 min-w-11 items-center justify-center">
      <span className={cn('flex h-[30px] w-[50px] shrink-0 items-center rounded-full p-[3px] transition-colors', checked ? 'justify-end bg-[#4F7463]' : 'justify-start bg-[#DFE3E2]', disabled && 'opacity-60')}>
        <span className="h-[24px] w-[24px] rounded-full bg-white shadow" />
      </span>
    </button>
  )
}
