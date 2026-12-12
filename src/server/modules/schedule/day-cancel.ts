import { DAY_CANCEL_COPY, formatMoney, nameList, PAY_METHOD_LABELS } from '@/lib/format'
import { addDays, formatDateTime, formatTime, zonedToUtc } from '@/lib/time'
import type { Db } from '../../db'
import { businessNow } from '../../business-clock'
import { fail } from '../../errors'
import { addEffects, cancelSession, noEffects, type Effects } from '../bookings/engine'
import { OPEN_STATUSES } from '../bookings/status'
import { requireEventRow } from '../events/events'
import { cancelEventDay, refuseSelectedDayCancellation } from '../events/registrations'
import { providerTimeZone } from '../providers/profile'
import { regDaysSql } from '../events/coverage'

export interface DayCancel {
  dayText: string
  lessons: number
  campDays: number
  told: number
  names: string[]
  items: { kind: 'lesson' | 'camp_day'; title: string; timeText: string; namesText: string; text: string }[]
  cardRefunds: { count: number; totalText: string }
  directRefunds: { name: string; method: string; amountText: string }[]
  text: string
  effects: Effects
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

function previewText(told: number, card: number, cardKind: 'full' | 'day' | 'mixed', direct: { method: string; payer: string }[]): string {
  const methods = [...new Set(direct.map((d) => PAY_METHOD_LABELS[d.method as keyof typeof PAY_METHOD_LABELS] ?? d.method))]
  return [
    told ? DAY_CANCEL_COPY.told.replace('{count}', count(told, 'family', 'families')) : DAY_CANCEL_COPY.noOneTold,
    card ? DAY_CANCEL_COPY[cardKind === 'full' ? 'cardFull' : cardKind === 'day' ? 'cardDay' : 'cardMixed'].replace('{count}', count(card, 'family', 'families')).replace('{get}', card === 1 ? 'gets' : 'get') : null,
    direct.length ? DAY_CANCEL_COPY.direct.replace('{count}', count(new Set(direct.map((d) => d.payer)).size, 'family', 'families')).replace('{methods}', nameList(methods)) : null,
  ].filter(Boolean).join(' ')
}

export function dayCancelDoneText(d: Pick<DayCancel, 'lessons' | 'campDays' | 'told'>): string {
  const what = [d.lessons ? count(d.lessons, 'lesson', 'lessons') : null, d.campDays ? count(d.campDays, 'camp day', 'camp days') : null].filter(Boolean).join(' and ')
  return DAY_CANCEL_COPY.done.replace('{what}', what).replace('{told}', d.told ? DAY_CANCEL_COPY.toldDone.replace('{count}', count(d.told, 'family', 'families')).replace('{was}', d.told === 1 ? 'was' : 'were') : '').trim()
}

export async function cancelDay(t: Db, providerId: string, userId: string, date: string, reason: string | null): Promise<DayCancel> {
  const timeZone = await providerTimeZone(t, providerId)
  const start = zonedToUtc(date, '00:00', timeZone)
  const end = zonedToUtc(addDays(date, 1), '00:00', timeZone)
  await t.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [providerId])
  const sessions = await t.query<{ id: string; title: string; startsAt: Date }>(
    `SELECT s.id, o.title, s.starts_at AS "startsAt" FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.provider_id = $1 AND s.status = 'scheduled' AND s.starts_at >= $2 AND s.starts_at < $3 AND s.starts_at > $4::timestamptz ORDER BY s.starts_at, s.created_at, s.id`,
    [providerId, start, end, businessNow()])
  const days = await t.query<{ id: string; eventId: string; title: string; startsAt: Date }>(
    `SELECT d.id, d.event_id AS "eventId", e.title, d.starts_at AS "startsAt" FROM event_days d JOIN events e ON e.id = d.event_id
     JOIN event_hosts h ON h.event_id = e.id AND h.user_id = $1 AND h.role = 'creator' AND h.status = 'accepted'
     WHERE e.status = 'published' AND d.status = 'scheduled' AND d.starts_at >= $2 AND d.starts_at < $3 AND d.starts_at > $4::timestamptz ORDER BY d.starts_at, d.id`,
    [userId, start, end, businessNow()])
  if (!sessions.length && !days.length) throw fail.badRequest(DAY_CANCEL_COPY.nothing, { reason: 'nothing_to_cancel' })
  const sessionIds = sessions.map((s) => s.id)
  const dayIds = days.map((d) => d.id)
  await refuseSelectedDayCancellation(t, dayIds)
  const people = await t.query<{ key: string; payer: string; name: string; bookingId: string | null; registrationId: string | null; sessionId: string | null; dayIds: string[] | null }>(
    `SELECT key, payer, name, "bookingId", "registrationId", "sessionId", "dayIds" FROM (
       SELECT COALESCE(b.player_id, b.id) AS key, b.booked_by_user_id AS payer, b.player_name AS name, b.id AS "bookingId", NULL AS "registrationId", b.session_id AS "sessionId", NULL::text[] AS "dayIds", s.starts_at AS at, b.created_at AS made
       FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.session_id = ANY($1) AND b.status = ANY($3)
       UNION ALL
       SELECT COALESCE(r.player_id, r.id), r.booked_by_user_id, r.player_name, NULL, r.id, NULL, ${regDaysSql('r', 'o')}, (SELECT min(d.starts_at) FROM event_days d WHERE d.id = ANY($2) AND d.id = ANY(${regDaysSql('r', 'o')})), r.created_at
       FROM event_registrations r JOIN event_options o ON o.id = r.option_id WHERE ${regDaysSql('r', 'o')} && $2::text[] AND r.status IN ('held','confirmed','offered') AND NOT (r.status = 'held' AND r.hold_expires_at < $4::timestamptz) AND NOT (r.status = 'offered' AND r.offer_expires_at < $4::timestamptz)
     ) p ORDER BY at, made, "bookingId", "registrationId"`, [sessionIds, dayIds, OPEN_STATUSES, businessNow()])
  const firstNames = (list: { name: string }[]) => [...new Set(list.map((p) => p.name.trim().split(/\s+/)[0]))]
  const item = (kind: 'lesson' | 'camp_day', title: string, at: Date, who: { name: string }[]) => {
    const timeText = formatTime(at, timeZone).replace(/\u202f/g, ' ')
    const namesText = who.length ? firstNames(who).join(', ') : DAY_CANCEL_COPY.noOne
    return { kind, title, timeText, namesText, text: `${title} ${timeText} · ${namesText}` }
  }
  const items = [
    ...sessions.map((x) => ({ at: x.startsAt, item: item('lesson', x.title, x.startsAt, people.filter((p) => p.sessionId === x.id)) })),
    ...days.map((d) => ({ at: d.startsAt, item: item('camp_day', d.title, d.startsAt, people.filter((p) => p.dayIds?.includes(d.id))) })),
  ].sort((a, z) => new Date(a.at).getTime() - new Date(z.at).getTime()).map((x) => x.item)
  const effects = noEffects()
  for (const id of sessionIds) addEffects(effects, (await cancelSession(t, providerId, id, reason ?? DAY_CANCEL_COPY.defaultReason, { announce: true })).effects)
  for (const d of days) addEffects(effects, (await cancelEventDay(t, await requireEventRow(t, d.eventId, { forUpdate: true }), d.id, reason)).effects)
  const bookingIds = people.flatMap((p) => (p.bookingId ? [p.bookingId] : []))
  const registrationIds = people.flatMap((p) => (p.registrationId ? [p.registrationId] : []))
  const card = await t.query<{ name: string; payer: string; cents: number; camp: boolean }>(
    `SELECT COALESCE(b.player_name, r.player_name) AS name, COALESCE(b.booked_by_user_id, r.booked_by_user_id) AS payer, (p.refund_requested_cents + p.fee_refund_requested_cents)::int AS cents, p.registration_id IS NOT NULL AS camp
     FROM payments p LEFT JOIN bookings b ON b.id = p.booking_id LEFT JOIN event_registrations r ON r.id = p.registration_id
     WHERE p.id = ANY($1) AND p.refund_requested_cents > 0`, [effects.refunds])
  const direct = await t.query<{ name: string; payer: string; method: string; cents: number }>(
    `SELECT COALESCE(b.player_name, r.player_name) AS name, COALESCE(b.booked_by_user_id, r.booked_by_user_id) AS payer, x.method, x.cents
     FROM (SELECT booking_id, registration_id, method, amount_cents AS cents, id FROM refunds_due WHERE provider_id = $1 AND created_at = now()
           UNION ALL
           SELECT booking_id, registration_id, method, back_cents, id FROM claim_checks WHERE provider_id = $1 AND created_at = now() AND back_cents > 0) x
     LEFT JOIN bookings b ON b.id = x.booking_id LEFT JOIN event_registrations r ON r.id = x.registration_id
     WHERE x.booking_id = ANY($2) OR x.registration_id = ANY($3) ORDER BY x.id`,
    [providerId, bookingIds, registrationIds])
  const told = new Set(people.map((p) => p.payer)).size
  const cardPeople = new Set(card.map((c) => c.payer)).size
  const cardKind = card.every((c) => !c.camp) ? 'full' : card.every((c) => c.camp) ? 'day' : 'mixed'
  return {
    dayText: formatDateTime(zonedToUtc(date, '12:00', timeZone), timeZone, { hour: undefined, minute: undefined }),
    lessons: sessions.length, campDays: days.length, told, names: [...new Set(people.map((p) => p.name))], items,
    cardRefunds: { count: cardPeople, totalText: formatMoney(card.reduce((n, c) => n + c.cents, 0)) },
    directRefunds: direct.map((d) => ({ name: d.name, method: d.method, amountText: formatMoney(d.cents) })),
    text: previewText(told, cardPeople, cardKind, direct),
    effects,
  }
}
