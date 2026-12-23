"use client"
import { useState } from 'react'
import { Avatar } from '@/components/avatar'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ExternalLink } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { CheckboxField, SelectField, TextField } from '@/components/ui/field'
import { send, sendWithQuestions, useAction } from '@/lib/client/actions'
import { addPlayerToSession, admitBooking, approveBooking, cancelBooking, cancelSession, declineBooking, getOffering, moveOffering, moveSession, previewMoveOffering, previewMoveSession, previewSessionUpdate, remindToPay, setAttendance, updateSession, waiveBookingFee } from '@/api/sdk.gen'
import type { Wish } from '@/lib/api'
import { Sheet } from '@/components/sheet'
import { epButton } from '@/components/emerald/styles'
import { cn } from '@/lib/utils'
import { SESSION_SCOPE_COPY, offeringMoveInputOf } from '@/lib/session-scope'
import { toast } from 'sonner'
import { COACH_LESSON_COPY, CONFIRM_COPY, NO_SHOW_FALLBACK, PAYMENT_REMINDER_COPY, ROSTER_STATUS_LABELS, SESSION_COPY, type StatusTone } from '@/lib/format'
import { CancelDay } from '@/components/cancel-day'
import type { RosterEntry } from '@/api/types.gen'
import { StartThreadButton } from '@/components/start-thread-button'
import { RefundSentButton } from '@/app/(app)/money/remind-button'
import { SentClaimLine } from '@/components/sent-claim'
import { FixPaidButton, MarkPaidButton } from '../../money/remind-button'
import { ask } from '@/lib/client/ask'

// Build 83 C-web: each learner's reply to the latest coach move.
const CHANGE_BADGE: Record<NonNullable<RosterEntry['change']>, { label: string; variant: StatusTone }> = {
  pending: { label: 'Move pending', variant: 'warning' },
  accepted: { label: 'Move accepted', variant: 'success' },
  declined: { label: 'Move declined', variant: 'muted' },
}

export function SessionChangeCounts({ counts }: { counts: { rev: string | null; pending: number; accepted: number; declined: number } }) {
  if (!counts.rev) return null
  return <p className="text-sm text-muted-foreground">Move replies: {[`${counts.pending} pending`, `${counts.accepted} accepted`, `${counts.declined} declined`].join(' \u00b7 ')}</p>
}

