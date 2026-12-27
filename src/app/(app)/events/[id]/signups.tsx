"use client"
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { StartThreadButton } from '@/components/start-thread-button'
import { Avatar } from '@/components/avatar'
import { send, useAction } from '@/lib/client/actions'
import {
  admitRegistration, cancelEvent, cancelEventDay, exportEventRegistrations, listRegistrationMoveTargets, moveRegistration,
  pairRegistration, previewCancelEvent, previewCancelEventDay, removeRegistration, remindToPay, setEventAttendance,
  unpairRegistration, waiveRegistrationFee, withdrawRegistration,
} from '@/api/sdk.gen'
import { CancelQuestion } from '@/components/cancel-question'
import { cancelQuestionDataOf, cancelQuestionModel, joinNames } from '@/lib/cancel-question'
import { formatTime } from '@/lib/time'
import { campDayKey } from '@/lib/event-page'
import { cancelReasonKeyOf, type CancelReasonValue } from '@/lib/cancel-reasons'
import { ApiError } from '@/lib/api'
import { newId } from '@/lib/client/activity'
import type { CancelPreview, CancelReason, CoachCancelPreview, MoveTarget, RegistrationRowView } from '@/api/types.gen'
import { EVENT_COPY, PAY_COPY, PAYMENT_REMINDER_COPY, PAY_METHOD_LABELS, TIER_LABELS, formatMoney, ratingLabel } from '@/lib/format'
import { SentClaimLine } from '@/components/sent-claim'
import { FixPaidButton, MarkPaidButton, RefundSentButton } from '@/app/(app)/money/remind-button'
import { ask } from '@/lib/client/ask'
import { TakeoffFlow } from './takeoff-flow'
import { DayCancelFlow } from '@/app/(app)/sessions/[id]/session-manage'
import { firstName } from '@/lib/move-format'
import { formatDateTime } from '@/lib/time'


export function signupDaysLabel(dayLabels: string[] | undefined | null, optionDayCount: number | undefined, optionLabel: string): string {
  if (!dayLabels || dayLabels.length === 0) return optionLabel
  if (optionDayCount === undefined || dayLabels.length >= optionDayCount) return optionLabel
  return joinNames(dayLabels)
}


