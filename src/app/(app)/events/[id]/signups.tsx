"use client"
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { TextField } from '@/components/ui/field'
import { StartThreadButton } from '@/components/start-thread-button'
import { Avatar } from '@/components/avatar'
import { send, useAction } from '@/lib/client/actions'
import {
  admitRegistration, cancelEvent, cancelEventDay, exportEventRegistrations, listRegistrationMoveTargets, moveRegistration,
  pairRegistration, previewCancelEvent, previewCancelEventDay, removeRegistration, remindToPay, setEventAttendance,
  unpairRegistration, waiveRegistrationFee, withdrawRegistration,
} from '@/api/sdk.gen'
import type { MoveTarget, RegistrationRowView } from '@/api/types.gen'
import { EVENT_COPY, PAY_COPY, PAYMENT_REMINDER_COPY, PAY_METHOD_LABELS, TIER_LABELS, formatMoney, ratingLabel } from '@/lib/format'
import { SentClaimLine } from '@/components/sent-claim'
import { FixPaidButton, MarkPaidButton, RefundSentButton } from '@/app/(app)/money/remind-button'
import { ask } from '@/lib/client/ask'


export function Signups({ eventId, rows, canExport, canMessage, timeZone, optionNoun }: {
  eventId: string; rows: RegistrationRowView[]; canExport: boolean; canMessage: boolean; timeZone: string; optionNoun: string }) {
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
                  {r.ageText && <span className="text-muted-foreground"> · {r.ageText}</span>}
                  <span className="text-muted-foreground"> · {r.ratings.length ? r.ratings.map(ratingLabel).join(', ') : r.tier ? TIER_LABELS[r.tier] : 'no level'}</span>
                </div>
                <div className="flex flex-wrap gap-1">
                  <Badge variant="muted">{r.statusLabel}</Badge>
                  {r.paymentText && <Badge variant={r.owedCents ? 'warning' : r.closed ? 'muted' : 'success'}>{r.paymentText}</Badge>}
                  {r.noPhotos && <Badge variant="error">{r.junior ? EVENT_COPY.noPhotosJunior : EVENT_COPY.noPhotos}</Badge>}
                </div>
              </div>
              <div className="text-xs text-muted-foreground">{r.optionLabel}{r.seed ? ` · seed ${r.seed}` : ''}{r.partnerName ? <span> · partner <span className="inline-flex items-center gap-1 align-middle"><Avatar name={r.partnerName} photoUrl={partnerPhotoOf(r)} size={24} className={TONE} />{r.partnerName}</span></span> : r.lookingForPartner ? ' · looking for a partner' : ''}{r.waiver ? ` · ${EVENT_COPY.waiverSigned}` : ''}</div>
              <SentClaimLine claim={r.sentClaim} timeZone={timeZone} />
              {r.refundSent && <span className="text-xs text-muted-foreground">{r.refundSent.text}</span>}
              {r.refundDirect && <span className="flex items-center gap-2 text-xs font-medium text-amber-700">{PAY_COPY.claimRefundDirect.replace('{amount}', formatMoney(r.refundDirect.amountCents))} ({PAY_METHOD_LABELS[r.refundDirect.method]}){r.actions.refundSent && <RefundSentButton confirm={r.refundDirect.confirm} target={{ registrationId: r.registrationId }} />}</span>}
              <div className="flex flex-wrap gap-2">
                {r.actions.message && <StartThreadButton target={{ registrationId: r.registrationId }} label="Message family" variant="ghost" />}
                {r.actions.admit && r.admitLabel && <Button size="sm" variant="outline" disabled={admit.pending} onClick={async () => { if (await ask(r.admitConfirm ?? r.admitLabel!)) void act(admit.run({ path: { registrationId: r.registrationId } }).then((x) => { if (x) toast.success(x.message); return x })) }}>{r.admitLabel}</Button>}
                {r.actions.markPaid && r.markPaidConfirm && <MarkPaidButton target={{ registrationId: r.registrationId }} confirm={r.markPaidConfirm} methods={r.markPaidMethods} preferred={r.markPaidMethod} label={r.markPaidLabel} />}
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
                {r.actions.withdraw && !r.actions.remove && <Button size="sm" variant="ghost" onClick={async () => { if (await ask(`Remove ${r.playerName}? The organizer handles any refund.`)) void act(withdraw.run({ path: { registrationId: r.registrationId }, body: { reason: null } })) }}>Remove</Button>}
                {r.actions.remove && (
                  <Button size="sm" variant="ghost" onClick={async () => {
                    if (r.refundOptions) setRemoving(removing === r.registrationId ? null : r.registrationId)
                    else if (await ask(`Remove ${r.playerName}? Nothing was paid, so there’s nothing to refund.${r.freedText ? ` ${r.freedText}` : ''}`)) void act(remove.run({ path: { registrationId: r.registrationId }, body: { refund: 'none' } }).then((x) => { if (x) toast.success(x.message); return x }))
                  }}>Remove</Button>
                )}
              </div>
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
        {canMessage && <StartThreadButton target={{ eventId }} label={EVENT_COPY.messageGroup} />}
        {canExport && (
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
          <ul className="divide-y rounded-xl border">
            {rows.filter((r) => !r.closed).map(row)}
          </ul>
        </details>
      )}
      {rows.some((r) => r.closed) && (
        <div className="space-y-2">
          <h3 className="text-sm font-semibold text-muted-foreground">Cancelled</h3>
          <ul className="divide-y rounded-xl border">{rows.filter((r) => r.closed).map(row)}</ul>
        </div>
      )}
    </div>
  )
}

export function CancelControls({ eventId, days, noun }: { eventId: string; days: { id: string; label: string }[]; noun: string }) {
  const router = useRouter()
  const cancelDay = useAction(cancelEventDay)
  const cancelAll = useAction(cancelEvent)
  const [reason, setReason] = useState('')
  return (
    <div className="space-y-3">
      <TextField label="Reason (shared with everyone)" placeholder="e.g. Rain" value={reason} onChange={(e) => setReason(e.target.value)} />
      <div className="flex flex-wrap gap-2">
        {days.map((d) => (
          <Button key={d.id} size="sm" variant="outline" disabled={cancelDay.pending}
            onClick={async () => {
              let preview: string
              try { preview = (await send(previewCancelEventDay, { path: { eventId, dayId: d.id } })).summary } catch (e) { toast.error(e instanceof Error ? e.message : 'Could not load.'); return }
              if (!await ask(`Cancel ${d.label}? ${preview}`)) return
              const done = await cancelDay.run({ path: { eventId, dayId: d.id }, body: { reason: reason || null } })
              if (done) { toast.success(done.summary); router.refresh() }
            }}>Cancel {d.label}</Button>
        ))}
        <Button size="sm" variant="ghost" disabled={cancelAll.pending}
          onClick={async () => {
            let preview: string
            try { preview = (await send(previewCancelEvent, { path: { eventId } })).summary } catch (e) { toast.error(e instanceof Error ? e.message : 'Could not load.'); return }
            if (!await ask(`Cancel the whole ${noun}? ${preview}`)) return
            const done = await cancelAll.run({ path: { eventId }, body: { reason: reason || null } })
            if (done) { toast.success(done.summary); router.refresh() }
          }}>{`Cancel the ${noun}`}</Button>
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

