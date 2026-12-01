import { formatMoney, PAY_METHOD_LABELS, TO_PAY_COPY } from '@/lib/format'
import { eventDateRange, optionDaysText } from '@/lib/events-format'
import { formatDateTime } from '@/lib/time'
import type { Db } from '../../db'
import { COACH_OWED_SQL, OWED_AMOUNT_SQL, PLAYER_OWES_SQL } from '../bookings/owed'
import { bookingPath } from '../bookings/links'
import { registrationPath } from '../events/links'
import { REG_OWED_SQL } from '../events/events'
import { unclaimedSql } from './direct'

interface ToPayItem {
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
  const lessons = await db.query<{ id: string; playerName: string; title: string; startsAt: Date; timezone: string; amountCents: number; method: string | null; status: string; coach: string }>(
    `SELECT b.id, b.player_name AS "playerName", o.title, s.starts_at AS "startsAt", o.timezone, ${unclaimedSql('b', OWED_AMOUNT_SQL, PLAYER_OWES_SQL)} AS "amountCents",
       b.pay_method AS method, b.payment_status AS status, u.display_name AS coach
     FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id
     JOIN providers pr ON pr.id = b.provider_id JOIN users u ON u.id = pr.user_id LEFT JOIN players p ON p.id = b.player_id
     WHERE (b.booked_by_user_id = $1 OR p.guardian_user_id = $1) AND ${COACH_OWED_SQL} AND ${PLAYER_OWES_SQL} ORDER BY s.starts_at`, [userId])
  const camps = await db.query<{ id: string; playerName: string; title: string; label: string; dates: string[]; amountCents: number; method: string | null; status: string; coach: string }>(
    `SELECT r.id, r.player_name AS "playerName", e.title, o.label,
       ARRAY(SELECT d.date::text FROM event_days d WHERE d.id = ANY(o.day_ids) AND d.status = 'scheduled' ORDER BY d.date) AS dates,
       ${unclaimedSql('r', 'COALESCE(r.balance_due_cents, r.price_cents)')} AS "amountCents", r.pay_method AS method, r.payment_status AS status, u.display_name AS coach
     FROM event_registrations r JOIN events e ON e.id = r.event_id JOIN event_options o ON o.id = r.option_id
     JOIN providers pr ON pr.id = e.creator_provider_id JOIN users u ON u.id = pr.user_id LEFT JOIN players p ON p.id = r.player_id
     WHERE (r.booked_by_user_id = $1 OR p.guardian_user_id = $1) AND ${REG_OWED_SQL} ORDER BY 1`, [userId])
  const items: ToPayItem[] = [
    ...lessons.filter((l) => l.amountCents > 0).map((l) => ({
      bookingId: l.id, registrationId: null, playerName: l.playerName, title: l.title, whenText: formatDateTime(l.startsAt, l.timezone),
      amountCents: l.amountCents, amountText: formatMoney(l.amountCents), howText: payHowText(l.coach, l.method, l.status === 'failed'), link: bookingPath(l.id),
    })),
    ...camps.filter((c) => c.amountCents > 0).map((c) => ({
      bookingId: null, registrationId: c.id, playerName: c.playerName, title: `${c.title} · ${c.label}`,
      whenText: c.dates.length ? eventDateRange(c.dates[0], c.dates.at(-1)!) : optionDaysText(c.dates, c.label),
      amountCents: c.amountCents, amountText: formatMoney(c.amountCents), howText: payHowText(c.coach, c.method, c.status === 'failed'), link: registrationPath(c.id),
    })),
  ]
  if (!items.length) return null
  const totalCents = items.reduce((sum, i) => sum + i.amountCents, 0)
  return { title: TO_PAY_COPY.title.replace('{items}', `${items.length} ${items.length === 1 ? 'item' : 'items'}`).replace('{amount}', formatMoney(totalCents)), totalCents, count: items.length, items }
}