export function Roster({ entries, timeZone, noun = 'lesson', hitting = false, studentIds = [], from = '' }: { entries: RosterEntry[]; started?: boolean; timeZone: string; noun?: string; hitting?: boolean; studentIds?: string[]; from?: string }) {
  const router = useRouter()
  const approve = useAction(approveBooking)
  const decline = useAction(declineBooking)
  const attendance = useAction(setAttendance)
  const cancel = useAction(cancelBooking)
  const waive = useAction(waiveBookingFee, { success: 'No charge' })
  const remind = useAction(remindToPay, { success: 'Reminder sent' })
  const admit = useAction(admitBooking)
  const act = async (promise: Promise<unknown>) => {
    const result = await promise
    if (!result) return
    const message = typeof result === 'object' && 'message' in result && typeof result.message === 'string' ? result.message : null
    toast.success(message ?? CONFIRM_COPY.done)
    router.refresh()
  }

  if (!entries.length) return <p className="mb-4 text-sm text-muted-foreground">{`No one yet. Share the ${noun} link or add a ${hitting ? 'player' : 'student'} below.`}</p>
  const gone = ['cancelled', 'late_cancelled', 'declined']
  const active = entries.filter((e) => !gone.includes(e.status))
  const cancelled = entries.filter((e) => gone.includes(e.status))
  const row = (e: RosterEntry) => {
        const status = ROSTER_STATUS_LABELS[e.status] ?? { label: e.status, variant: 'muted' as const }
        return (
          <li key={e.bookingId} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 items-start gap-3">
            <Avatar name={e.playerName} photoUrl={e.photoUrl} size={36} />
            <div className="min-w-0">
              <div className="font-medium">{e.playerId && studentIds.includes(e.playerId) ? <Link href={`/people/${e.playerId}${from ? `?from=${encodeURIComponent(from)}` : ''}`} className="hover:underline">{e.playerName}</Link> : e.playerName}{e.junior && <span className="text-muted-foreground"> · parent {e.contactName}</span>}</div>
              <div className="flex flex-wrap gap-2 text-xs text-muted-foreground">
                <Badge variant={status.variant}>{status.label}</Badge>
                {e.change && <Badge variant={CHANGE_BADGE[e.change].variant}>{CHANGE_BADGE[e.change].label}</Badge>}
                {e.paymentText && <span>{e.paymentText}</span>}
                <SentClaimLine claim={e.sentClaim} timeZone={timeZone} />
                {e.refundSent && <span className="text-xs text-muted-foreground">{e.refundSent.text}</span>}
                {e.refundDirect && e.actions.refundSent && <RefundSentButton confirm={e.refundDirect.confirm} target={{ bookingId: e.bookingId }} />}
              </div>
            </div>
            </div>
            <div className="flex flex-wrap gap-2">
              {e.playerId && <StartThreadButton target={{ playerId: e.playerId }} variant="ghost" />}
              {e.actions.approve && <Button size="sm" onClick={() => act(approve.run({ path: { bookingId: e.bookingId } }))}>Approve</Button>}
              {e.actions.decline && <Button size="sm" variant="outline" onClick={() => act(decline.run({ path: { bookingId: e.bookingId } }))}>Decline</Button>}
              {e.actions.attendance && <>
                {e.status !== 'attended' && <Button size="sm" variant="outline" onClick={() => act(attendance.run({ path: { bookingId: e.bookingId }, body: { outcome: 'attended' } }))}>Attended</Button>}
                {e.status !== 'no_show' && <Button size="sm" variant="outline" onClick={async () => { if (await ask(e.noShowConfirm ?? NO_SHOW_FALLBACK.replace('{name}', e.playerName.trim().split(/\s+/)[0]))) void act(attendance.run({ path: { bookingId: e.bookingId }, body: { outcome: 'no_show' } })) }}>No-show</Button>}
              </>}
              {e.actions.admit && e.admitLabel && <Button size="sm" variant="outline" disabled={admit.pending} onClick={async () => { if (await ask(e.admitConfirm ?? e.admitLabel!)) void act(admit.run({ path: { bookingId: e.bookingId } })) }}>{e.admitLabel}</Button>}
              {e.actions.markPaid && e.markPaidConfirm && <MarkPaidButton target={{ bookingId: e.bookingId }} confirm={e.markPaidConfirm} methods={e.markPaidMethods} preferred={e.markPaidMethod} label={e.markPaidLabel} />}
              {e.paidFix && <FixPaidButton fix={e.paidFix} />}
              {(e.actions.remind || e.remindedText) && (
                <Button size="sm" variant="outline" disabled={!e.actions.remind || remind.pending} onClick={() => act(remind.run({ body: { bookingId: e.bookingId } }))}>
                  {e.actions.remind ? PAYMENT_REMINDER_COPY.sendReminder : e.remindedText ?? PAYMENT_REMINDER_COPY.remindedToday}
                </Button>
              )}
              {e.actions.waive && <Button size="sm" variant="ghost" onClick={() => act(waive.run({ path: { bookingId: e.bookingId } }))}>Don’t charge</Button>}
              {e.actions.remove && (
                <Button size="sm" variant="ghost" onClick={async () => {
                  if (await ask(e.removeConfirm ?? `Remove ${e.playerName}?`)) void act(cancel.run({ path: { bookingId: e.bookingId }, body: {} }))
                }}>Remove</Button>
              )}
            </div>
          </li>
        )
  }
  return (
    <>
      {active.length > 0 && <ul className="mb-4 divide-y rounded-xl border">{active.map(row)}</ul>}
      {cancelled.length > 0 && (
        <>
          <h3 className="mb-2 text-sm font-semibold text-muted-foreground">{SESSION_COPY.cancelledHeading}</h3>
          <ul className="mb-4 divide-y rounded-xl border opacity-75">{cancelled.map(row)}</ul>
        </>
      )}
    </>
  )
}

export function AddStudent({ sessionId, clients, everyWeek, hitting = false }: { sessionId: string; clients: { id: string; name: string }[]; everyWeek: boolean; hitting?: boolean }) {
  const router = useRouter()
  const add = useAction(addPlayerToSession)
  const [playerId, setPlayerId] = useState(clients[0]?.id ?? '')
  const [allFuture, setAllFuture] = useState(false)
  if (!clients.length) return <p className="text-sm text-muted-foreground">{hitting ? 'People who book you show up here to add.' : 'Add students in Students to book them here.'}</p>
  return (
    <form className="flex flex-col gap-3 sm:flex-row sm:items-end" onSubmit={async (e) => {
      e.preventDefault()
      const result = await add.run({ path: { sessionId }, body: { playerId, allFuture: everyWeek && allFuture } })
      if (!result) return
      toast.success(result.message)
      router.refresh()
    }}>
      <SelectField className="flex-1" label={hitting ? 'Add a player' : 'Add a student'} value={playerId} onChange={(e) => setPlayerId(e.target.value)} options={clients.map((c) => ({ value: c.id, label: c.name }))} />
      {everyWeek && <CheckboxField label="Every week" checked={allFuture} onChange={(e) => setAllFuture(e.target.checked)} />}
      <Button variant="outline" disabled={add.pending}>Add</Button>
    </form>
  )
}