export function Signups({ eventId, rows, canExport, canMessage, timeZone, optionNoun, eventKind, eventYear, topMessage = true, isDraft = false, isCamp = false, campTitle = '', dayId = null, optionDays }: {
  eventId: string; rows: RegistrationRowView[]; canExport: boolean; canMessage: boolean; timeZone: string; optionNoun: string; eventKind: 'camp' | 'match'; eventYear: number | null; topMessage?: boolean; isDraft?: boolean; isCamp?: boolean; campTitle?: string; dayId?: string | null; optionDays?: Record<string, number> }) {
  const isTournament = eventKind === 'match'
  const showAge = isTournament && eventYear !== null
  const ageHeader = showAge ? EVENT_COPY.tournamentAgeHeader.replace('{year}', String(eventYear)) : null
  // Locked §12: roster faces 24pt, pairing faces 20pt, initials on #E8EFEB / #4F7463.
  const TONE = 'bg-[#E8EFEB] text-[#4F7463]'
  const photoOf = (r: RegistrationRowView): string | null => r.photoUrl ?? null
  const partnerPhotoOf = (r: RegistrationRowView): string | null => r.partnerPhotoUrl ?? null
  const router = useRouter()
  const admit = useAction(admitRegistration)
  const waive = useAction(waiveRegistrationFee, { success: 'No charge' })
  const remind = useAction(remindToPay, { success: 'Reminder sent' })
  const remove = useAction(removeRegistration)
  const withdraw = useAction(withdrawRegistration, { success: 'Removed' })
  const move = useAction(moveRegistration)
  const pair = useAction(pairRegistration, { success: 'Paired' })
  const unpair = useAction(unpairRegistration, { success: 'Unpaired' })
  const [pairing, setPairing] = useState<string | null>(null)
  const [removing, setRemoving] = useState<string | null>(null)
  const [takingOff, setTakingOff] = useState<string | null>(null)
  const [moving, setMoving] = useState<{ id: string; targets: MoveTarget[]; picked: MoveTarget | null } | null>(null)
  const switchTo = async (registrationId: string, t: MoveTarget, refund?: 'full' | 'policy' | 'none') => {
    const done = await move.run({ path: { registrationId }, body: { toOptionId: t.optionId, refund } })
    if (!done) return
    toast.success(done.summary)
    setMoving(null)
    router.refresh()
  }
  const act = async (p: Promise<unknown>) => { if (await p) router.refresh() }
  const row = (r: RegistrationRowView) => (
            <li key={r.registrationId} className="space-y-2 p-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <Avatar name={r.playerName} photoUrl={photoOf(r)} size={24} className={TONE} />
                  <span className="font-medium">{r.whoText}</span>
                  {r.ageText && !isTournament && <span className="text-muted-foreground"> · {r.ageText}</span>}
                  <span className="text-muted-foreground"> · {r.ratings.length ? r.ratings.map(ratingLabel).join(', ') : r.tier ? TIER_LABELS[r.tier] : 'no level'}</span>
                </div>
                {isTournament ? (
                  <div className="flex flex-col items-end gap-1">
                    <div className="flex flex-wrap justify-end gap-1">
                      <Badge variant="muted">{r.statusLabel}</Badge>
                      {r.paymentText && <Badge variant={r.owedCents ? 'warning' : r.closed ? 'muted' : 'success'}>{r.paymentText}</Badge>}
                      {r.noPhotos && <Badge variant="error">{r.junior ? EVENT_COPY.noPhotosJunior : EVENT_COPY.noPhotos}</Badge>}
                    </div>
                    {typeof r.age === 'number'
                      ? <span className="tabular-nums">{r.age}</span>
                      : <span className="text-xs text-muted-foreground">{EVENT_COPY.tournamentAgeNone}</span>}
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-1">
                    <Badge variant="muted">{r.statusLabel}</Badge>
                    {r.paymentText && <Badge variant={r.owedCents ? 'warning' : r.closed ? 'muted' : 'success'}>{r.paymentText}</Badge>}
                    {r.noPhotos && <Badge variant="error">{r.junior ? EVENT_COPY.noPhotosJunior : EVENT_COPY.noPhotos}</Badge>}
                  </div>
                )}
              </div>
              <div className="text-xs text-muted-foreground">{signupDaysLabel((r as RegistrationRowView & { dayLabels?: string[] }).dayLabels, optionDays?.[r.optionId], r.optionLabel)}{r.seed ? ` · seed ${r.seed}` : ''}{r.partnerName ? <span> · partner <span className="inline-flex items-center gap-1 align-middle"><Avatar name={r.partnerName} photoUrl={partnerPhotoOf(r)} size={24} className={TONE} />{r.partnerName}</span></span> : r.lookingForPartner ? ' · looking for a partner' : ''}{r.waiver ? ` · ${EVENT_COPY.waiverSigned}` : ''}</div>
              <SentClaimLine claim={r.sentClaim} timeZone={timeZone} />
              {r.refundSent && <span className="text-xs text-muted-foreground">{r.refundSent.text}</span>}
              {r.refundDirect && <span className="flex items-center gap-2 text-xs font-medium text-amber-700">{PAY_COPY.claimRefundDirect.replace('{amount}', formatMoney(r.refundDirect.amountCents))} ({PAY_METHOD_LABELS[r.refundDirect.method]}){r.actions.refundSent && <RefundSentButton confirm={r.refundDirect.confirm} target={{ registrationId: r.registrationId }} />}</span>}
              <div className="flex flex-wrap gap-2">
                {r.actions.message && <StartThreadButton target={{ registrationId: r.registrationId }} label="Message family" variant="ghost" />}
                {r.actions.admit && r.admitLabel && <Button size="sm" variant="outline" disabled={admit.pending} onClick={async () => { if (await ask(r.admitConfirm ?? r.admitLabel!)) void act(admit.run({ path: { registrationId: r.registrationId } }).then((x) => { if (x) toast.success(x.message); return x })) }}>{r.admitLabel}</Button>}
                {r.actions.markPaid && r.markPaidConfirm && <MarkPaidButton target={{ registrationId: r.registrationId }} confirm={r.markPaidConfirm} methods={r.markPaidMethods} preferred={r.markPaidMethod} label={r.markPaidLabel} seenCents={r.gotItCents} />}
                {r.paidFix && <FixPaidButton fix={r.paidFix} />}
                {(r.actions.remind || r.remindedText) && (
                  <Button size="sm" variant="outline" disabled={!r.actions.remind} onClick={() => act(remind.run({ body: { registrationId: r.registrationId } }))}>{r.actions.remind ? PAYMENT_REMINDER_COPY.sendReminder : r.remindedText ?? PAYMENT_REMINDER_COPY.remindedToday}</Button>
                )}
                {r.actions.waive && <Button size="sm" variant="ghost" onClick={() => act(waive.run({ path: { registrationId: r.registrationId } }))}>Don’t charge</Button>}
                {r.actions.move && (
                  <Button size="sm" variant="ghost" onClick={async () => {
                    try { setMoving({ id: r.registrationId, picked: null, ...(await send(listRegistrationMoveTargets, { path: { registrationId: r.registrationId } })) }) } catch (e) { toast.error(e instanceof Error ? e.message : 'Could not load.') }
                  }}>{`Move to another ${optionNoun}`}</Button>
                )}
                {r.actions.pair && <Button size="sm" variant="outline" onClick={() => setPairing(pairing === r.registrationId ? null : r.registrationId)}>Pair</Button>}
                {r.actions.unpair && <Button size="sm" variant="ghost" onClick={() => act(unpair.run({ path: { registrationId: r.registrationId } }))}>Unpair</Button>}
                {r.actions.withdraw && !r.actions.remove && <Button size="sm" variant="ghost" onClick={async () => {
                  if (isCamp) { setTakingOff(takingOff === r.registrationId ? null : r.registrationId); return }
                  if (await ask(`Remove ${r.playerName}? The organizer handles any refund.`)) void act(withdraw.run({ path: { registrationId: r.registrationId }, body: { reason: null } }))
                }}>Remove</Button>}
                {r.actions.remove && (
                  <Button size="sm" variant="ghost" onClick={async () => {
                    if (isCamp && r.status !== 'invited') { setTakingOff(takingOff === r.registrationId ? null : r.registrationId); return }
                    if (r.refundOptions) setRemoving(removing === r.registrationId ? null : r.registrationId)
                    else if (await ask(`Remove ${r.playerName}? Nothing was paid, so there’s nothing to refund.${r.freedText ? ` ${r.freedText}` : ''}`)) void act(remove.run({ path: { registrationId: r.registrationId }, body: { refund: 'none' } }).then((x) => { if (x) toast.success(x.message); return x }))
                  }}>Remove</Button>
                )}
              </div>
              {isCamp && takingOff === r.registrationId && (
                <TakeoffFlow registrationId={r.registrationId} playerFirst={firstName(r.playerName)} bookerFirst={firstName(r.bookerName) || r.bookerName}
                  campTitle={campTitle} timeZone={timeZone} entryDayId={dayId} siblings={rows.filter((x) => x.registrationId !== r.registrationId && !x.closed && x.bookerName === r.bookerName).map((x) => firstName(x.playerName))}
                  onClose={() => setTakingOff(null)} />
              )}
              {removing === r.registrationId && r.refundOptions && (
                <div className="flex flex-wrap gap-2 rounded-lg bg-gray-50 p-2">
                  <p className="w-full text-sm">Remove {r.playerName}?{r.freedText ? ` ${r.freedText}` : ''}</p>
                  {(['full', 'policy', 'none'] as const).filter((k) => r.refundOptions![k]).map((k) => (
                    <Button key={k} size="sm" variant="outline" disabled={remove.pending}
                      onClick={async () => { const x = await remove.run({ path: { registrationId: r.registrationId }, body: { refund: k } }); if (x) { toast.success(x.message); setRemoving(null); router.refresh() } }}>{r.refundOptions![k]}</Button>
                  ))}
                  <Button size="sm" variant="ghost" onClick={() => setRemoving(null)}>Close</Button>
                </div>
              )}
              {pairing === r.registrationId && (
                <div className="flex flex-wrap gap-2 rounded-lg bg-gray-50 p-2">
                  {rows.filter((x) => x.registrationId !== r.registrationId && x.optionId === r.optionId && x.actions.pair).map((x) => (
                    <Button key={x.registrationId} size="sm" variant="outline"
                      onClick={async () => { if (await pair.run({ path: { registrationId: r.registrationId }, body: { partnerRegistrationId: x.registrationId } })) { setPairing(null); router.refresh() } }}>
                      <Avatar name={x.playerName} photoUrl={photoOf(x)} size={20} className={TONE} /> With {x.playerName}{x.lookingForPartner ? ' (looking)' : ''}
                    </Button>
                  ))}
                  <Button size="sm" variant="ghost" onClick={() => setPairing(null)}>Close</Button>
                </div>
              )}
              {moving?.id === r.registrationId && (
                <div className="flex flex-wrap gap-2 rounded-lg bg-gray-50 p-2">
                  {moving.picked ? (
                    <div className="w-full space-y-2">
                      <p className="text-sm">{moving.picked.confirm}</p>
                      <div className="flex flex-wrap gap-2">
                        {(['full', 'policy', 'none'] as const).filter((k) => moving.picked!.refundOptions![k]).map((k) => (
                          <Button key={k} size="sm" variant="outline" disabled={move.pending} onClick={() => switchTo(r.registrationId, moving.picked!, k)}>{moving.picked!.refundOptions![k]}</Button>
                        ))}
                        <Button size="sm" variant="ghost" onClick={() => setMoving({ ...moving, picked: null })}>Back</Button>
                      </div>
                    </div>
                  ) : moving.targets.map((t) => (
                    <Button key={t.optionId} size="sm" variant="outline" disabled={!t.allowed || move.pending} title={t.message ?? undefined}
                      onClick={async () => {
                        if (t.refundChoice) setMoving({ ...moving, picked: t })
                        else if (await ask(t.confirm)) void switchTo(r.registrationId, t)
                      }}>
                      {t.label} · {formatMoney(t.priceCents)}{t.allowed ? '' : ` (${t.message})`}
                    </Button>
                  ))}
                  <Button size="sm" variant="ghost" onClick={() => setMoving(null)}>Close</Button>
                </div>
              )}
            </li>
  )
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {canMessage && topMessage && !isDraft && <StartThreadButton target={{ eventId }} label={EVENT_COPY.messageGroup} />}
        {canExport && !isDraft && (
          <Button size="sm" variant="outline" onClick={async () => {
            try {
              const { filename, csv } = await send(exportEventRegistrations, { path: { eventId } })
              const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
              Object.assign(document.createElement('a'), { href: url, download: filename }).click()
              URL.revokeObjectURL(url)
            } catch (e) { toast.error(e instanceof Error ? e.message : 'Could not download.') }
          }}>Download CSV</Button>
        )}
      </div>
      {rows.length === 0 ? <p className="text-sm text-muted-foreground">No sign-ups yet.</p> : (
        <details open>
          <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold">{EVENT_COPY.managePlayers}</summary>
          {ageHeader && <p className="pb-1 text-right text-xs text-muted-foreground">{ageHeader}</p>}
          <ul className="divide-y rounded-xl border">
            {rows.filter((r) => !r.closed).map(row)}
          </ul>
        </details>
      )}
      {rows.some((r) => r.closed) && (
        <div className="space-y-2">
          <h3 className="text-sm font-semibold text-muted-foreground">Cancelled</h3>
          {ageHeader && <p className="text-right text-xs text-muted-foreground">{ageHeader}</p>}
          <ul className="divide-y rounded-xl border">{rows.filter((r) => r.closed).map(row)}</ul>
        </div>
      )}
    </div>
  )
}

