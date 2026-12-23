"use client"
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { TextField } from '@/components/ui/field'
import { useAction } from '@/lib/client/actions'
import { useKeepInView } from '@/lib/client/keep-in-view'
import { calendarHref } from '@/lib/calendar-view'
import { COACH_LESSON_COPY, PAY_METHOD_LABELS } from '@/lib/format'
import type { DayCancelPreview } from '@/api/types.gen'
import { cancelDay, previewCancelDay } from '@/api/sdk.gen'

export function CancelDay({ date, size = 'default', reason: sharedReason }: { date: string; size?: 'default' | 'sm'; reason?: string }) {
  const router = useRouter()
  const preview = useAction(previewCancelDay)
  const cancel = useAction(cancelDay)
  const [shown, setShown] = useState<DayCancelPreview | null>(null)
  const [reason, setReason] = useState('')
  const panel = useKeepInView<HTMLDivElement>(Boolean(shown), 'end')
  if (!shown) {
    return <Button variant="outline" size={size} disabled={preview.pending} onClick={async () => { const p = await preview.run({ path: { date } }); if (p) setShown(p) }}>{COACH_LESSON_COPY.cancelDay}</Button>
  }
  return (
    <div ref={panel} className="w-full space-y-3 rounded-xl border bg-white p-4">
      <p className="font-semibold">{shown.dayText}</p>
      {shown.items.length > 0 && (
        <ul className="space-y-1 text-sm">{shown.items.map((item, i) => <li key={`${item.kind}-${i}`}><span className="font-medium">{item.title} {item.timeText}</span> · {item.namesText}</li>)}</ul>
      )}
      <p className="text-sm">{shown.text}</p>
      {shown.directRefunds.length > 0 && (
        <ul className="text-sm text-muted-foreground">{shown.directRefunds.map((r) => <li key={`${r.name}-${r.method}`}>{r.name} · {r.amountText} · {PAY_METHOD_LABELS[r.method as keyof typeof PAY_METHOD_LABELS] ?? r.method}</li>)}</ul>
      )}
      {sharedReason === undefined && <TextField label={COACH_LESSON_COPY.reason} placeholder={COACH_LESSON_COPY.reasonPlaceholder} value={reason} onChange={(e) => setReason(e.target.value)} />}
      <div className="grid gap-2 sm:grid-cols-2">
        <Button variant="destructive" disabled={cancel.pending || shown.lessons + shown.campDays === 0} onClick={async () => {
          const result = await cancel.run({ path: { date }, body: { reason: (sharedReason ?? reason) || null } })
          if (!result) return
          toast.success(result.message)
          setShown(null)
          router.push(calendarHref({ view: 'day', date }))
          router.refresh()
        }}>{COACH_LESSON_COPY.cancelDay}</Button>
        <Button variant="outline" onClick={() => setShown(null)}>{COACH_LESSON_COPY.back}</Button>
      </div>
    </div>
  )
}