export function MoveSession(props: { sessionId: string; date: string; time: string; duration: number; offeringId?: string | null; lastDate?: boolean; scopeTitle?: string }) {
  const router = useRouter()
  const preview = useAction(previewMoveSession)
  const [form, setForm] = useState({ date: props.date, time: props.time, duration: props.duration })
  const [text, setText] = useState<string | null>(null)
  const [future, setFuture] = useState<{ text: string; input: Wish<typeof moveOffering> } | null>(null)
  const [scopeOpen, setScopeOpen] = useState(false)
  const [pending, setPending] = useState(false)
  const input = { path: { sessionId: props.sessionId }, body: { date: form.date, startTime: form.time, durationMinutes: form.duration } }
  const unchanged = form.date === props.date && form.time === props.time && form.duration === props.duration
  // Repeating series (not on the last date): the coach picks whether the move
  // covers this date only (sessions.move) or this and future dates
  // (offerings.move + fromSessionId). One-time and last-date moves skip this.
  const needsScope = props.offeringId != null && !props.lastDate
  const previewDate = async () => {
    const shown = await preview.run(input)
    if (shown) setText(shown.text)
  }
  const previewFuture = async () => {
    const offeringId = props.offeringId
    if (offeringId == null) return
    setPending(true)
    try {
      const offering = await send(getOffering, { path: { offeringId } })
      const moveInput = offeringMoveInputOf(offering, { startDate: form.date, startTime: form.time, durationMinutes: form.duration, fromSessionId: props.sessionId })
      const shown = await send(previewMoveOffering, moveInput)
      if (shown) setFuture({ text: shown.text, input: moveInput })
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
    } finally {
      setPending(false)
    }
  }
  const saveFuture = async () => {
    if (!future) return
    setPending(true)
    const result = await sendWithQuestions(moveOffering, future.input)
    setPending(false)
    if (!result) return
    toast.success(COACH_LESSON_COPY.saved)
    setFuture(null)
    router.refresh()
  }
  const shown = future ?? (text !== null ? { text, input } : null)
  return (
    <form className="space-y-4" onSubmit={async (e) => {
      e.preventDefault()
      if (needsScope) setScopeOpen(true)
      else await previewDate()
    }}>
      <div className="grid gap-4 sm:grid-cols-3">
        <TextField label="Date" type="date" value={form.date} onChange={(e) => { setText(null); setFuture(null); setForm({ ...form, date: e.target.value }) }} />
        <TextField label="Time" type="time" value={form.time} onChange={(e) => { setText(null); setFuture(null); setForm({ ...form, time: e.target.value }) }} />
        <TextField label="Minutes" type="number" min={15} max={480} value={form.duration} onChange={(e) => { setText(null); setFuture(null); setForm({ ...form, duration: Number(e.target.value) }) }} />
      </div>
      {shown === null ? <Button disabled={preview.pending || pending || unchanged}>{COACH_LESSON_COPY.move}</Button> : (
        <div className="space-y-3 rounded-xl bg-gray-50 p-4">
          <p className="text-sm">{shown.text}</p>
          <div className="grid gap-2 sm:grid-cols-2">
            <Button type="button" disabled={pending} onClick={async () => {
              if (future) { await saveFuture(); return }
              setPending(true)
              const result = await sendWithQuestions(moveSession, input)
              setPending(false)
              if (!result) return
              toast.success(COACH_LESSON_COPY.saved)
              setText(null)
              router.refresh()
            }}>{COACH_LESSON_COPY.save}</Button>
            <Button type="button" variant="outline" onClick={() => { setText(null); setFuture(null) }}>{COACH_LESSON_COPY.back}</Button>
          </div>
        </div>
      )}
      <Sheet title={props.scopeTitle ?? ''} open={scopeOpen} onClose={() => setScopeOpen(false)}>
        <div className="flex flex-col gap-2">
          <button type="button" disabled={pending} onClick={async () => { setScopeOpen(false); await previewDate() }} className={cn(epButton({ surface: 'sheet', variant: 'primary' }), 'min-h-12 w-full')}>{SESSION_SCOPE_COPY.thisDateOnly}</button>
          <button type="button" disabled={pending} onClick={async () => { setScopeOpen(false); await previewFuture() }} className={cn(epButton({ surface: 'sheet', variant: 'outline' }), 'min-h-12 w-full')}>{SESSION_SCOPE_COPY.thisAndFutureDates}</button>
          <button type="button" onClick={() => setScopeOpen(false)} className={cn(epButton({ surface: 'sheet', variant: 'cancel' }), 'min-h-11 w-full')}>{COACH_LESSON_COPY.cancelTitle}</button>
        </div>
      </Sheet>
    </form>
  )
}

