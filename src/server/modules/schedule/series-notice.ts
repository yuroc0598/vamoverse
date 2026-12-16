import { sendsBackText } from '../payments/direct'
import { formatMoney, type OfferingKind, kindNoun } from '@/lib/format'
import { formatDateTime } from '@/lib/time'
import type { Db } from '../../db'
import { bookingPath } from '../bookings/links'
import { OPEN_SQL } from '../bookings/status'
import { enqueue } from '../notifications/outbox'

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

export function daysText(weekdays: number[], plural: boolean): string {
  const names = weekdays.map((d) => `${DAY_NAMES[d]}${plural ? 's' : ''}`)
  return names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
}

export function clockText(time: string): string {
  const [h, m] = time.split(':').map(Number)
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h < 12 ? 'AM' : 'PM'}`
}

export const lessonsNoun = (kind: OfferingKind) => `${kindNoun(kind)}s`

export const whose = (who: { you: boolean; name: string }) => (who.you ? 'Your' : `${who.name}’s`)

export async function seriesFrom(t: Db, sessionIds: string[], timeZone: string): Promise<string | null> {
  const [first] = await t.query<{ startsAt: Date }>(`SELECT min(starts_at) AS "startsAt" FROM sessions WHERE id = ANY($1)`, [sessionIds])
  return first?.startsAt ? formatDateTime(first.startsAt, timeZone, { hour: undefined, minute: undefined }) : null
}

export async function notifySeries(t: Db, sessionIds: string[], kind: string, title: (who: { you: boolean; name: string; pending: boolean; count: number }) => string, body: string, tag: string, extra?: (userId: string) => Promise<string>): Promise<string[]> {
  if (!sessionIds.length) return []
  const bookers = await t.query<{ userId: string; bookingId: string; you: boolean; name: string; pending: boolean; count: number }>(
    `SELECT DISTINCT ON (b.booked_by_user_id) b.booked_by_user_id AS "userId", b.id AS "bookingId", (p.user_id = b.booked_by_user_id) AS you, b.player_name AS name,
       EXISTS (SELECT 1 FROM bookings x WHERE x.session_id = ANY($1) AND x.booked_by_user_id = b.booked_by_user_id AND x.status = 'invited') AS pending,
       (SELECT count(*)::int FROM bookings x WHERE x.session_id = ANY($1) AND x.booked_by_user_id = b.booked_by_user_id AND x.status IN ${OPEN_SQL}) AS count
     FROM bookings b JOIN sessions s ON s.id = b.session_id LEFT JOIN players p ON p.id = b.player_id
     WHERE b.session_id = ANY($1) AND b.status IN ${OPEN_SQL} ORDER BY b.booked_by_user_id, s.starts_at, b.id`, [sessionIds])
  for (const b of bookers) {
    // A coach who changes something back and forth must re-notify: the new
    // notice replaces the stale one instead of being dropped by the dedupe.
    await reNotice(t, { userId: b.userId, kind, title: title({ you: Boolean(b.you), name: b.name.trim().split(/\s+/)[0] || b.name, pending: b.pending, count: b.count }), body: [extra ? await extra(b.userId) : '', body].filter(Boolean).join(' '), link: bookingPath(b.bookingId), tag })
  }
  return bookers.map((b) => b.userId)
}

export interface Family { userId: string; bookingIds: string[]; you: boolean; name: string; providerName: string }

export async function familiesOf(t: Db, sessionIds: string[]): Promise<Family[]> {
  if (!sessionIds.length) return []
  const rows = await t.query<{ userId: string; bookingId: string; you: boolean; name: string; providerName: string }>(
    `SELECT b.booked_by_user_id AS "userId", b.id AS "bookingId", (p.user_id = b.booked_by_user_id) AS you, b.player_name AS name, u.display_name AS "providerName"
     FROM bookings b JOIN sessions s ON s.id = b.session_id LEFT JOIN players p ON p.id = b.player_id
     JOIN providers pr ON pr.id = b.provider_id JOIN users u ON u.id = pr.user_id
     WHERE b.session_id = ANY($1) AND b.status IN ${OPEN_SQL} ORDER BY s.starts_at, b.id`, [sessionIds])
  const byUser = new Map<string, Family>()
  for (const r of rows) {
    const f = byUser.get(r.userId) ?? { userId: r.userId, bookingIds: [], you: Boolean(r.you), name: r.name.trim().split(/\s+/)[0] || r.name, providerName: r.providerName }
    f.bookingIds.push(r.bookingId)
    byUser.set(r.userId, f)
  }
  return [...byUser.values()]
}

export async function moneyBackLine(t: Db, family: Family): Promise<string> {
  const [card] = await t.query<{ cents: number }>(
    `SELECT COALESCE(sum(refund_requested_cents + fee_refund_requested_cents), 0)::int AS cents FROM payments WHERE booking_id = ANY($1)`, [family.bookingIds])
  const [outside] = await t.query<{ cents: number; method: string | null }>(
    `SELECT COALESCE(sum(amount_cents), 0)::int AS cents, min(method) AS method FROM refunds_due WHERE booking_id = ANY($1) AND sent_at IS NULL`, [family.bookingIds])
  const parts = []
  if (card.cents > 0) parts.push(`${formatMoney(card.cents)} is being refunded to your card.`)
  if (outside.cents > 0) parts.push(sendsBackText(family.providerName, outside.cents, outside.method))
  return parts.join(' ')
}

export async function namesOf(t: Db, userIds: Iterable<string>): Promise<string[]> {
  const ids = [...new Set(userIds)]
  if (!ids.length) return []
  return (await t.query<{ name: string }>(`SELECT display_name AS name FROM users WHERE id = ANY($1) ORDER BY display_name, id`, [ids])).map((r) => r.name)
}

export async function notifyFamilies(t: Db, families: Family[], kind: string, title: (f: Family) => string, body: (f: Family) => Promise<string>, tag: string): Promise<void> {
  for (const f of families) {
    await reNotice(t, { userId: f.userId, kind, title: title(f), body: await body(f), link: bookingPath(f.bookingIds[0]), tag })
  }
}

async function reNotice(t: Db, n: { userId: string; kind: string; title: string; body: string; link: string; tag: string }): Promise<void> {
  const dedupeKey = `series:${n.tag}:${n.userId}`
  await t.query(`DELETE FROM notifications WHERE dedupe_key = $1`, [dedupeKey])
  await enqueue(t, { userId: n.userId, kind: n.kind, title: n.title, body: n.body, link: n.link, dedupeKey })
}
