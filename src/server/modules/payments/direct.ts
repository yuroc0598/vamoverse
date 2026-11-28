import { formatMoney, PAY_METHOD_LABELS } from '@/lib/format'
import type { DirectMethod, PayMethod, SentMethod } from '@/lib/pay-methods'
import { formatDateTime } from '@/lib/time'
import { maybeOne, type Db } from '../../db'
import { fail } from '../../errors'

export interface SentClaim { method: SentMethod; at: Date; amountCents: number; backCents: number }

export interface HowToPay {
  method: DirectMethod | null
  amountCents: number
  amountText: string
  note: string
  payeeName: string
  venmo: { handle: string; appUrl: string; webUrl: string; qr: string | null } | null
  zelle: { qr: string; contact: string | null } | null
  cash: boolean
  sent: SentClaim | null
  notReceivedAt: Date | null
  canMarkSent: boolean
  payNow: boolean
}

export const CLEAR_CLAIM = `sent_method = NULL, sent_at = NULL, sent_cents = NULL, sent_back_cents = 0, not_received_at = NULL`
export const PAID_WITH_CLAIMED_METHOD = `pay_method = CASE WHEN pay_method IS DISTINCT FROM 'card' AND sent_method IS NOT NULL THEN sent_method ELSE pay_method END`

export interface ClaimColumns { sentMethod: SentMethod | null; sentAt: Date | null; sentCents: number | null; sentBackCents: number; notReceivedAt: Date | null }

export const claimColumns = (alias: string) =>
  `${alias}.sent_method AS "sentMethod", ${alias}.sent_at AS "sentAt", ${alias}.sent_cents AS "sentCents", ${alias}.sent_back_cents AS "sentBackCents", ${alias}.not_received_at AS "notReceivedAt"`

export function sentClaimOf(r: ClaimColumns): SentClaim | null {
  return r.sentMethod && r.sentAt ? { method: r.sentMethod, at: r.sentAt, amountCents: r.sentCents ?? 0, backCents: r.sentBackCents ?? 0 } : null
}

export const claimLeft = (claim: SentClaim): number => Math.max(0, claim.amountCents - claim.backCents)

export const unclaimed = (owedCents: number, claim: SentClaim | null): number => Math.max(0, owedCents - (claim ? claimLeft(claim) : 0))

export async function claimFor(db: Db, table: 'bookings' | 'event_registrations', id: string): Promise<ClaimColumns | null> {
  return maybeOne<ClaimColumns>(db, `SELECT ${claimColumns('x')} FROM ${table} x WHERE x.id = $1`, [id])
}

export async function clearClaimIfSettled(t: Db, table: 'bookings' | 'event_registrations', id: string, owedCents: number, onCleared?: (claim: SentClaim) => Promise<void>): Promise<void> {
  if (owedCents > 0) return
  const row = await claimFor(t, table, id)
  const claim = row && sentClaimOf(row)
  if (!claim) return
  await t.query(`UPDATE ${table} SET ${CLEAR_CLAIM} WHERE id = $1`, [id])
  if (onCleared) await onCleared(claim)
}

export function paidByCardTooText(playerName: string, claim: SentClaim): { title: string; body: string } {
  return {
    title: `Check for a double payment from ${playerName}`,
    body: `${playerName} paid by card. ${playerName} also said they sent ${formatMoney(claim.amountCents)} by ${PAY_METHOD_LABELS[claim.method]}. If it arrived, refund them directly.`,
  }
}

export function claimCoachText(playerName: string, claim: SentClaim, backCents: number, rule: 'policy' | 'none' = 'policy'): string {
  const said = ` ${playerName} said they sent ${formatMoney(claim.amountCents)} by ${PAY_METHOD_LABELS[claim.method]}`
  if (backCents >= claim.amountCents) return `${said}. Refund them directly.`
  if (backCents > 0) return `${said}. Refund them ${formatMoney(backCents)} directly.`
  return rule === 'none' ? `${said}; it’s yours to keep or return.` : `${said}. Under your cancellation policy it’s yours to keep.`
}

