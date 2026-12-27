"use client"
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { send } from '@/lib/client/actions'
import { updatePayMethods } from '@/api/sdk.gen'
import { MONEY_PAGE_COPY } from '@/lib/format'
import { cn } from '@/lib/utils'

export function CashRowSwitch({ on }: { on: boolean }) {
  const router = useRouter()
  const [checked, setChecked] = useState(on)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  return (
    <span className="flex shrink-0 flex-col items-end gap-1">
      <button
        type="button" role="switch" aria-checked={checked} aria-label={MONEY_PAGE_COPY.cashTitle} disabled={pending}
        onClick={async () => {
          const next = !checked
          setPending(true)
          setError(null)
          try {
            await send(updatePayMethods, { body: { takesCash: next } })
            setChecked(next)
            router.refresh()
          } catch (failure) {
            setError(failure instanceof Error ? failure.message : 'Something went wrong.')
          } finally {
            setPending(false)
          }
        }}
        className="flex min-h-11 min-w-[44px] items-center justify-center disabled:opacity-50"
      >
        <span className={cn('relative h-7 w-12 shrink-0 rounded-full transition-colors', checked ? 'bg-clay-500' : 'bg-gray-300')} aria-hidden>
          <span className={cn('absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-all', checked ? 'left-[22px]' : 'left-0.5')} />
        </span>
      </button>
      {error && <span className="text-xs text-red-700" role="alert">{error}</span>}
    </span>
  )
}
