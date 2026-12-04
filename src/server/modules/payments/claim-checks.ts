import { CLAIMS_COPY, formatMoney, PAY_METHOD_LABELS } from '@/lib/format'
import { formatDateTime } from '@/lib/time'
import { maybeOne, type Db } from '../../db'
import { fail } from '../../errors'
import { newId } from '../../ids'
import { enqueue } from '../notifications/outbox'
import { bookingPath } from '../bookings/links'
import { registrationPath } from '../events/links'
import { claimKey, recordReceipt } from './receipts'

type Target = { bookingId?: string | null; registrationId?: string | null }

export async function openClaimCheck(t: Db, input: { providerId: string; target: Target; claimCents: number; method: string; claimedAt: Date | string; backCents: number; reason: string; feeCents?: number; kind?: 'closed' | 'no_show' }): Promise<void> {
  if (input.claimCents <= 0 || (input.method !== 'venmo' && input.method !== 'zelle')) return
  const col = input.target.bookingId ? 'booking_id' : 'registration_id'
  const open = await maybeOne<{ id: string }>(t, `SELECT id FROM claim_checks WHERE ${col} = $1 AND answered_at IS NULL FOR UPDATE`, [input.target.bookingId ?? input.target.registrationId])
  if (open) {
    await t.query(`UPDATE claim_checks SET back_cents = back_cents + $2, reason = $3 WHERE id = $1`, [open.id, Math.max(0, input.backCents), input.reason.slice(0, 200)])
    return
  }
  await t.query(
    `INSERT INTO claim_checks (id, provider_id, booking_id, registration_id, claim_cents, method, claimed_at, back_cents, fee_cents, kind, reason)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) ON CONFLICT DO NOTHING`,
    [newId('clc'), input.providerId, input.target.bookingId ?? null, input.target.registrationId ?? null, input.claimCents, input.method, input.claimedAt,
      Math.max(0, input.backCents), input.feeCents ?? 0, input.kind ?? 'closed', input.reason.slice(0, 200)])
}

interface CheckRow {
  id: string; providerId: string; bookingId: string | null; registrationId: string | null; claimCents: number; method: 'venmo' | 'zelle'; claimedAt: Date
  backCents: number; feeCents: number; kind: 'closed' | 'no_show'; reason: string; payerId: string; payerName: string; playerName: string; coachName: string
  title: string; startsAt: Date | null; timezone: string; sharedOrder: boolean
}

const CHECK_SELECT = `
  SELECT c.id, c.provider_id AS "providerId", c.booking_id AS "bookingId", c.registration_id AS "registrationId", c.claim_cents AS "claimCents", c.method,
    (EXISTS (SELECT 1 FROM bookings other WHERE other.order_id = b.order_id AND other.id <> b.id)
      OR EXISTS (SELECT 1 FROM event_registrations other WHERE other.order_id = r.order_id AND other.id <> r.id)) AS "sharedOrder",
    c.claimed_at AS "claimedAt", c.back_cents AS "backCents", c.fee_cents AS "feeCents", c.kind, c.reason,
    COALESCE(b.booked_by_user_id, r.booked_by_user_id) AS "payerId", pu.display_name AS "payerName", COALESCE(b.player_name, r.player_name) AS "playerName",
    cu.display_name AS "coachName", COALESCE(o.title, e.title) AS title, s.starts_at AS "startsAt", COALESCE(o.timezone, e.timezone) AS timezone
  FROM claim_checks c
  LEFT JOIN bookings b ON b.id = c.booking_id LEFT JOIN sessions s ON s.id = b.session_id LEFT JOIN offerings o ON o.id = b.offering_id
  LEFT JOIN event_registrations r ON r.id = c.registration_id LEFT JOIN events e ON e.id = r.event_id
  JOIN users pu ON pu.id = COALESCE(b.booked_by_user_id, r.booked_by_user_id)
  JOIN providers pr ON pr.id = c.provider_id JOIN users cu ON cu.id = pr.user_id`

const first = (name: string) => name.trim().split(/\s+/)[0] || name

function whatText(c: CheckRow): string {
  const kid = first(c.playerName)
  if (c.startsAt && c.playerName === c.payerName) return CLAIMS_COPY.forOwnLesson.replace('{date}', formatDateTime(c.startsAt, c.timezone, { hour: undefined, minute: undefined }))
  if (c.startsAt) return CLAIMS_COPY.forLesson.replace('{kid}', kid).replace('{date}', formatDateTime(c.startsAt, c.timezone, { hour: undefined, minute: undefined }))
  return CLAIMS_COPY.forEvent.replace('{kid}', kid).replace('{title}', c.title)
}

export interface ClaimCheckRow { id: string; bookingId: string | null; registrationId: string | null; sharedOrder?: boolean; text: string; yesLabel: string; noLabel: string }

export async function openClaimChecks(db: Db, providerId: string): Promise<ClaimCheckRow[]> {
  const rows = await db.query<CheckRow>(`${CHECK_SELECT} WHERE c.provider_id = $1 AND c.answered_at IS NULL ORDER BY c.created_at`, [providerId])
  return rows.map((c) => ({
    id: c.id, bookingId: c.bookingId, registrationId: c.registrationId, sharedOrder: c.sharedOrder, yesLabel: CLAIMS_COPY.yes, noLabel: CLAIMS_COPY.no,
    text: CLAIMS_COPY.question.replace('{payer}', first(c.payerName)).replace('{amount}', formatMoney(c.claimCents)).replace('{method}', PAY_METHOD_LABELS[c.method]).replace('{what}', whatText(c)),
  }))
}