export function RemindAllButton({ targets }: { targets: string[] }) {
  const router = useRouter()
  const remind = useAction(remindToPay)
  const [done, setDone] = useState(false)
  if (done) return <span className="text-xs text-muted-foreground">Reminder sent</span>
  return (
    <button
      type="button"
      disabled={remind.pending || targets.length === 0}
      onClick={async () => {
        for (const registrationId of targets) {
          const sent = await remind.run({ body: { registrationId } })
          if (!sent) return
        }
        toast.success('Reminder sent')
        setDone(true)
        router.refresh()
      }}
      className="relative text-xs font-semibold text-[#335C4A] underline underline-offset-2 disabled:no-underline disabled:opacity-50 after:absolute after:inset-x-0 after:top-1/2 after:h-11 after:-translate-y-1/2 after:content-['']"
    >
      Remind
    </button>
  )
}

const CAMP_CANCEL_CHANGED_NOTICE = 'Something changed. Check the list again.'

type CampCancelSelection = { key: CancelReasonValue; note: string } | null

function previewQuestionOf(preview: CancelPreview): CoachCancelPreview | null {
  return preview.question ?? null
}

function campCancelBody(selection: CampCancelSelection, version: string): CancelReason {
  return selection
    ? { reason: selection.note || null, reasonKey: cancelReasonKeyOf(selection.key), note: selection.note || null, version }
    : { version }
}

