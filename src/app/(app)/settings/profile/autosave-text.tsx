"use client"
import { useEffect, useId, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { EP } from '@/components/emerald/styles'
import { send } from '@/lib/client/actions'
import { getAccount, updateAccount } from '@/api/sdk.gen'
import type { AccountChanges } from '@/api/types.gen'
import { classifyWrite } from '@/lib/client/autosave-failure'
import { PROFILE_FIELDS, type ProfileFieldKey } from '@/lib/profile-fields'
import { cn } from '@/lib/utils'
import { AutosaveStatus, useAutosave } from '../autosave'

export interface AutosaveTextProps {
  label: string
  initial: string
  logKey: string
  field: ProfileFieldKey
  type?: 'text' | 'email'
  multiline?: boolean
  prefix?: string
  autoComplete?: string
  hint?: string
  boundary: string | null
  live?: boolean
  max?: number
  savedWord?: string
}

export function AutosaveText({ label, initial, logKey, field: fieldKey, type = 'text', multiline = false, prefix, autoComplete, hint, boundary, live = false, max, savedWord = 'Updated' }: AutosaveTextProps) {
  const { normalize, validate, toInput, read } = PROFILE_FIELDS[fieldKey]
  const router = useRouter()
  const id = useId()
  const statusId = `${id}-status`
  const field = useAutosave<string>({
    initial,
    normalize,
    validate,
    restoreOnReject: true,
    classify: classifyWrite,
    persist: async (next) => {
      await send(updateAccount, { body: toInput(next) as AccountChanges, headers: { 'X-Page-Session': boundary } })
      router.refresh()
    },
    reconcile: async () => normalize(read({ ...(await send(getAccount, { headers: { 'X-Page-Session': boundary } })) })),
  })
  const pending = field.view.status === 'pending'
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])
  const typed = (value: string) => {
    field.edit(value)
    if (!live) return
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => { timer.current = null; void field.commit() }, 1000)
  }
  const leave = () => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null }
    void field.commit()
  }
  const lockWhileSaving = pending && !live
  if (!boundary) {
    return (
      <div className="py-1" data-log={logKey}>
        <span className={cn('block text-sm font-semibold', EP.text.title)}>{label}</span>
        <span className={cn('block min-h-11 truncate text-[15px] leading-[44px]', EP.text.secondary)}>{prefix}{initial}</span>
      </div>
    )
  }
  return (
    <div className="space-y-1.5 py-1">
      <label htmlFor={id} className={cn('block text-sm font-semibold', EP.text.title)}>{label}</label>
      <div className="flex items-center gap-1">
        {prefix && <span className={cn('text-[15px]', EP.text.secondary)} aria-hidden>{prefix}</span>}
        {multiline ? (
          <textarea id={id} value={field.view.value} readOnly={lockWhileSaving} aria-busy={pending || undefined} autoComplete={autoComplete} rows={4}
            maxLength={max} aria-invalid={field.view.status === 'error' || undefined} aria-describedby={statusId} data-log={logKey}
            onChange={(e) => typed(e.target.value)}
            onBlur={leave}
            className={cn(EP.inputSheet, 'text-[15px]', lockWhileSaving && 'opacity-60')} />
        ) : (
          <input id={id} type={type} value={field.view.value} readOnly={lockWhileSaving} aria-busy={pending || undefined} autoComplete={autoComplete}
            aria-invalid={field.view.status === 'error' || undefined} aria-describedby={statusId} data-log={logKey}
            autoCapitalize={type === 'email' || prefix ? 'none' : undefined} autoCorrect={type === 'email' || prefix ? 'off' : undefined} spellCheck={type === 'email' || prefix ? false : undefined}
            onChange={(e) => typed(e.target.value)}
            onBlur={leave}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); leave() } }}
            className={cn(EP.inputSheet, 'text-[15px]', lockWhileSaving && 'opacity-60')} />
        )}
      </div>
      {hint && field.view.status !== 'error' && <p className={cn('text-xs', EP.text.secondary)}>{hint}</p>}
      <div className="flex items-baseline justify-between gap-3">
        <div className="min-w-0 flex-1">
          <AutosaveStatus view={field.view} id={statusId} onCheck={() => void field.check()} savedText={savedWord} />
        </div>
        {max !== undefined && <span className={cn('shrink-0 text-xs', EP.text.secondary)}>{field.view.value.length} / {max}</span>}
      </div>
    </div>
  )
}
