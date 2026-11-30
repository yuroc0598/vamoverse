"use client"
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useCommand } from '@/lib/client/api'
import type { CommandOutput } from '@/server/commands/registry'
import { CANT_MAKE_IT_COPY } from '@/lib/format'
import type { CancelAll } from '@/server/modules/bookings/invite-texts'

type Targets = CommandOutput<'bookings.moveTargets'>
type Time = Targets['times'][number]

export interface CancelProps { cancelSummary: string | null; cancelLabel: string | null; cancelConfirm: string | null; cancelAll: CancelAll | null }

export function CantMakeIt({ bookingId, token, cancel: terms }: { bookingId: string; token: string | null; cancel: CancelProps }) {
  const router = useRouter()
  const load = useCommand('bookings.moveTargets')
  const move = useCommand('bookings.move')
  const start = useCommand('messages.start')
  const cancel = useCommand('bookings.cancel', { success: 'Cancelled' })
  const [targets, setTargets] = useState<Targets | null>(null)
  const [step, setStep] = useState<'menu' | 'pick' | Time | null>(null)

  async function open() {
    const result = await load.run({ bookingId, token })
    if (!result) return
    setTargets(result)
    setStep('menu')
  }

  async function askCoach(t: Targets) {
    const thread = await start.run(t.askCoach.target)
    if (thread) router.push(`/messages/${thread.threadId}?draft=${encodeURIComponent(t.askCoach.draft)}`)
  }

  if (!step || !targets) {
    return <Button variant="outline" className="w-full" disabled={load.pending} onClick={open}>{CANT_MAKE_IT_COPY.open}</Button>
  }

  const ask = <Button variant="outline" className="w-full" disabled={start.pending} onClick={() => askCoach(targets)}>{targets.askCoach.label}</Button>

  if (step === 'pick') {
    return (
      <div className="space-y-3 rounded-xl border bg-white p-4">
        <div>
          <p className="font-semibold">{CANT_MAKE_IT_COPY.pickTime}</p>
          {targets.deadlineText && <p className="text-sm text-muted-foreground">{targets.deadlineText}</p>}
        </div>
        {targets.times.length ? (
          <ul className="space-y-2">
            {targets.times.map((t) => (
              <li key={t.sessionId}>
                <button type="button" onClick={() => setStep(t)} className="w-full rounded-xl border p-3 text-left text-sm hover:border-clay-500">
                  <span className="block font-medium">{t.dayText} · {t.timeText}</span>
                  <span className="block text-muted-foreground">{[t.place, t.priceText, t.spotsText].filter(Boolean).join(' · ')}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : <><p className="text-sm text-muted-foreground">{CANT_MAKE_IT_COPY.noTimes}</p>{ask}</>}
        <Button variant="ghost" className="w-full" onClick={() => setStep('menu')}>{CANT_MAKE_IT_COPY.back}</Button>
      </div>
    )
  }

  if (typeof step === 'object') {
    return (
      <div className="space-y-3 rounded-xl border bg-white p-4">
        <p className="font-semibold">{CANT_MAKE_IT_COPY.moveTo.replace('{when}', `${step.dayText} · ${step.timeText}`)}</p>
        {step.place && <p className="text-sm text-muted-foreground">{step.place}</p>}
        <div className="grid gap-2 sm:grid-cols-2">
          <Button disabled={move.pending} onClick={async () => {
            const result = await move.run({ bookingId, sessionId: step.sessionId, token })
            if (!result) return
            toast.success(result.message)
            setStep(null)
            router.refresh()
          }}>{CANT_MAKE_IT_COPY.save}</Button>
          <Button variant="outline" onClick={() => setStep('pick')}>{CANT_MAKE_IT_COPY.back}</Button>
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-3 rounded-xl border bg-white p-4">
      {targets.allowed ? <Button className="w-full" onClick={() => setStep('pick')}>{CANT_MAKE_IT_COPY.reschedule}</Button> : targets.reason && <p className="text-sm">{targets.reason}</p>}
      {ask}
      <div className="space-y-2 border-t pt-3">
        {terms.cancelSummary && <p className="text-sm text-muted-foreground">{terms.cancelSummary}</p>}
        <Button variant="outline" className="w-full text-red-700" disabled={cancel.pending} onClick={async () => {
          if (terms.cancelConfirm && !window.confirm(terms.cancelConfirm)) return
          if (await cancel.run({ bookingId, token })) router.refresh()
        }}>{terms.cancelLabel ?? CANT_MAKE_IT_COPY.cancel}</Button>
        {terms.cancelAll && (
          <Button variant="ghost" className="w-full text-red-700" disabled={cancel.pending} onClick={async () => {
            if (!window.confirm(terms.cancelAll!.confirm)) return
            if (await cancel.run({ bookingId, token, allInSeries: true })) router.refresh()
          }}>{terms.cancelAll.label}</Button>
        )}
      </div>
      <Button variant="ghost" className="w-full" onClick={() => setStep(null)}>{CANT_MAKE_IT_COPY.back}</Button>
    </div>
  )
}

export function MoveAskCard({ bookingId, token, ask, cancelConfirm }: { bookingId: string; token: string | null; ask: { text: string; okLabel: string; cantLabel: string }; cancelConfirm: string | null }) {
  const router = useRouter()
  const answer = useCommand('bookings.moveAnswer')
  const cancel = useCommand('bookings.cancel', { success: 'Cancelled' })
  return (
    <section className="space-y-3 rounded-2xl bg-blue-50 p-5 text-blue-900">
      <p className="text-sm font-medium">{ask.text}</p>
      <div className="grid gap-2 sm:grid-cols-2">
        <Button disabled={answer.pending || cancel.pending} onClick={async () => {
          const result = await answer.run({ bookingId, answer: 'ok', token })
          if (!result) return
          toast.success(result.message)
          router.refresh()
        }}>{ask.okLabel}</Button>
        <Button variant="outline" disabled={answer.pending || cancel.pending} onClick={async () => {
          if (cancelConfirm && !window.confirm(cancelConfirm)) return
          if (await cancel.run({ bookingId, token })) router.refresh()
        }}>{ask.cantLabel}</Button>
      </div>
    </section>
  )
}