export function campDayLabelOf(question: CoachCancelPreview, timeZone: string, shared: Set<string> = new Set()): string {
  const first = question.sessions[0]?.startsAt
  if (!first) return ''
  const base = new Date(first).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone })
  if (!shared.has(campDayKey(first, timeZone))) return base
  return `${base} at ${formatTime(first, timeZone).replace(':00 ', ' ')}`
}

const isFreshCampPreview = (value: unknown): value is CoachCancelPreview =>
  typeof value === 'object' && value !== null && 'version' in value && 'families' in value

export function CampDayCancelFlow({ eventId, dayId, label, title, timeZone, dayNumber, shared }: {
  eventId: string; dayId: string; label?: string; title: string; timeZone: string; dayNumber?: number | null; shared?: Set<string>
}) {
  const router = useRouter()
  const cancelDay = useAction(cancelEventDay)
  const [preview, setPreview] = useState<CoachCancelPreview | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  if (!preview) {
    return (
      <Button size="sm" variant="outline" disabled={busy || cancelDay.pending}
        onClick={async () => {
          setBusy(true)
          try {
            const answer = await send(previewCancelEventDay, { path: { eventId, dayId } })
            const question = previewQuestionOf(answer)
            if (!question) {
              if (!await ask(`Cancel${label ? ` ${label}` : ''}? ${answer.summary}`)) return
              const done = await cancelDay.run({ path: { eventId, dayId }, body: { reason: null } })
              if (done) { toast.success(done.summary); router.refresh() }
              return
            }
            setPreview(question)
          } catch (error) {
            toast.error(error instanceof Error ? error.message : 'Could not load.')
          } finally {
            setBusy(false)
          }
        }}>Cancel{label ? ` ${label}` : ''}</Button>
    )
  }
  const firstStart = preview.sessions[0]?.startsAt
  const timeLabel = firstStart ? formatTime(firstStart, timeZone).replace(':00 ', ' ') : undefined
  const model = cancelQuestionModel(cancelQuestionDataOf(preview, { scope: 'camp', title, dayLabel: campDayLabelOf(preview, timeZone, shared), dayNumber, timeLabel }))
  return (
    <CancelQuestion model={model} notice={notice} busy={busy} onKeep={() => { setPreview(null); setNotice(null) }}
      onConfirm={async (selection) => {
        setBusy(true)
        try {
          const result = await send(cancelEventDay, { path: { eventId, dayId }, body: campCancelBody(selection, preview.version) }, newId())
          toast.success(result.summary)
          router.refresh()
        } catch (error) {
          if (error instanceof ApiError && error.reason === 'version_changed' && isFreshCampPreview(error.details.preview)) {
            setPreview(error.details.preview)
            setNotice(CAMP_CANCEL_CHANGED_NOTICE)
          } else {
            toast.error(error instanceof Error ? error.message : 'Something went wrong.')
          }
        } finally {
          setBusy(false)
        }
      }} />
  )
}

