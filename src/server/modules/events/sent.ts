import { formatMoney, ORDER_COPY, PAY_METHOD_LABELS } from '@/lib/format'
import type { SentMethod } from '@/lib/pay-methods'
import { formatDateTime } from '@/lib/time'
import { maybeOne, type Db } from '../../db'
import { playersText } from '../payments/orders'
import { fail } from '../../errors'
import { enqueue } from '../notifications/outbox'
import { checkSentMethod, getPayee, howToPay, notMarkedSent, notReceivedText, payNote, sentText, type HowToPay } from '../payments/direct'
import { eventSpan, getEventRow, type EventRow } from './events'
import { registrationPath } from './links'
import { markRefundSent, refundSentText, voidClaimRefunds } from '../payments/refunds-due'
import { getRegistration, registrationOwed, type RegistrationRow } from './registrations'

async function firstDay(db: Db, event: EventRow): Promise<Date> {
  return (await eventSpan(db, event.id))?.firstStartsAt ?? new Date()
}

export async function registrationHowToPay(db: Db, event: EventRow, reg: RegistrationRow, total?: number): Promise<HowToPay | null> {
  const owed = total ?? registrationOwed(reg)
  if (!owed) return null
  return howToPay({
    payee: await getPayee(db, event.creatorProviderId), accepted: event.methods, chosen: reg.payMethod, amountCents: owed,
    note: payNote(event.title, await firstDay(db, event), event.timezone, reg.playerName), claim: reg,
  })
}

async function lockOwed(t: Db, id: string): Promise<{ reg: RegistrationRow; event: EventRow; owed: number }> {
  const first = await getRegistration(t, id)
  if (!first) throw fail.notFound('Sign-up')
  const event = (await getEventRow(t, first.eventId, { forUpdate: true }))!
  const reg = (await getRegistration(t, id, { forUpdate: true }))!
  return { reg, event, owed: registrationOwed(reg) }
}

export async function markRegistrationSent(t: Db, id: string, method: SentMethod): Promise<void> {
  const { reg, event, owed } = await lockOwed(t, id)
  if (!owed) throw fail.conflict('This is already paid.', { reason: 'nothing_owed' })
  if (reg.sentAt) return
  const payee = await getPayee(t, event.creatorProviderId)
  checkSentMethod(payee, event.methods, method)
  const [{ sentAt }] = await t.query<{ sentAt: Date }>(
    `UPDATE event_registrations SET sent_method = $2, sent_at = now(), sent_cents = $3, not_received_at = NULL, updated_at = now() WHERE id = $1 RETURNING sent_at AS "sentAt"`,
    [id, method, owed])
  await enqueue(t, {
    userId: payee.userId, kind: 'payment.sent', title: sentText(reg.playerName, owed, method),
    body: `${event.title}. Check your ${PAY_METHOD_LABELS[method]} and mark it paid.`,
    link: `/events/${event.id}?tab=signups`, dedupeKey: `payment.sent:${id}:${new Date(sentAt).getTime()}`,
  })
}

export async function registrationNotReceived(t: Db, id: string, quiet = false): Promise<void> {
  const { reg, event, owed } = await lockOwed(t, id)
  if (!owed || !reg.sentAt) notMarkedSent()
  await voidClaimRefunds(t, { registrationId: id }, reg.sentAt)
  const [{ at }] = await t.query<{ at: Date }>(
    `UPDATE event_registrations SET sent_method = NULL, sent_at = NULL, sent_cents = NULL, sent_back_cents = 0, not_received_at = now(), updated_at = now() WHERE id = $1 RETURNING not_received_at AS at`, [id])
  if (quiet) return
  const when = formatDateTime(await firstDay(t, event), event.timezone, { hour: undefined, minute: undefined })
  await enqueue(t, {
    userId: reg.bookedByUserId, kind: 'payment.not_received', title: notReceivedText(event.creatorName),
    body: `${event.title} · ${when} · ${formatMoney(owed)}. Check that it went to ${event.creatorName}, or pay another way.`,
    link: registrationPath(id), dedupeKey: `payment.not_received:${id}:${new Date(at).getTime()}`,
  })
}

export async function registrationRefundSent(t: Db, id: string, byUserId: string, refundId?: string): Promise<boolean> {
  const { reg, event } = await lockOwed(t, id)
  const done = await markRefundSent(t, { registrationId: id }, byUserId, refundId)
  if (!done) return false
  await enqueue(t, {
    userId: reg.bookedByUserId, kind: 'payment.refund_sent', title: refundSentText(event.creatorName, done.amountCents, done.method),
    body: `${event.title} · ${reg.playerName}.`, link: registrationPath(id), dedupeKey: `payment.refund_sent:${done.ids.join(',')}`,
  })
  return true
}

export async function markRegistrationOrderSent(t: Db, orderId: string, method: SentMethod): Promise<void> {
  const ids = await t.query<{ id: string }>(`SELECT id FROM event_registrations WHERE order_id = $1 ORDER BY order_position, created_at, id`, [orderId])
  if (!ids.length) throw fail.notFound('Sign-up')
  const locked = []
  for (const { id } of ids) locked.push(await lockOwed(t, id))
  const owing = locked.filter((l) => l.owed > 0 && !l.reg.sentAt)
  if (!owing.length) {
    if (locked.some((l) => l.owed > 0)) return
    throw fail.conflict('This is already paid.', { reason: 'nothing_owed' })
  }
  const event = owing[0].event
  const payee = await getPayee(t, event.creatorProviderId)
  checkSentMethod(payee, event.methods, method)
  const [{ at }] = await t.query<{ at: Date }>(`SELECT clock_timestamp() AS at`)
  for (const o of owing) {
    await t.query(`UPDATE event_registrations SET sent_method = $2, sent_at = $4, sent_cents = $3, not_received_at = NULL, updated_at = now() WHERE id = $1`, [o.reg.id, method, o.owed, at])
  }
  const total = owing.reduce((n, o) => n + o.owed, 0)
  const payer = (await maybeOne<{ name: string }>(t, `SELECT display_name AS name FROM users WHERE id = $1`, [owing[0].reg.bookedByUserId]))?.name ?? ''
  await enqueue(t, {
    userId: payee.userId, kind: 'payment.sent',
    title: ORDER_COPY.sentTitle.replace('{payer}', payer).replace('{amount}', formatMoney(total)).replace('{method}', PAY_METHOD_LABELS[method]).replace('{players}', playersText(owing.map((o) => o.reg.playerName))),
    body: ORDER_COPY.sentBody.replace('{title}', event.title).replace('{method}', PAY_METHOD_LABELS[method]),
    link: `/events/${event.id}?tab=signups`, dedupeKey: `order.sent:${orderId}:${new Date(at).getTime()}`,
  })
}
