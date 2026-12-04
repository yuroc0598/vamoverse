import { formatMoney, PAYMENT_REMINDER_COPY } from '@/lib/format'
import type { ProviderActor } from '../../commands/define'
import { maybeOne, type Db } from '../../db'
import { fail } from '../../errors'
import { newId } from '../../ids'
import { bookingPath } from '../bookings/links'
import { MANUAL_GAP_MS, remindedTodayError } from '../bookings/owed'
import { lockBookingOrder } from '../bookings/orders'
import { getEventRow } from '../events/events'
import { registrationPath } from '../events/links'
import { enqueue } from '../notifications/outbox'
import { pendingGroups } from './order-status'
import { getOrder, orderItems, playersText } from './orders'

export async function remindOrder(t: Db, actor: ProviderActor, orderId: string): Promise<{ remindedAt: Date; nextAllowedAt: Date }> {
  const order = await getOrder(t, orderId)
  if (!order || order.providerId !== actor.providerId) throw fail.notFound('Order')

  let scope: { bookingIds?: string[]; registrationIds?: string[] }
  if (order.kind === 'booking') {
    const { bookings } = await lockBookingOrder(t, orderId)
    scope = { bookingIds: bookings.map((b) => b.id) }
  } else {
    const [first] = await t.query<{ eventId: string }>(`SELECT event_id AS "eventId" FROM event_registrations WHERE order_id = $1 ORDER BY id LIMIT 1`, [orderId])
    if (!first) throw fail.notFound('Order')
    const event = await getEventRow(t, first.eventId, { forUpdate: true })
    if (event?.creatorProviderId !== actor.providerId) throw fail.notFound('Order')
    const items = await orderItems(t, order)
    await t.query(`SELECT id FROM event_registrations WHERE order_id = $1 ORDER BY id FOR UPDATE`, [orderId])
    scope = { registrationIds: items.map((item) => item.id) }
  }

  const { groups } = await pendingGroups(t, actor, scope, { early: true })
  const group = groups.find((g) => g.status.scope === 'order' && g.status.side === 'receive' && g.status.ref === orderId)
  if (!group) throw fail.conflict('There is no payment to remind this family about.', { reason: 'nothing_owed' })
  if (group.members.some((m) => m.early)) throw fail.conflict(PAYMENT_REMINDER_COPY.notYet, { reason: 'not_started' })
  if (!group.actions.some((a) => a.key === 'remind' && a.input.orderId === orderId)) {
    const recent = group.members.map((m) => m.lastRemindedAt).filter((at): at is Date => at !== null).sort((a, b) => +b - +a)[0]
    if (recent && Date.now() - +recent < MANUAL_GAP_MS) throw remindedTodayError(recent, group.members[0].timezone)
    throw fail.conflict('There is no payment to remind this family about.', { reason: 'nothing_owed' })
  }

  const lead = group.members[0]
  const coach = await maybeOne<{ name: string }>(t, `SELECT u.display_name AS name FROM providers pr JOIN users u ON u.id = pr.user_id WHERE pr.id = $1`, [actor.providerId])
  const reminderId = newId('prm')
  const col = lead.kind === 'booking' ? 'booking_id' : 'registration_id'
  const [{ sentAt }] = await t.query<{ sentAt: Date }>(
    `INSERT INTO payment_reminders (id, ${col}, kind, sent_by_user_id)
     SELECT id, member, 'manual', $3 FROM unnest($1::text[], $2::text[]) AS items(id, member)
     RETURNING sent_at AS "sentAt"`,
    [group.members.map((_, i) => i === 0 ? reminderId : newId('prm')), group.members.map((m) => m.id), actor.userId])
  await enqueue(t, {
    userId: order.payerUserId,
    kind: 'payment.reminder',
    title: PAYMENT_REMINDER_COPY.title.replace('{title}', lead.eventTitle ?? lead.title).replace('{date}', lead.whenText),
    body: `${playersText(group.members.map((m) => m.player))} · ${formatMoney(group.status.amountCents)}.${group.status.state === 'sent' ? ` ${PAYMENT_REMINDER_COPY.checkPayment.replace('{coach}', coach?.name ?? '')}` : ''}`,
    link: lead.kind === 'booking' ? bookingPath(lead.id) : registrationPath(lead.id),
    dedupeKey: `order.remind:${reminderId}`,
  })
  return { remindedAt: sentAt, nextAllowedAt: new Date(+sentAt + MANUAL_GAP_MS) }
}