export function EditSession(props: {
  sessionId: string; capacity: number; note: string
  courtStatus: 'unknown' | 'walk_up' | 'booked' | 'needs_booking'; courtConfirmation: string; courtBookingUrl: string | null; courtBookingNote: string | null
}) {
  const router = useRouter()
  const preview = useAction(previewSessionUpdate)
  const [form, setForm] = useState({ capacity: props.capacity, note: props.note, courtStatus: props.courtStatus, courtConfirmation: props.courtConfirmation })
  return (
    <form className="space-y-4" onSubmit={async (e) => {
      e.preventDefault()
      const input = {
        path: { sessionId: props.sessionId },
        body: {
          capacity: form.capacity,
          note: form.note || null, courtStatus: form.courtStatus, courtConfirmation: form.courtConfirmation || null,
        },
      }
      if (form.capacity > props.capacity) {
        const moving = await preview.run(input)
        if (!moving) return
        if (moving.text && !await ask(moving.text)) return
      }
      const result = await sendWithQuestions(updateSession, input)
      if (!result) return
      toast.success(COACH_LESSON_COPY.saved)
      router.refresh()
    }}>
      <div className="grid gap-4 sm:grid-cols-3">
        <TextField label="Spots" type="number" min={1} max={40} value={form.capacity} onChange={(e) => setForm({ ...form, capacity: Number(e.target.value) })} />
        <SelectField label="Court booking" value={form.courtStatus} onChange={(e) => { const courtStatus = e.target.value; if (courtStatus === 'unknown' || courtStatus === 'walk_up' || courtStatus === 'booked' || courtStatus === 'needs_booking') setForm({ ...form, courtStatus }) }} options={[
          { value: 'unknown', label: 'Not set' }, { value: 'needs_booking', label: 'Needs booking' }, { value: 'booked', label: 'Booked' }, { value: 'walk_up', label: 'First-come courts' },
        ]} hint={props.courtBookingNote ? `Booking opens: ${props.courtBookingNote}` : undefined} />
        {form.courtStatus === 'booked' && <TextField label="Confirmation #" value={form.courtConfirmation} onChange={(e) => setForm({ ...form, courtConfirmation: e.target.value })} />}
      </div>
      {props.courtBookingUrl && form.courtStatus !== 'booked' && (
        <a href={props.courtBookingUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm text-court-500 underline">
          Book the court <ExternalLink className="h-3 w-3" aria-hidden />
        </a>
      )}
      <TextField label="Note for players" placeholder="Bring water; we’re on court 4 today" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
      <Button disabled={preview.pending}>{COACH_LESSON_COPY.save}</Button>
    </form>
  )
}

export function CancelSession({ sessionId, date, canCancel, canRainOut, noun, cancelConfirm }: { sessionId: string; date: string; canCancel: boolean; canRainOut: boolean; noun: string; cancelConfirm: string | null }) {
  const router = useRouter()
  const cancelOne = useAction(cancelSession)
  const [reason, setReason] = useState('')
  return (
    <div className="space-y-3">
      <TextField label={COACH_LESSON_COPY.reason} placeholder={COACH_LESSON_COPY.reasonPlaceholder} value={reason} onChange={(e) => setReason(e.target.value)} />
      {canCancel && <>
        <Button variant="destructive" disabled={cancelOne.pending} onClick={async () => {
          if (!await ask(cancelConfirm ?? `Cancel this ${noun}?`)) return
          const result = await cancelOne.run({ path: { sessionId }, body: { reason } })
          if (result) { toast.success(result.message); router.refresh() }
        }}>{`Cancel this ${noun}`}</Button>
      </>}
      {canRainOut && <div className="flex"><CancelDay date={date} reason={reason} /></div>}
    </div>
  )
}