export function CampAllCancelFlow({ eventId, noun, title }: {
  eventId: string; noun: string; title: string
}) {
  const router = useRouter()
  const cancelAll = useAction(cancelEvent)
  const [preview, setPreview] = useState<CoachCancelPreview | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  if (!preview) {
    return (
      <Button size="sm" variant="ghost" disabled={busy || cancelAll.pending}
        onClick={async () => {
          setBusy(true)
          try {
            const answer = await send(previewCancelEvent, { path: { eventId } })
            const question = previewQuestionOf(answer)
            if (!question) {
              if (!await ask(`Cancel the whole ${noun}? ${answer.summary}`)) return
              const done = await cancelAll.run({ path: { eventId }, body: { reason: null } })
              if (done) { toast.success(done.summary); router.refresh() }
              return
            }
            setPreview(question)
          } catch (error) {
            toast.error(error instanceof Error ? error.message : 'Could not load.')
          } finally {
            setBusy(false)
          }
        }}>{`Cancel the ${noun}`}</Button>
    )
  }
  const model = cancelQuestionModel(cancelQuestionDataOf(preview, { scope: 'camp', title, dayLabel: '' }))
  return (
    <CancelQuestion model={model} notice={notice} busy={busy} onKeep={() => { setPreview(null); setNotice(null) }}
      onConfirm={async (selection) => {
        setBusy(true)
        try {
          const result = await send(cancelEvent, { path: { eventId }, body: campCancelBody(selection, preview.version) }, newId())
          toast.success(result.summary)
          router.refresh()
        } catch (error) {
          if (error instanceof ApiError && error.reason === 'version_changed' && isFreshCampPreview(error.details.preview)) {
            setPreview(error.details.preview)
            setNotice(CAMP_CANCEL_CHANGED_NOTICE)
          } else {
            toast.error(error instanceof Error ? error.message : 'Something went wrong.')
          }
        } finally {
          setBusy(false)
        }
      }} />
  )
}

