import { formatMoney, PAY_METHOD_LABELS, TO_PAY_COPY } from '@/lib/format'
import { eventDateRange, optionDaysText } from '@/lib/events-format'
import { formatDateTime } from '@/lib/time'
import type { Db } from '../../db'
import { OWED_AMOUNT_SQL, OWED_SQL, PLAYER_OWES_SQL } from '../bookings/owed'
import { playersText } from './orders'
import { bookingPath } from '../bookings/links'
import { registrationPath } from '../events/links'
import { REG_OWED_SQL } from '../events/events'
import { unclaimedSql } from './direct'

interface ToPayItem {
  orderId: string | null
  dueText: string | null
  bookingId: string | null
  registrationId: string | null
  playerName: string
  title: string
  whenText: string
  amountCents: number
  amountText: string
  howText: string
  link: string
}

export interface ToPay { title: string; totalCents: number; count: number; items: ToPayItem[] }

const first = (name: string) => name.trim().split(/\s+/)[0] || name

export function payHowText(coach: string, method: string | null, failed = false): string {
  if (failed || method === 'card') return TO_PAY_COPY.byCard
  if (method === 'cash') return TO_PAY_COPY.cash.replace('{coach}', first(coach))
  if (method && method in PAY_METHOD_LABELS) return TO_PAY_COPY.by.replace('{coach}', first(coach)).replace('{method}', PAY_METHOD_LABELS[method as keyof typeof PAY_METHOD_LABELS])
  return TO_PAY_COPY.plain.replace('{coach}', first(coach))
}

export async function familyToPay(db: Db, userId: string): Promise<ToPay | null> {
  const lessons = await db.query<{ id: string; orderId: string | null; dueAt: Date; playerName: string; title: string; startsAt: Date; timezone: string; amountCents: number; method: string | null; status: string; coach: string }>(
    `SELECT b.id, b.order_id AS "orderId", s.starts_at - make_interval(hours => pr.cancel_window_hours) AS "dueAt", b.player_name AS "playerName", o.title, s.starts_at AS "startsAt", o.timezone, ${unclaimedSql('b', OWED_AMOUNT_SQL, PLAYER_OWES_SQL)} AS "amountCents",
       b.pay_method AS method, b.payment_status AS status, u.display_name AS coach
     FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id
     JOIN providers pr ON pr.id = b.provider_id JOIN users u ON u.id = pr.user_id LEFT JOIN players p ON p.id = b.player_id
     WHERE (b.booked_by_user_id = $1 OR p.guardian_user_id = $1) AND (${OWED_SQL}) AND ${PLAYER_OWES_SQL} ORDER BY s.starts_at`, [userId])
  const camps = await db.query<{ id: string; orderId: string | null; playerName: string; title: string; label: string; dates: string[]; amountCents: number; method: string | null; status: string; coach: string }>(
    `SELECT r.id, r.order_id AS "orderId", r.player_name AS "playerName", e.title, o.label,
       ARRAY(SELECT d.date::text FROM event_days d WHERE d.id = ANY(o.day_ids) AND d.status = 'scheduled' ORDER BY d.date) AS dates,
       ${unclaimedSql('r', 'COALESCE(r.balance_due_cents, r.price_cents)')} AS "amountCents", r.pay_method AS method, r.payment_status AS status, u.display_name AS coach
     FROM event_registrations r JOIN events e ON e.id = r.event_id JOIN event_options o ON o.id = r.option_id
     JOIN providers pr ON pr.id = e.creator_provider_id JOIN users u ON u.id = pr.user_id LEFT JOIN players p ON p.id = r.player_id
     WHERE (r.booked_by_user_id = $1 OR p.guardian_user_id = $1) AND ${REG_OWED_SQL} ORDER BY r.created_at, r.order_position, r.id`, [userId])
  const rows: ToPayItem[] = [
    ...lessons.filter((l) => l.amountCents > 0).map((l) => ({
      orderId: l.orderId, dueText: new Date(l.dueAt).getTime() > Date.now() ? TO_PAY_COPY.payBy.replace('{when}', formatDateTime(l.dueAt, l.timezone, { hour: undefined, minute: undefined })) : null,
      bookingId: l.id, registrationId: null, playerName: l.playerName, title: l.title, whenText: formatDateTime(l.startsAt, l.timezone),
      amountCents: l.amountCents, amountText: formatMoney(l.amountCents), howText: payHowText(l.coach, l.method, l.status === 'failed'), link: bookingPath(l.id),
    })),
    ...camps.filter((c) => c.amountCents > 0).map((c) => ({
      orderId: c.orderId, dueText: null, bookingId: null, registrationId: c.id, playerName: c.playerName, title: `${c.title} · ${c.label}`,
      whenText: c.dates.length ? eventDateRange(c.dates[0], c.dates.at(-1)!) : optionDaysText(c.dates, c.label),
      amountCents: c.amountCents, amountText: formatMoney(c.amountCents), howText: payHowText(c.coach, c.method, c.status === 'failed'), link: registrationPath(c.id),
    })),
  ]
  const items: ToPayItem[] = []
  const byOrder = new Map<string, { item: ToPayItem; names: string[] }>()
  for (const r of rows) {
    const together = r.orderId ? byOrder.get(r.orderId) : null
    if (!together) {
      const entry = { item: { ...r }, names: [r.playerName] }
      if (r.orderId) byOrder.set(r.orderId, entry)
      items.push(entry.item)
      continue
    }
    together.names.push(r.playerName)
    together.item.amountCents += r.amountCents
    together.item.amountText = formatMoney(together.item.amountCents)
    together.item.playerName = playersText(together.names)
  }
  if (!items.length) return null
  const totalCents = items.reduce((sum, i) => sum + i.amountCents, 0)
  return { title: TO_PAY_COPY.title.replace('{items}', `${items.length} ${items.length === 1 ? 'item' : 'items'}`).replace('{amount}', formatMoney(totalCents)), totalCents, count: items.length, items }
}
