"use client"
import { useId } from 'react'
import { useRouter } from 'next/navigation'
import { call } from '@/lib/client/api'
import { classifyWrite } from '@/lib/client/autosave-failure'
import { cn } from '@/lib/utils'
import { AutosaveStatus, useAutosave } from '../autosave'

export interface AutosaveTextProps {
  label: string
  initial: string
  logKey: string
  normalize: (text: string) => string
  validate: (text: string) => string | null
  toInput: (text: string) => Record<string, unknown>
  type?: 'text' | 'email'
  prefix?: string
  autoComplete?: string
  hint?: string
}

export function AutosaveText({ label, initial, logKey, normalize, validate, toInput, type = 'text', prefix, autoComplete, hint }: AutosaveTextProps) {
  const router = useRouter()
  const id = useId()
  const statusId = `${id}-status`
  const field = useAutosave<string>({
    initial,
    normalize,
    validate,
    classify: classifyWrite,
    persist: async (next) => {
      await call('account.update', toInput(next) as never)
      router.refresh()
    },
  })
  const pending = field.view.status === 'pending'
  return (
    <div className="px-4 py-2.5">
      <label htmlFor={id} className="block text-[13px] text-[#66676c]">{label}</label>
      <div className="flex items-center gap-1">
        {prefix && <span className="text-[15px] text-[#66676c]" aria-hidden>{prefix}</span>}
        <input id={id} type={type} value={field.view.value} readOnly={pending} aria-busy={pending || undefined} autoComplete={autoComplete}
          aria-invalid={field.view.status === 'error' || undefined} aria-describedby={statusId} data-log={logKey}
          autoCapitalize={type === 'email' || prefix ? 'none' : undefined} autoCorrect={type === 'email' || prefix ? 'off' : undefined} spellCheck={type === 'email' || prefix ? false : undefined}
          onChange={(e) => field.edit(e.target.value)}
          onBlur={() => void field.commit()}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void field.commit() } }}
          className={cn('h-9 w-full min-w-0 bg-transparent text-[15px] font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-clay-500', pending && 'opacity-60')} />
      </div>
      {hint && field.view.status !== 'error' && <p className="text-xs text-muted-foreground">{hint}</p>}
      <AutosaveStatus view={field.view} id={statusId} />
    </div>
  )
}