export function CancelControls({ eventId, days, noun, title, timeZone, selected, sharedDays }: {
  eventId: string; days: { id: string; label: string; n: number | null }[]; noun: string; title: string; timeZone: string
  selected?: { id: string; date: string; startsAt: string | Date; n?: number | null } | null; sharedDays?: Set<string>
}) {
  if (noun === 'camp' && selected) {
    return (
      <div className="space-y-3">
        <div className="flex flex-wrap gap-2">
          <CampDayCancelFlow eventId={eventId} dayId={selected.id} title={title} timeZone={timeZone} dayNumber={selected.n ?? null} shared={sharedDays} />
          <DayCancelFlow date={selected.date} dayLabel={formatDateTime(selected.startsAt, timeZone, { hour: undefined, minute: undefined })} timeZone={timeZone} />
          <CampAllCancelFlow eventId={eventId} noun={noun} title={title} />
        </div>
      </div>
    )
  }
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {days.map((d) => (
          <CampDayCancelFlow key={d.id} eventId={eventId} dayId={d.id} label={d.label} title={title} timeZone={timeZone} dayNumber={d.n} shared={sharedDays} />
        ))}
        <CampAllCancelFlow eventId={eventId} noun={noun} title={title} />
      </div>
    </div>
  )
}

export function AttendanceToggle({ registrationId, dayId, status }: { registrationId: string; dayId: string; status: 'present' | 'absent' | null }) {
  const router = useRouter()
  const mark = useAction(setEventAttendance)
  const set = async (next: 'present' | 'absent' | null) => { if (await mark.run({ path: { registrationId, dayId }, body: { status: next } })) router.refresh() }
  return (
    <div className="flex gap-1">
      <Button size="sm" variant={status === 'present' ? 'default' : 'outline'} disabled={mark.pending} onClick={() => set(status === 'present' ? null : 'present')}>Present</Button>
      <Button size="sm" variant={status === 'absent' ? 'default' : 'outline'} disabled={mark.pending} onClick={() => set(status === 'absent' ? null : 'absent')}>Absent</Button>
    </div>
  )
}