export function claimPreviewText(payeeName: string, claim: SentClaim, backCents: number): string {
  const said = `You said you sent ${formatMoney(claim.amountCents)}.`
  if (backCents <= 0) return `${said} Under the cancellation policy, it isn’t refunded.`
  return `${said} Under the cancellation policy, ${formatMoney(Math.min(backCents, claim.amountCents))} comes back from ${payeeName}.`
}

export function askBackText(payeeName: string, cents: number): string {
  return cents > 0 ? ` Ask ${payeeName} for your ${formatMoney(cents)} back.` : ''
}

export interface Payee { userId: string; name: string; venmoHandle: string | null; venmoQr: string | null; zelleQr: string | null; zelleContact: string | null }

export async function getPayee(db: Db, providerId: string): Promise<Payee> {
  const p = await maybeOne<Payee>(db,
    `SELECT u.id AS "userId", u.display_name AS name, pr.venmo_handle AS "venmoHandle", pr.venmo_qr AS "venmoQr", pr.zelle_qr AS "zelleQr", pr.zelle_contact AS "zelleContact"
     FROM providers pr JOIN users u ON u.id = pr.user_id WHERE pr.id = $1`, [providerId])
  if (!p) throw fail.notFound('Coach')
  return p
}

function directMethods(payee: Payee, accepted: readonly PayMethod[]): DirectMethod[] {
  const out: DirectMethod[] = []
  if (accepted.includes('venmo') && payee.venmoHandle) out.push('venmo')
  if (accepted.includes('zelle') && payee.zelleQr) out.push('zelle')
  if (accepted.includes('cash')) out.push('cash')
  return out
}

export function payNote(title: string, startsAt: Date | string, timeZone: string, playerName: string): string {
  const day = formatDateTime(startsAt, timeZone, { weekday: undefined, hour: undefined, minute: undefined })
  const first = playerName.trim().split(/\s+/)[0] ?? ''
  return `${title} ${day} – ${first}`.slice(0, 280)
}

export function howToPay(input: {
  payee: Payee; accepted: readonly PayMethod[]; chosen: PayMethod | null; amountCents: number; note: string; claim: ClaimColumns
}): HowToPay | null {
  const { payee, note, claim } = input
  const methods = directMethods(payee, input.accepted)
  if (!methods.length || input.amountCents <= 0) return null
  const sent = sentClaimOf(claim)
  const amountCents = unclaimed(input.amountCents, sent)
  const amountText = (amountCents / 100).toFixed(2)
  const q = `amount=${amountText}&note=${encodeURIComponent(note)}`
  const handle = payee.venmoHandle!
  return {
    method: input.chosen && input.chosen !== 'card' && methods.includes(input.chosen) ? input.chosen : null,
    amountCents, amountText, note, payeeName: payee.name,
    venmo: methods.includes('venmo')
      ? { handle, appUrl: `venmo://paycharge?txn=pay&recipients=${encodeURIComponent(handle)}&${q}`, webUrl: `https://venmo.com/${encodeURIComponent(handle)}?txn=pay&${q}`, qr: payee.venmoQr }
      : null,
    zelle: methods.includes('zelle') ? { qr: payee.zelleQr!, contact: payee.zelleContact } : null,
    cash: methods.includes('cash'),
    sent,
    notReceivedAt: sent ? null : claim.notReceivedAt,
    canMarkSent: !sent && (methods.includes('venmo') || methods.includes('zelle')),
    payNow: amountCents > 0,
  }
}

export function checkSentMethod(payee: Payee, accepted: readonly PayMethod[], method: SentMethod): void {
  if (!directMethods(payee, accepted).includes(method)) {
    throw fail.badRequest(`${payee.name} doesn’t take ${PAY_METHOD_LABELS[method]} for this.`, { reason: 'method_not_accepted', method })
  }
}

export function sentText(playerName: string, amountCents: number, method: SentMethod): string {
  return `${playerName} says they paid ${formatMoney(amountCents)} by ${PAY_METHOD_LABELS[method]}`
}

export function notReceivedText(payeeName: string): string {
  return `${payeeName} hasn’t received your payment yet`
}

export function notMarkedSent(): never {
  throw fail.conflict('They haven’t said they paid yet.', { reason: 'not_marked_sent' })
}
