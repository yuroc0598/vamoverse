"use client"
import { useState } from 'react'
import { Avatar } from '@/components/avatar'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { CalendarClock, ChevronRight, Ellipsis } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { CheckboxField, SelectField } from '@/components/ui/field'
import { ApiError } from '@/lib/api'
import { send, useAction } from '@/lib/client/actions'
import { newId } from '@/lib/client/activity'
import { calendarHref } from '@/lib/calendar-view'
import { zonedParts } from '@/lib/time'
import { withFrom } from '@/lib/back'
import { addPlayerToSession, admitBooking, answerPaymentCheck, approveBooking, cancelBooking, cancelDay, cancelSession, cancelSessionPreview, changeBookingPaid, declineBooking, invitePhoneToSession, inviteToSession, markBookingPaid, previewCancelDay, remindToPay, removeFromWaitlist, setAttendance, startThread, waiveBookingFee } from '@/api/sdk.gen'
import { MoveSheet, type MoveSheetTarget } from '@/components/move-sheet'
import { CoachMovePanel } from '@/components/move-coach-panel'
import { CancelQuestion, QuestionDialog } from '@/components/cancel-question'
import { cancelQuestionDataOf, cancelQuestionModel, joinNames } from '@/lib/cancel-question'
import { cancelReasonKeyOf, formatCancelReasonKey, type CancelReasonValue } from '@/lib/cancel-reasons'
import { ReasonPicker } from '@/components/move-change'
import { Sheet } from '@/components/sheet'
import type { MoveCard as MovesCard } from '@/lib/moves-api'
import { SessionInviteField } from '@/components/session-invite-field'
import { toast } from 'sonner'
import { CLASS_WAITLIST_COPY, COACH_LESSON_COPY, CONFIRM_COPY, INVITE_FIELD_COPY, MARK_PAID_COPY, NO_SHOW_FALLBACK, PAY_METHOD_LABELS, ROSTER_STATUS_LABELS, SESSION_COPY, formatHeldUntil, formatMoney } from '@/lib/format'
import type { CancelReasonKey, CoachCancelPreview, MoveCard, RosterEntry } from '@/api/types.gen'
import { StartThreadButton } from '@/components/start-thread-button'
import { RefundSentButton } from '@/app/(app)/money/remind-button'
import { SentClaimLine } from '@/components/sent-claim'
import { ask } from '@/lib/client/ask'
import { MOVE_REASON_LABELS, startText } from '@/lib/move-format'
import { GOT_IT_COPY, gotItFallbackTitle } from '@/lib/got-it-confirm'
import { rosterMoneyButton } from '@/lib/roster-money'