export async function answerClaimCheck(t: Db, providerId: string, checkId: string, got: boolean): Promise<{ message: string }> {
  const c = await maybeOne<CheckRow>(t, `${CHECK_SELECT} WHERE c.id = $1 AND c.provider_id = $2 FOR UPDATE OF c`, [checkId, providerId])
  if (!c) throw fail.notFound('Check')
  if (await maybeOne(t, `SELECT 1 FROM claim_checks WHERE id = $1 AND answered_at IS NOT NULL`, [checkId])) return { message: CLAIMS_COPY.alreadyAnswered }
  const target = c.bookingId ? { bookingId: c.bookingId } : { registrationId: c.registrationId! }
  await t.query(`UPDATE claim_checks SET got = $2, answered_at = now() WHERE id = $1`, [checkId, got])
  const link = c.bookingId ? bookingPath(c.bookingId) : registrationPath(c.registrationId!)
  if (got) {
    await recordReceipt(t, { providerId, target, amountCents: c.claimCents, method: c.method, at: c.claimedAt, claimKey: claimKey(target, c.claimedAt) })
    if (c.backCents > 0) {
      const col = c.bookingId ? 'booking_id' : 'registration_id'
      await t.query(`INSERT INTO refunds_due (id, provider_id, ${col}, amount_cents, method, reason, from_claim) VALUES ($1, $2, $3, $4, $5, $6, true)`,
        [newId('rfd'), providerId, c.bookingId ?? c.registrationId, c.backCents, c.method, c.reason])
    }
    await enqueue(t, { userId: c.payerId, kind: 'payment.received', title: CLAIMS_COPY.gotTitle.replace('{title}', c.title),
      body: (c.backCents <= 0 ? CLAIMS_COPY.gotFamilyKept : c.backCents >= c.claimCents ? CLAIMS_COPY.gotFamilyAll : CLAIMS_COPY.gotFamilyBack).replace('{coach}', first(c.coachName)).replace('{amount}', formatMoney(c.claimCents)).replace('{back}', formatMoney(c.backCents)).replace('{how}', `by ${PAY_METHOD_LABELS[c.method]}`),
      link, dedupeKey: `claim_check:${checkId}` })
    return { message: c.backCents > 0 ? CLAIMS_COPY.gotSendBack.replace('{payer}', first(c.payerName)).replace('{amount}', formatMoney(c.backCents)).replace('{method}', PAY_METHOD_LABELS[c.method]) : CLAIMS_COPY.gotKept }
  }
  if (c.kind === 'no_show' && c.bookingId) {
    await t.query(`UPDATE bookings SET payment_status = $2, balance_due_cents = $3, paid_external_at = NULL, updated_at = now() WHERE id = $1`,
      [c.bookingId, c.feeCents > 0 ? 'due' : 'waived', c.feeCents > 0 ? c.feeCents : null])
  }
  await enqueue(t, { userId: c.payerId, kind: 'payment.not_received', title: CLAIMS_COPY.neverCameTitle.replace('{title}', c.title),
    body: CLAIMS_COPY.neverCameFamily.replaceAll('{coach}', first(c.coachName)).replace('{amount}', formatMoney(c.claimCents)), link, dedupeKey: `claim_check:${checkId}` })
  return { message: CLAIMS_COPY.noMessage.replace('{payer}', first(c.payerName)) }
}

export interface ClaimState { text: string; messageLabel: string | null; providerId: string }

export async function claimStateFor(db: Db, target: { bookingId: string } | { registrationId: string }): Promise<ClaimState | null> {
  const col = 'bookingId' in target ? 'booking_id' : 'registration_id'
  const c = await maybeOne<{ claimCents: number; backCents: number; method: 'venmo' | 'zelle'; got: boolean | null; answeredAt: Date | null; providerId: string; coach: string }>(db,
    `SELECT c.claim_cents AS "claimCents", c.back_cents AS "backCents", c.method, c.got, c.answered_at AS "answeredAt", c.provider_id AS "providerId", u.display_name AS coach
     FROM claim_checks c JOIN providers p ON p.id = c.provider_id JOIN users u ON u.id = p.user_id
     WHERE c.${col} = $1 ORDER BY c.created_at DESC LIMIT 1`, ['bookingId' in target ? target.bookingId : target.registrationId])
  if (!c) return null
  const coach = first(c.coach)
  const how = `by ${PAY_METHOD_LABELS[c.method]}`
  if (!c.answeredAt) {
    const text = c.backCents <= 0 ? CLAIMS_COPY.checkingKept : c.backCents >= c.claimCents ? CLAIMS_COPY.checking : CLAIMS_COPY.checkingPart
    return { text: text.replaceAll('{coach}', coach).replace('{amount}', formatMoney(c.claimCents)).replace('{back}', formatMoney(c.backCents)).replace('{how}', how), messageLabel: null, providerId: c.providerId }
  }
  if (c.got === false) {
    return { text: CLAIMS_COPY.neverCameFamily.replaceAll('{coach}', coach).replace('{amount}', formatMoney(c.claimCents)), messageLabel: CLAIMS_COPY.messageCoach.replace('{coach}', coach), providerId: c.providerId }
  }
  return null
}
