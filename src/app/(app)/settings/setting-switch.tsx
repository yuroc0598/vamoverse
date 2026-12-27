"use client"
import { useRouter } from 'next/navigation'
import { EP } from '@/components/emerald/styles'
import { classifyWrite } from '@/lib/client/autosave-failure'
import { PROFILE_FIELD_COPY } from '@/lib/profile-fields'
import { cn } from '@/lib/utils'
import { useAutosave } from './autosave'

export function SettingSwitch({ label, value, hint, initial, logKey, boundary, disabled, pendingText, savedText, persist, reconcile }: {
  label: string
  value?: string | null
  hint?: string | null
  initial: boolean
  logKey: string
  boundary: string | null
  disabled?: boolean
  pendingText?: string
  savedText?: string
  persist: (next: boolean) => Promise<void>
  reconcile: () => Promise<boolean>
}) {
  const router = useRouter()
  const field = useAutosave<boolean>({
    initial,
    restoreOnReject: true,
    classify: classifyWrite,
    persist: async (next) => { await persist(next); router.refresh() },
    reconcile,
  })
  const on = field.view.value
  const status = field.view.status
  return (
    <div data-log={logKey} className="relative">
      <button type="button" role="switch" aria-checked={on} aria-busy={status === 'pending' || undefined} disabled={!boundary || disabled}
        onClick={() => { field.edit(!on); void field.commit() }}
        className={cn('relative flex min-h-[56px] w-full items-center gap-3 py-2 text-left text-[17px] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-emerald-pearl-emerald-green', EP.text.title)}>
        <span className="min-w-0 flex-1">
          <span className="block">{label}</span>
          {value ? <span className={cn('block text-[15px] font-normal', EP.text.secondary)}>{value}</span> : null}
          {hint ? <span className={cn('block text-[15px] font-normal', EP.text.secondary)}>{hint}</span> : null}
        </span>
        <span className={cn('flex h-[30px] w-[50px] shrink-0 items-center rounded-full p-[3px] transition-colors', on ? 'justify-end bg-[#4F7463]' : 'justify-start bg-[#DFE3E2]')} aria-hidden>
          <span className="h-[24px] w-[24px] rounded-full bg-white shadow" />
        </span>
      </button>
      {status !== 'idle' && (
        <p role={status === 'pending' || status === 'saved' ? 'status' : 'alert'}
          className={cn('pointer-events-none absolute inset-x-0 bottom-0.5 truncate text-[11px] leading-tight',
            status === 'pending' || status === 'saved' ? EP.text.secondary : EP.text.danger)}>
          {status === 'pending' ? (pendingText ?? 'Saving…') : status === 'saved' ? (savedText ?? 'Saved') : field.view.message}
          {(status === 'error' || status === 'unconfirmed') && (
            <button type="button" data-log="autosave.check" onClick={() => void field.check()} className="pointer-events-auto pl-1 underline">{PROFILE_FIELD_COPY.checkAgain}</button>
          )}
        </p>
      )}
    </div>
  )
}
