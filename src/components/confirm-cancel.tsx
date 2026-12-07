"use client"
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { EP, epButton } from '@/components/emerald/styles'
import { CANT_MAKE_IT_COPY } from '@/lib/format'
import { cn } from '@/lib/utils'

export function ConfirmCancel({ sentence, label = CANT_MAKE_IT_COPY.cancel, pending, onConfirm, variant = 'outline', onAsking, tone = 'default' }: {
  sentence: string | null; label?: string; pending: boolean; onConfirm: () => Promise<unknown>; variant?: 'outline' | 'ghost'; onAsking?: (asking: boolean) => void; tone?: 'default' | 'emerald'
}) {
  const [asking, setAskingState] = useState(false)
  const setAsking = (next: boolean) => { setAskingState(next); onAsking?.(next) }
  if (tone === 'emerald') {
    if (!asking) return <button type="button" className={cn(epButton({ surface: 'sheet', variant: 'destructive' }), 'w-full')} disabled={pending} onClick={() => setAsking(true)}>{label}</button>
    return (
      <div role="group" aria-label={label} className={cn(EP.confirm.surface, 'max-w-none')} onKeyDown={(e) => { if (e.key === 'Escape') setAsking(false) }}>
        {sentence && <p className={cn('text-sm', EP.text.title)}>{sentence}</p>}
        <div className={EP.confirm.actions}>
          <button type="button" autoFocus className={epButton({ surface: 'sheet', variant: 'cancel' })} disabled={pending} onClick={() => setAsking(false)}>{CANT_MAKE_IT_COPY.back}</button>
          <button type="button" className={epButton({ surface: 'sheet', variant: 'destructiveFilled' })} disabled={pending} onClick={async () => { await onConfirm(); setAsking(false) }}>{label}</button>
        </div>
      </div>
    )
  }
  if (!asking) return <Button variant={variant} className="w-full text-red-700" disabled={pending} onClick={() => setAsking(true)}>{label}</Button>
  return (
    <div className="space-y-3 rounded-xl bg-red-50 p-4">
      {sentence && <p className="text-sm text-red-900">{sentence}</p>}
      <div className="grid gap-2 sm:grid-cols-2">
        <Button variant="destructive" disabled={pending} onClick={async () => { await onConfirm(); setAsking(false) }}>{label}</Button>
        <Button variant="outline" disabled={pending} onClick={() => setAsking(false)}>{CANT_MAKE_IT_COPY.back}</Button>
      </div>
    </div>
  )
}
