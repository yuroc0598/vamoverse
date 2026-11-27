"use client"
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { TextField } from '@/components/ui/field'
import { StartThreadButton } from '@/components/start-thread-button'
import { call, useCommand } from '@/lib/client/api'
import { PAY_COPY, TIER_LABELS, formatMoney, paymentLabel, ratingLabel } from '@/lib/format'
import { LapsedClaimLine, SentClaimLine, markPaidPrompt } from '@/components/sent-claim'
import type { RegistrationRowView } from '@/server/modules/events/signups'

const STATUS: Record<string, string> = { confirmed: 'Signed up', held: 'Paying', offered: 'Spot offered', waitlisted: 'Waitlist', cancelled: 'Cancelled', withdrawn: 'Withdrawn' }
const PAID = new Set(['due', 'failed', 'paid', 'paid_external', 'refunded', 'waived'])

export function Signups({ eventId, rows, canExport, canMessage, timeZone }: { eventId: string; rows: RegistrationRowView[]; canExport: boolean; canMessage: boolean; timeZone: string }) {
  const router = useRouter()
  const notReceived = useCommand('events.notReceived')
  const markPaid = useCommand('events.markPaid', { success: 'Marked paid' })
  const waive = useCommand('events.waive', { success: 'Waived' })
  const remind = useCommand('money.remind', { success: 'Reminder sent' })
  const remove = useCommand('events.removeRegistration', { success: 'Removed' })
  const withdraw = useCommand('events.withdraw', { success: 'Withdrawn' })
  const move = useCommand('events.moveRegistration', { success: 'Moved' })
  const pair = useCommand('events.pair', { success: 'Paired' })
  const unpair = useCommand('events.unpair', { success: 'Unpaired' })
  const [pairing, setPairing] = useState<string | null>(null)
  const [moving, setMoving] = useState<{ id: string; targets: { optionId: string; label: string; allowed: boolean; message: string | null }[] } | null>(null)
  const act = async (p: Promise<unknown>) => { if (await p) router.refresh() }
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {canMessage && <StartThreadButton target={{ eventId }} label="Message everyone" />}
        {canExport && (
          <Button size="sm" variant="outline" onClick={async () => {
            try {
              const { filename, csv } = await call('events.registrationsCsv', { eventId })
              const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
              Object.assign(document.createElement('a'), { href: url, download: filename }).click()
              URL.revokeObjectURL(url)
            } catch (e) { toast.error(e instanceof Error ? e.message : 'Could not download.') }
          }}>Download CSV</Button>
        )}
      </div>
      {rows.length === 0 ? <p className="text-sm text-muted-foreground">No sign-ups yet.</p> : (
        <ul className="divide-y rounded-xl border">
          {rows.map((r) => (
            <li key={r.registrationId} className="space-y-2 p-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-medium">{r.playerName}</span>
                  {r.age !== null && <span className="text-muted-foreground"> · {r.age}</span>}
                  <span className="text-muted-foreground"> · {r.ratings.length ? r.ratings.map(ratingLabel).join(', ') : r.tier ? TIER_LABELS[r.tier] : 'no level'}</span>
                  {r.junior && <span className="text-muted-foreground"> · parent {r.bookerName}</span>}
                </div>
                <div className="flex flex-wrap gap-1">
                  <Badge variant="muted">{STATUS[r.status] ?? r.status}</Badge>
                  {PAID.has(r.paymentStatus) && !(r.status === 'waitlisted' && r.paymentStatus === 'due') && <Badge variant={r.owedCents ? 'warning' : 'success'}>{paymentLabel(r.paymentStatus, r.payMethod)}{r.owedCents ? ` ${formatMoney(r.owedCents)}` : ''}</Badge>}
                  {r.noPhotos && <Badge variant="error">No photos</Badge>}
                </div>
              </div>
              <div className="text-xs text-muted-foreground">{r.optionLabel}{r.seed ? ` · seed ${r.seed}` : ''}{r.partnerName ? ` · partner ${r.partnerName}` : r.lookingForPartner ? ' · looking for a partner' : ''}{r.waiver ? ` · waiver v${r.waiver.version} signed by ${r.waiver.agreedByName}` : ''}</div>
              <SentClaimLine claim={r.sentClaim} timeZone={timeZone} />
              <LapsedClaimLine claim={r.lapsedClaim} />
              <div className="flex flex-wrap gap-2">
                {r.actions.message && <StartThreadButton target={{ registrationId: r.registrationId }} label="Message family" variant="ghost" />}
                {r.actions.markPaid && <Button size="sm" variant="outline" onClick={() => {
                  const prompt = markPaidPrompt(r.lapsedClaim, r.owedCents)
                  if (prompt && !window.confirm(prompt)) return
                  void act(markPaid.run({ registrationId: r.registrationId }))
                }}>{PAY_COPY.markPaidButton}</Button>}
                {r.actions.notReceived && (
                  <Button size="sm" variant="outline" disabled={notReceived.pending} onClick={() => {
                    if (!window.confirm(PAY_COPY.notReceivedConfirm.replace('{player}', r.playerName))) return
                    void act(notReceived.run({ registrationId: r.registrationId }).then((x) => { if (x) toast.success(PAY_COPY.notReceivedDone.replace('{player}', r.playerName)); return x }))
                  }}>{PAY_COPY.notReceivedButton}</Button>
                )}
                {r.owedCents > 0 && r.actions.markPaid && !r.sentClaim && (
                  <Button size="sm" variant="outline" disabled={!r.actions.remind} onClick={() => act(remind.run({ registrationId: r.registrationId }))}>{r.actions.remind ? 'Send reminder' : 'Reminded today'}</Button>
                )}
                {r.actions.waive && <Button size="sm" variant="ghost" onClick={() => act(waive.run({ registrationId: r.registrationId }))}>Waive</Button>}
                {r.actions.move && (
                  <Button size="sm" variant="ghost" onClick={async () => {
                    try { setMoving({ id: r.registrationId, ...(await call('events.moveTargets', { registrationId: r.registrationId })) }) } catch (e) { toast.error(e instanceof Error ? e.message : 'Could not load.') }
                  }}>Move</Button>
                )}
                {r.actions.pair && <Button size="sm" variant="outline" onClick={() => setPairing(pairing === r.registrationId ? null : r.registrationId)}>Pair</Button>}
                {r.actions.unpair && <Button size="sm" variant="ghost" onClick={() => act(unpair.run({ registrationId: r.registrationId }))}>Unpair</Button>}
                {r.actions.withdraw && <Button size="sm" variant="ghost" onClick={() => { if (window.confirm(`Withdraw ${r.playerName}? No refund.`)) void act(withdraw.run({ registrationId: r.registrationId, reason: null })) }}>Withdraw</Button>}
                {r.actions.remove && (
                  <Button size="sm" variant="ghost" onClick={() => {
                    const refund = window.prompt('Refund: type full, policy or none', 'policy') as 'full' | 'policy' | 'none' | null
                    if (refund && ['full', 'policy', 'none'].includes(refund)) void act(remove.run({ registrationId: r.registrationId, refund }))
                  }}>Remove</Button>
                )}
              </div>
              {pairing === r.registrationId && (
                <div className="flex flex-wrap gap-2 rounded-lg bg-gray-50 p-2">
                  {rows.filter((x) => x.registrationId !== r.registrationId && x.optionId === r.optionId && x.actions.pair).map((x) => (
                    <Button key={x.registrationId} size="sm" variant="outline"
                      onClick={async () => { if (await pair.run({ registrationId: r.registrationId, partnerRegistrationId: x.registrationId })) { setPairing(null); router.refresh() } }}>
                      With {x.playerName}{x.lookingForPartner ? ' (looking)' : ''}
                    </Button>
                  ))}
                  <Button size="sm" variant="ghost" onClick={() => setPairing(null)}>Close</Button>
                </div>
              )}
              {moving?.id === r.registrationId && (
                <div className="flex flex-wrap gap-2 rounded-lg bg-gray-50 p-2">
                  {moving.targets.map((t) => (
                    <Button key={t.optionId} size="sm" variant="outline" disabled={!t.allowed} title={t.message ?? undefined}
                      onClick={async () => { if (await move.run({ registrationId: r.registrationId, toOptionId: t.optionId })) { setMoving(null); router.refresh() } }}>
                      {t.label}{t.allowed ? '' : ` (${t.message})`}
                    </Button>
                  ))}
                  <Button size="sm" variant="ghost" onClick={() => setMoving(null)}>Close</Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export function CancelControls({ eventId, days }: { eventId: string; days: { id: string; label: string }[] }) {
  const router = useRouter()
  const cancelDay = useCommand('events.cancelDay', { success: 'Day cancelled; everyone was told' })
  const cancelAll = useCommand('events.cancel', { success: 'Event cancelled; everyone was told' })
  const [reason, setReason] = useState('')
  return (
    <div className="space-y-3">
      <TextField label="Reason (shared with everyone)" placeholder="Rain, illness…" value={reason} onChange={(e) => setReason(e.target.value)} />
      <div className="flex flex-wrap gap-2">
        {days.map((d) => (
          <Button key={d.id} size="sm" variant="outline" disabled={cancelDay.pending}
            onClick={async () => { if (window.confirm(`Cancel ${d.label}? Card payers get that day’s share back.`) && (await cancelDay.run({ eventId, dayId: d.id, reason: reason || null }))) router.refresh() }}>Cancel {d.label}</Button>
        ))}
        <Button size="sm" variant="ghost" disabled={cancelAll.pending}
          onClick={async () => { if (window.confirm('Cancel the whole event? Everyone is refunded in full.') && (await cancelAll.run({ eventId, reason: reason || null }))) router.refresh() }}>Cancel the event</Button>
      </div>
    </div>
  )
}

export function AttendanceToggle({ registrationId, dayId, status }: { registrationId: string; dayId: string; status: 'present' | 'absent' | null }) {
  const router = useRouter()
  const mark = useCommand('events.markAttendance')
  const set = async (next: 'present' | 'absent' | null) => { if (await mark.run({ registrationId, dayId, status: next })) router.refresh() }
  return (
    <div className="flex gap-1">
      <Button size="sm" variant={status === 'present' ? 'default' : 'outline'} disabled={mark.pending} onClick={() => set(status === 'present' ? null : 'present')}>Present</Button>
      <Button size="sm" variant={status === 'absent' ? 'default' : 'outline'} disabled={mark.pending} onClick={() => set(status === 'absent' ? null : 'absent')}>Absent</Button>
    </div>
  )
}

