"use client"
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { CANT_MAKE_IT_COPY } from '@/lib/format'

export function ConfirmCancel({ sentence, label = CANT_MAKE_IT_COPY.cancel, pending, onConfirm, variant = 'outline', onAsking }: {
  sentence: string | null; label?: string; pending: boolean; onConfirm: () => Promise<unknown>; variant?: 'outline' | 'ghost'; onAsking?: (asking: boolean) => void
}) {
  const [asking, setAskingState] = useState(false)
  const setAsking = (next: boolean) => { setAskingState(next); onAsking?.(next) }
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
