"use client"
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useCommand } from '@/lib/client/api'
import type { CommandOutput } from '@/server/commands/registry'
import { CANT_MAKE_IT_COPY, MOVE_COPY } from '@/lib/format'
import type { CancelAll } from '@/server/modules/bookings/invite-texts'
import { ConfirmCancel } from '@/components/confirm-cancel'

type Targets = CommandOutput<'bookings.moveTargets'>
type Time = Targets['times'][number]

export interface CancelProps { cancelRule: string | null; cancelSummary: string | null; cancelLabel: string | null; cancelConfirm: string | null; cancelAll: CancelAll | null }

export function CantMakeIt({ bookingId, token, cancel: terms }: { bookingId: string; token: string | null; cancel: CancelProps }) {
  const router = useRouter()
  const load = useCommand('bookings.moveTargets')
  const move = useCommand('bookings.move')
  const start = useCommand('messages.start')
  const cancel = useCommand('bookings.cancel')
  const [targets, setTargets] = useState<Targets | null>(null)
  const [step, setStep] = useState<'menu' | 'pick' | Time | null>(null)
  const [confirming, setConfirming] = useState(false)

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
          <div className="space-y-4">
            {[...new Set(targets.times.map((t) => t.dayText))].map((day) => (
              <div key={day}>
                <h3 className="mb-1 text-xs font-semibold uppercase text-muted-foreground">{day}</h3>
                <ul className="space-y-2">
                  {targets.times.filter((t) => t.dayText === day).map((t) => (
                    <li key={t.sessionId}>
                      <button type="button" onClick={() => setStep(t)} className="min-h-11 w-full rounded-xl border p-3 text-left text-sm hover:border-clay-500">
                        <span className="block font-medium">{t.timeText}</span>
                        <span className="block text-muted-foreground">{[t.place, t.priceText, t.spotsText].filter(Boolean).join(' · ')}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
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
        <ConfirmCancel onAsking={setConfirming} sentence={terms.cancelRule ?? terms.cancelConfirm ?? terms.cancelSummary} pending={cancel.pending} onConfirm={async () => { if (await cancel.run({ bookingId, token })) { toast.success(terms.cancelSummary ?? CANT_MAKE_IT_COPY.cancelled); router.refresh() } }} />
        {terms.cancelAll && <ConfirmCancel onAsking={setConfirming} variant="ghost" label={terms.cancelAll.label} sentence={terms.cancelAll.confirm} pending={cancel.pending}
          onConfirm={async () => { if (await cancel.run({ bookingId, token, allInSeries: true })) { toast.success(CANT_MAKE_IT_COPY.cancelled); router.refresh() } }} />}
      </div>
      {!confirming && <Button variant="ghost" className="w-full" onClick={() => setStep(null)}>{CANT_MAKE_IT_COPY.back}</Button>}
    </div>
  )
}

export function MoveAskCard({ bookingId, token, ask, cancelConfirm, cancelSummary = null }: { bookingId: string; token: string | null; ask: { text: string; okLabel: string; cantLabel: string }; cancelSummary?: string | null; cancelConfirm: string | null }) {
  const router = useRouter()
  const accept = useCommand('bookings.acceptChange')
  const decline = useCommand('bookings.declineChange')
  return (
    <section className="space-y-3 rounded-2xl bg-blue-50 p-5 text-blue-900">
      <p className="text-sm font-medium">{ask.text}</p>
      <div className="grid gap-2 sm:grid-cols-2">
        <Button disabled={accept.pending || decline.pending} onClick={async () => {
          const result = await accept.run({ bookingId, token })
          if (!result) return
          toast.success(MOVE_COPY.okDone)
          router.refresh()
        }}>{ask.okLabel}</Button>
        <ConfirmCancel label={ask.cantLabel} sentence={cancelConfirm} pending={accept.pending || decline.pending} onConfirm={async () => { const result = await decline.run({ bookingId, token }); if (!result) return; toast.success(result.message); router.refresh() }} />
      </div>
    </section>
  )
}