export function Roster({ entries, timeZone, noun = 'lesson', hitting = false, studentIds = [], from = '', sessionTitle = '', dayLabel = '', invitedCount = 0 }: { entries: RosterEntry[]; started?: boolean; timeZone: string; noun?: string; hitting?: boolean; studentIds?: string[]; from?: string; sessionTitle?: string; dayLabel?: string; invitedCount?: number }) {
  const router = useRouter()
  const approve = useAction(approveBooking)
  const decline = useAction(declineBooking)
  const attendance = useAction(setAttendance)
  const waive = useAction(waiveBookingFee, { success: 'No charge' })
  const admit = useAction(admitBooking)
  const act = async (promise: Promise<unknown>) => {
    const result = await promise
    if (!result) return
    const message = typeof result === 'object' && 'message' in result && typeof result.message === 'string' ? result.message : null
    toast.success(message ?? CONFIRM_COPY.done)
    router.refresh()
  }

  if (!entries.length && !invitedCount) return <p className="mb-4 text-sm text-muted-foreground">{`No one yet. Share the ${noun} link or add a ${hitting ? 'player' : 'student'} below.`}</p>
  if (!entries.length) return null
  const gone = ['cancelled', 'late_cancelled', 'declined']
  const active = entries.filter((e) => !gone.includes(e.status))
  const cancelled = entries.filter((e) => gone.includes(e.status))
  const dotOf = (e: RosterEntry): { word: string; dot: string; color: string } | null => {
    if (e.status === 'invited') return { word: 'Invited', dot: '#87938D', color: '#446456' }
    if (e.status === 'waitlisted') return { word: 'Waitlist', dot: '#87938D', color: '#446456' }
    if (e.status === 'offered') return { word: 'Spot offered', dot: '#87938D', color: '#446456' }
    if (e.sentClaim) return { word: 'Reported paid', dot: '#C35545', color: '#9E4136' }
    if (e.paid === 'paid') return { word: 'Paid', dot: '#4F7463', color: '#446456' }
    if (e.paid === 'not_paid') return { word: 'Not paid', dot: '#C35545', color: '#9E4136' }
    return null
  }
  const row = (e: RosterEntry) => {
        const dot = dotOf(e)
        const reason = (e.status === 'cancelled' || e.status === 'late_cancelled') && e.cancelReasonKey ? formatCancelReasonKey(e.cancelReasonKey, e.cancelNote) : null
        const status = ROSTER_STATUS_LABELS[e.status] ?? { label: e.status, variant: 'muted' as const }
        const linked = e.playerId && studentIds.includes(e.playerId)
        const who = (
          <>
            <Avatar name={e.playerName} photoUrl={e.photoUrl} size={34} />
            <div className="min-w-0 flex-1">
              <div className={`text-sm font-semibold${linked ? ' hover:underline' : ''}`}>{e.playerName}</div>
              {e.junior && <div className="text-xs text-muted-foreground">Parent {e.contactName}</div>}
              {reason && <div className="text-xs text-muted-foreground">{reason}</div>}
            </div>
          </>
        )
        return (
          <li key={e.bookingId} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 flex-1 items-center gap-3">
            {linked ? (
              <Link href={`/people/${e.playerId}${from ? `?from=${encodeURIComponent(from)}` : ''}`} className="-my-3 flex min-w-0 flex-1 items-center gap-3 py-3">{who}</Link>
            ) : who}
            {dot && <span className="flex shrink-0 items-center gap-1.5 text-xs font-medium" style={{ color: dot.color }}><span className="h-2 w-2 rounded-full" style={{ backgroundColor: dot.dot }} />{dot.word}</span>}
            {['invited', 'confirmed', 'held', 'attended', 'waitlisted', 'offered'].includes(e.status) && (e.actions.remove || e.actions.remind || e.actions.markPaid || e.actions.admit || e.paidFix || e.status === 'invited') && (
              <PlayerMenu entry={e} sessionTitle={sessionTitle} dayLabel={dayLabel} />
            )}
            </div>
            <div className="flex flex-wrap gap-2">
              <div className="flex flex-wrap gap-2 text-xs text-muted-foreground">
                <Badge variant={status.variant}>{status.label}</Badge>
                {e.paymentText && <span>{e.paymentText}</span>}
                <SentClaimLine claim={e.sentClaim} timeZone={timeZone} />
                {e.refundSent && <span className="text-xs text-muted-foreground">{e.refundSent.text}</span>}
                {e.refundDirect && e.actions.refundSent && <RefundSentButton confirm={e.refundDirect.confirm} target={{ bookingId: e.bookingId }} />}
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              {e.playerId && e.status === 'requested' && <StartThreadButton target={{ playerId: e.playerId }} variant="ghost" />}
              {e.actions.approve && <Button size="sm" onClick={() => act(approve.run({ path: { bookingId: e.bookingId } }))}>Approve</Button>}
              {e.actions.decline && <Button size="sm" variant="outline" onClick={() => act(decline.run({ path: { bookingId: e.bookingId } }))}>Decline</Button>}
              {e.actions.attendance && <>
                {e.status !== 'attended' && <Button size="sm" variant="outline" onClick={() => act(attendance.run({ path: { bookingId: e.bookingId }, body: { outcome: 'attended' } }))}>Attended</Button>}
                {e.status !== 'no_show' && <Button size="sm" variant="outline" onClick={async () => { if (await ask(e.noShowConfirm ?? NO_SHOW_FALLBACK.replace('{name}', e.playerName.trim().split(/\s+/)[0]))) void act(attendance.run({ path: { bookingId: e.bookingId }, body: { outcome: 'no_show' } })) }}>No-show</Button>}
              </>}
              {e.actions.admit && e.admitLabel && !['waitlisted', 'offered'].includes(e.status) && <Button size="sm" variant="outline" disabled={admit.pending} onClick={async () => { if (await ask(e.admitConfirm ?? e.admitLabel!)) void act(admit.run({ path: { bookingId: e.bookingId } })) }}>{e.admitLabel}</Button>}
              {!e.actions.remind && e.remindedText && <span className="text-xs text-muted-foreground">{e.remindedText}</span>}
              {e.actions.waive && <Button size="sm" variant="ghost" onClick={() => act(waive.run({ path: { bookingId: e.bookingId } }))}>Don’t charge</Button>}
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

type MenuAsk = 'mark' | 'change' | 'remove' | 'gotit' | null

export function PlayerMenu({ entry, sessionTitle, dayLabel }: { entry: RosterEntry; sessionTitle: string; dayLabel: string }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [asking, setAsking] = useState<MenuAsk>(null)
  const [reason, setReason] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [missing, setMissing] = useState(false)
  const remind = useAction(remindToPay)
  const mark = useAction(markBookingPaid)
  const change = useAction(changeBookingPaid)
  const cancel = useAction(cancelBooking)
  const answer = useAction(answerPaymentCheck)
  const admit = useAction(admitBooking)
  const leave = useAction(removeFromWaitlist)
  const first = (entry.playerName.trim().split(/\s+/)[0] || entry.playerName)
  const seer = entry.junior ? (entry.contactName.trim().split(/\s+/)[0] || entry.contactName) : first
  const close = () => { setOpen(false); setAsking(null); setReason(null); setNote(''); setMissing(false) }
  const done = () => { close(); router.refresh() }
  const invited = entry.status === 'invited'
  const reported = entry.sentClaim != null
  const waitlisted = entry.status === 'waitlisted'
  const offered = entry.status === 'offered'
  const paidCard = entry.paid === 'paid' && entry.payMethod === 'card'
  const paidDirect = entry.paid === 'paid' && entry.payMethod !== 'card'
  const notPaid = entry.paid === 'not_paid'
  const moneyButton = rosterMoneyButton({ reported, paid: entry.paid, canMarkPaid: entry.actions.markPaid === true, hasQuestion: Boolean(entry.markPaidConfirm) })
  const heldLine = entry.heldUntil ? formatHeldUntil(entry.heldUntil instanceof Date ? entry.heldUntil.toISOString() : entry.heldUntil, 'America/Los_Angeles') : null
  return (
    <>
      <button type="button" aria-label={`Actions for ${entry.playerName}`} onClick={() => setOpen(true)} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full hover:bg-gray-100">
        <Ellipsis className="h-5 w-5 text-gray-500" aria-hidden />
      </button>
      <Sheet title={entry.playerName} open={open} onClose={close}>
        <div className="space-y-2">
          {asking === null && (
            <>
              {reported && entry.sentClaim && (
                <p className="text-sm text-muted-foreground">{seer} says they paid {formatMoney(entry.sentClaim.amountCents)} {entry.sentClaim.method === 'cash' ? 'in cash' : `by ${PAY_METHOD_LABELS[entry.sentClaim.method] ?? entry.sentClaim.method}`}.</p>
              )}
              {invited && <p className="text-sm text-muted-foreground">{heldLine ? `Invited · held until ${heldLine}` : 'Invited'}</p>}
              {waitlisted && <p className="text-sm text-muted-foreground">{entry.position != null ? `On the waitlist · #${entry.position}` : 'On the waitlist'}</p>}
              {offered && <p className="text-sm text-muted-foreground">{heldLine ? CLASS_WAITLIST_COPY.offeredHeld.replace('{when}', heldLine) : CLASS_WAITLIST_COPY.spotOffered}</p>}
              {entry.playerId && !invited && !waitlisted && !offered && <MessageButton target={{ playerId: entry.playerId }} label={`Message ${first}`} wide />}
              {moneyButton === 'gotIt' && (
                <Button variant="outline" className="w-full" onClick={() => setAsking('gotit')}>{MARK_PAID_COPY.gotIt}</Button>
              )}
              {!invited && !reported && notPaid && entry.actions.remind && (
                <Button variant="outline" className="w-full" disabled={remind.pending} onClick={async () => { if (await remind.run({ body: { bookingId: entry.bookingId } })) { toast.success(`You reminded ${first}.`); done() } }}>Send reminder</Button>
              )}
              {invited && entry.actions.remind && (
                <Button variant="outline" className="w-full" disabled={remind.pending} onClick={async () => { if (await ask((entry as RosterEntry & { remindConfirm?: string | null }).remindConfirm ?? `Remind ${first} to answer the invite?`)) { if (await remind.run({ body: { bookingId: entry.bookingId } })) { toast.success('Reminder sent'); done() } } }}>Send reminder</Button>
              )}
              {reported && entry.actions.remind && (
                <Button variant="outline" className="w-full" disabled={remind.pending} onClick={async () => { if (await remind.run({ body: { bookingId: entry.bookingId } })) { toast.success(`You reminded ${first}.`); done() } }}>Send reminder</Button>
              )}
              {moneyButton === 'markPaid' && (
                <Button variant="outline" className="w-full" onClick={() => setAsking('mark')}>{entry.markPaidLabel}</Button>
              )}
              {paidDirect && entry.paidFix && (
                <Button variant="outline" className="w-full" onClick={() => setAsking('change')}>Change how they paid</Button>
              )}
              {(paidCard || paidDirect || notPaid) && entry.actions.remove && (
                <Button variant="outline" className="w-full text-alert" onClick={() => { setAsking('remove'); setOpen(false) }}>Remove</Button>
              )}
              {waitlisted && entry.actions.admit && (
                <Button variant="outline" className="w-full" disabled={admit.pending} onClick={async () => { if (await ask(entry.admitConfirm ?? `Admit ${first}?`)) { const res = await admit.run({ path: { bookingId: entry.bookingId } }); if (res) { toast.success(res.message); done() } } }}>Admit {first}</Button>
              )}
              {(waitlisted || offered) && entry.actions.remove && (
                <Button variant="outline" className="w-full text-alert" disabled={leave.pending} onClick={async () => { if (await ask(`Remove ${first} from the waitlist?`)) { const res = await leave.run({ path: { bookingId: entry.bookingId }, body: { version: entry.version } }); if (res) { toast.success(`Removed ${first} from the waitlist.`); done() } } }}>Remove from waitlist</Button>
              )}
              {invited && entry.actions.remove && (
                <Button variant="outline" className="w-full text-alert" onClick={async () => { if (await ask(`Cancel the invite to ${first}?`)) { const res = await cancel.run({ path: { bookingId: entry.bookingId }, body: {} }); if (res) done() } }}>Cancel invite</Button>
              )}
            </>
          )}
          {asking === 'mark' && (
            <div className="space-y-3">
              <p className="font-medium">Mark {first}’s {formatMoney(entry.gotItCents)} paid?</p>
              <p className="text-sm text-muted-foreground">{sessionTitle}</p>
              <p className="text-sm">How did {first} pay?</p>
              <div className="grid gap-2">
                {entry.markPaidMethods.map((method) => (
                  <Button key={method} variant="outline" className="w-full" disabled={mark.pending} onClick={async () => {
                    const res = await mark.run({ path: { bookingId: entry.bookingId }, body: { method, seenCents: entry.seenCents, gotItCents: entry.gotItCents } })
                    if (res) { toast.success(method === 'cash' ? `Marked paid in cash. ${first} was told.` : `Marked paid by ${PAY_METHOD_LABELS[method] ?? method}. ${first} was told.`); done() }
                  }}>{PAY_METHOD_LABELS[method] ?? method}</Button>
                ))}
                <Button variant="outline" className="w-full" onClick={() => setAsking(null)}>Back</Button>
              </div>
            </div>
          )}
          {asking === 'change' && entry.paidFix && (
            <div className="space-y-3">
              <p className="font-medium">How did {first} pay?</p>
              <p className="text-sm text-muted-foreground">This only corrects the record. Nothing new is charged.</p>
              <div className="grid gap-2">
                {entry.paidFix.methods.filter((m) => m !== entry.paidFix?.current).map((method) => (
                  <Button key={method} variant="outline" className="w-full" disabled={change.pending} onClick={async () => {
                    const res = await change.run({ path: { bookingId: entry.bookingId }, body: { method } })
                    if (res) { toast.success(res.message); done() }
                  }}>{PAY_METHOD_LABELS[method] ?? method}</Button>
                ))}
                <Button variant="outline" className="w-full" onClick={() => setAsking(null)}>Back</Button>
              </div>
            </div>
          )}
          {asking === 'gotit' && entry.sentClaim && (
            <div className="space-y-3">
              <p className="font-medium">{gotItFallbackTitle({ amountText: formatMoney(entry.sentClaim.amountCents), person: seer, methodLabel: PAY_METHOD_LABELS[entry.sentClaim.method] ?? entry.sentClaim.method, title: sessionTitle })}</p>
              <p className="text-sm text-muted-foreground">{GOT_IT_COPY.body}</p>
              <div className="grid gap-2">
                <Button variant="default" className="w-full" disabled={answer.pending || mark.pending} onClick={async () => {
                  const res = entry.sentClaim!.checkId
                    ? await answer.run({ path: { checkId: entry.sentClaim!.checkId }, body: { got: true } })
                    : await mark.run({ path: { bookingId: entry.bookingId }, body: { method: entry.sentClaim!.method as 'venmo' | 'zelle' | 'cash', seenCents: entry.seenCents, gotItCents: entry.gotItCents } })
                  if (res) { toast.success(res.message); done() }
                }}>{answer.pending || mark.pending ? GOT_IT_COPY.marking : GOT_IT_COPY.markReceived}</Button>
                <Button variant="outline" className="w-full" onClick={() => setAsking(null)}>Back</Button>
              </div>
            </div>
          )}
        </div>
      </Sheet>
      {asking === 'remove' && (
        <QuestionDialog label={`Remove ${first} from ${sessionTitle} on ${dayLabel}?`} onClose={() => { setAsking(null); setOpen(true) }}>
          <div className="-m-4 mb-3 rounded-t-2xl bg-[#E6F5EB] p-4">
            <p className="font-semibold">Remove {first} from {sessionTitle} on {dayLabel}?</p>
          </div>
          <div className="space-y-3">
            {entry.removeConfirm && <p className="text-sm text-muted-foreground">{entry.removeConfirm}</p>}
            <ReasonPicker value={reason} onPick={(key) => { setReason(key); setMissing(false) }} note={note} onNote={setNote}
              options={['court_availability', 'weather', 'sick', 'injury', 'work_school', 'other']} labels={MOVE_REASON_LABELS} seenBy={`${seer} sees this.`} missing={missing} />
            <div className="grid gap-2">
              <Button variant="outline" className="w-full border-[#4F7463] bg-white text-alert" disabled={cancel.pending} onClick={async () => {
                if (!reason) { setMissing(true); return }
                const res = await cancel.run({ path: { bookingId: entry.bookingId }, body: { reasonKey: reason as CancelReasonKey, note: note.trim() || null } })
                if (res) { toast.success(`${first} removed.`); done() }
              }}>Remove</Button>
              <Button variant="outline" className="w-full border-[#4F7463] bg-white text-[#335C4A]" onClick={() => { setAsking(null); setOpen(true) }}>Back</Button>
            </div>
          </div>
        </QuestionDialog>
      )}
    </>
  )
}

export function CancelledRoster({ entries, studentIds = [], from = '' }: { entries: RosterEntry[]; studentIds?: string[]; from?: string }) {
  const shown = entries.filter((e) => ['confirmed', 'held', 'attended', 'cancelled', 'late_cancelled'].includes(e.status))
  if (!shown.length) return null
  return (
    <ul className="divide-y rounded-xl border">
      {shown.map((e) => {
        const reason = (e.status === 'cancelled' || e.status === 'late_cancelled') && e.cancelReasonKey ? formatCancelReasonKey(e.cancelReasonKey, e.cancelNote) : null
        const linked = e.playerId && studentIds.includes(e.playerId)
        const who = (
          <>
            <Avatar name={e.playerName} photoUrl={e.photoUrl} size={34} />
            <div className="min-w-0">
              <div className={`text-sm font-semibold${linked ? ' hover:underline' : ''}`}>{e.playerName}</div>
              {e.junior && <div className="text-xs text-muted-foreground">Parent {e.contactName}</div>}
              {reason && <div className="text-xs text-muted-foreground">{reason}</div>}
            </div>
          </>
        )
        return (
          <li key={e.bookingId} className="flex min-h-[60px] items-center gap-3 p-3">
            {linked ? (
              <Link href={`/people/${e.playerId}${from ? `?from=${encodeURIComponent(from)}` : ''}`} className="-my-3 flex min-w-0 flex-1 items-center gap-3 py-3">{who}</Link>
            ) : who}
          </li>
        )
      })}
    </ul>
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
      <SelectField className="flex-1" label={hitting ? 'Add a player' : 'Add a student'} value={playerId} onChange={(e) => setPlayerId(e.target.value)} options={clients.map((c) => ({ value: c.id, label: c.name }))} tap44 />
      {everyWeek && <CheckboxField label="Every week" checked={allFuture} onChange={(e) => setAllFuture(e.target.checked)} tap44 />}
      <Button variant="outline" disabled={add.pending}>Add</Button>
    </form>
  )
}

export function MoveButton({ target, wide }: { target: MoveSheetTarget; wide?: boolean }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button variant="outline" className={`h-[46px] rounded-[13px] border-transparent bg-[#F1F6F3] text-sm font-semibold text-[#335C4A] hover:bg-[#E4EFE8] hover:text-[#335C4A] ${wide ? 'w-full' : 'flex-1'}`} onClick={() => setOpen(true)}>
        <CalendarClock className="mr-1.5 h-4 w-4" aria-hidden />{COACH_LESSON_COPY.move}
      </Button>
      <MoveSheet target={target} open={open} onClose={() => setOpen(false)}
        onSent={(message) => { toast.success(message); setOpen(false); router.refresh() }} />
    </>
  )
}

const CANCEL_CHANGED_NOTICE = 'Something changed. Check the list again.'

const isFreshPreview = (value: unknown): value is CoachCancelPreview =>
  typeof value === 'object' && value !== null && 'version' in value && 'families' in value

type CancelSelection = { key: CancelReasonValue; note: string } | null

const cancelBody = (selection: CancelSelection, version: string) =>
  selection
    ? { reason: selection.note || null, reasonKey: cancelReasonKeyOf(selection.key), note: selection.note || null, version }
    : { version }

export function SessionCancelFlow({ sessionId, title, dayLabel, timeLabel }: {
  sessionId: string; title: string; dayLabel: string; timeLabel: string
}) {
  const router = useRouter()
  const [preview, setPreview] = useState<CoachCancelPreview | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  if (!preview) {
    return (
      <Button variant="outline" className="bg-white text-red-600 hover:text-red-700" disabled={busy}
        onClick={async () => {
          setBusy(true)
          try {
            setPreview(await send(cancelSessionPreview, { path: { sessionId } }))
          } catch (error) {
            toast.error(error instanceof Error ? error.message : 'Something went wrong.')
          } finally {
            setBusy(false)
          }
        }}>
        {COACH_LESSON_COPY.cancelTitle}
      </Button>
    )
  }
  const model = cancelQuestionModel(cancelQuestionDataOf(preview, { scope: 'session', title, dayLabel, timeLabel }))
  const keep = () => { setPreview(null); setNotice(null) }
  return (
    <QuestionDialog label={model.title} onClose={keep}>
    <CancelQuestion model={model} notice={notice} busy={busy} onKeep={keep}
      onConfirm={async (selection) => {
        setBusy(true)
        try {
          const result = await send(cancelSession, { path: { sessionId }, body: cancelBody(selection, preview.version) }, newId())
          toast.success(result.message)
          router.refresh()
        } catch (error) {
          if (error instanceof ApiError && error.reason === 'version_changed' && isFreshPreview(error.details.preview)) {
            setPreview(error.details.preview)
            setNotice(CANCEL_CHANGED_NOTICE)
          } else {
            toast.error(error instanceof Error ? error.message : 'Something went wrong.')
          }
        } finally {
          setBusy(false)
        }
      }} />
    </QuestionDialog>
  )
}

type DayPreview = { lessons: number; campDays: number; version?: string | null; question?: CoachCancelPreview | null }

export function DayCancelFlow({ date, dayLabel, timeZone }: { date: string; dayLabel: string; timeZone: string }) {
  const router = useRouter()
  const [day, setDay] = useState<DayPreview | null>(null)
  const [asking, setAsking] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const question = day?.question ?? null
  if (!asking) {
    return (
      <Button variant="outline" className="bg-white text-red-600 hover:text-red-700" disabled={busy}
        onClick={async () => {
          if (question) {
            setAsking(true)
            return
          }
          setBusy(true)
          try {
            setDay(await send(previewCancelDay, { path: { date } }) as unknown as DayPreview)
            setAsking(true)
          } catch (error) {
            toast.error(error instanceof Error ? error.message : 'Something went wrong.')
          } finally {
            setBusy(false)
          }
        }}>
        {COACH_LESSON_COPY.cancelDay}
      </Button>
    )
  }
  if (!question) return null
  const model = cancelQuestionModel(cancelQuestionDataOf(question, {
    scope: 'day',
    title: '',
    dayLabel,
    itemsText: joinNames([...new Set([...question.sessions]
      .sort((a, b) => new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime())
      .map((s) => `${s.title} at ${startText(new Date(s.startsAt).toISOString(), timeZone)}`))]),
  }))
  const keep = () => { setAsking(false); setNotice(null) }
  return (
    <QuestionDialog label={model.title} onClose={keep}>
    <CancelQuestion model={model} notice={notice} busy={busy} onKeep={keep}
      onConfirm={async (selection) => {
        setBusy(true)
        try {
          const result = await send(cancelDay, { path: { date }, body: cancelBody(selection, day?.version ?? '') as never })
          toast.success(result.message)
          router.push(calendarHref({ view: 'day', date }))
          router.refresh()
        } catch (error) {
          const fresh = error instanceof ApiError && error.reason === 'version_changed' ? (error.details.preview as DayPreview | CoachCancelPreview | undefined) : undefined
          const question = fresh && 'question' in fresh ? (fresh.question as CoachCancelPreview | null) : isFreshPreview(fresh) ? fresh : null
          if (question) {
            setDay((d) => (d ? { ...d, question, version: fresh && 'version' in fresh && typeof fresh.version === 'string' ? fresh.version : d.version } : d))
            setNotice(CANCEL_CHANGED_NOTICE)
          } else {
            toast.error(error instanceof Error ? error.message : 'Something went wrong.')
          }
        } finally {
          setBusy(false)
        }
      }} />
    </QuestionDialog>
  )
}

export function MoveAnswerSection({ card, sessionKind, target }: {
  card: MoveCard; sessionKind: string; target: MoveSheetTarget
}) {
  const router = useRouter()
  const [sheet, setSheet] = useState<{ initial: { date?: string; time?: string; place?: string }; supersedes: string } | null>(null)
  const [open, setOpen] = useState(false)
  return (
    <>
      <CoachMovePanel card={card as unknown as MovesCard} sessionKind={sessionKind} onChanged={() => router.refresh()}
        onChangeRequest={() => {
          const first = card.dates[0]
          const walls = first ? zonedParts(new Date(first.new.startsAt), first.timezone) : null
          setSheet({
            initial: { date: walls?.date, time: walls?.time, place: first?.new.place ?? undefined },
            supersedes: card.changeId,
          })
          setOpen(true)
        }} />
      {open && sheet && (
        <MoveSheet target={target} supersedes={sheet.supersedes} initial={sheet.initial}
          open onClose={() => setOpen(false)}
          onSent={(message) => { toast.success(message); setOpen(false); router.refresh() }} />
      )}
    </>
  )
}

export function SessionInvite({ sessionId, eventTitle, spotsLeft, waitlistCount, known }: {
  sessionId: string; eventTitle: string; spotsLeft: number; waitlistCount: number; known: { id: string; name: string }[]
}) {
  const router = useRouter()
  const invite = useAction(inviteToSession)
  const text = useAction(invitePhoneToSession)
  return (
    <SessionInviteField eventTitle={eventTitle} spotsLeft={spotsLeft} waitlistCount={waitlistCount} known={known}
      pendingInvite={invite.pending} pendingText={text.pending}
      onInvite={async (playerId) => {
        const result = await invite.run({ path: { sessionId }, body: { playerId } })
        if (!result) return
        toast.success(INVITE_FIELD_COPY.inviteSent.replace('{name}', known.find((k) => k.id === playerId)?.name ?? ''))
        router.refresh()
      }}
      onText={async (digits) => {
        const result = await text.run({ path: { sessionId }, body: { phone: digits } })
        if (!result) return
        toast.success(INVITE_FIELD_COPY.inviteTexted)
        router.refresh()
      }} />
  )
}

export function MessageButton({ target, label, wide, addHref }: {
  target: { playerId: string } | { offeringId: string } | { sessionId: string } | null; label: string; wide?: boolean; addHref?: string
}) {
  const cls = `h-[46px] rounded-[13px] border-transparent bg-[#406B59] text-sm font-semibold text-white hover:bg-[#406B59] hover:text-white ${wide ? 'w-full' : 'flex-[1.37]'}`
  if (!target) {
    return <a href={addHref ?? '#add-student'} className={`flex items-center justify-center ${cls}`}>{label}</a>
  }
  return <StartThreadButton target={target} label={label} variant="outline" className={cls} />
}

export function AnnounceRow({ target, sessionId }: {
  target: { offeringId: string } | { sessionId: string }; sessionId: string
}) {
  const router = useRouter()
  const start = useAction(startThread)
  return (
    <div className="rounded-2xl border bg-white px-5 py-1 shadow-sm">
      <button type="button" disabled={start.pending} onClick={async () => {
        const result = await start.run({ body: target })
        if (result) router.push(withFrom(`/messages/${result.threadId}/info/announce`, `/sessions/${sessionId}`))
      }} className="relative flex w-full items-center justify-between py-2 text-sm text-muted-foreground disabled:opacity-50 after:absolute after:inset-x-0 after:top-1/2 after:h-11 after:-translate-y-1/2 after:content-['']">
        Announce
        <ChevronRight className="h-4 w-4" aria-hidden />
      </button>
    </div>
  )
}

