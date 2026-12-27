import { CALENDAR_LIST_COPY as C, CALENDAR_NOUNS, type CalendarKind } from '@/lib/calendar-format'
import { formatMoney } from '@/lib/format'
import { spanText } from '../bookings/series-span'
import { addDays, formatDateTime, formatTime, todayIn, zonedParts, zonedToUtc } from '@/lib/time'
import { maybeOne, type Db } from '../../db'
import { businessNow, fixtureBusinessNow } from '../../business-clock'
import { fail } from '../../errors'
import type { Actor } from '../users/accounts'
import { shownMethodSql } from '../payments/direct'
import { groupStatusOf, pendingGroups } from '../payments/order-status'
import { loadEntries, timeRangeText } from './coach'
import type { SessionInvitee } from '../schedule/sessions'
import { isHittingOnly, playsAsSelf } from './scopes'
import { regDaysSql } from '../events/coverage'

export type ItemKind = keyof typeof CALENDAR_NOUNS
type Whose = { key: string; label: string; color: number }
type Chip = Whose | { key: 'all'; label: string; color: null } | (Whose & { photoUrl: string | null })

export interface ListItem {
  id: string
  kind: ItemKind
  startsAt: Date
  endsAt: Date
  timezone: string
  zoneNote: string | null
  date: string
  timeText: string
  title: string
  place: string | null
  who: string | null
  whose: Whose
  pay: { key: 'paid' | 'not_paid' | 'pay_at_court' | 'sent'; label: string } | null
  payTag: { kind: 'paid' | 'prepaid'; text: string } | null
  photoUrl: string | null
  // Build 72 (12): group session faces (viewer's own, up to 3) + total.
  whoPhotos?: string[]
  whoTotal?: number
  notPaid: string | null
  status: { key: string; label: string } | null
  alerts: string[]
  clash: string | null
  path: string
  link: { sessionId: string | null; eventId: string | null; dayId: string | null; bookingId: string | null; registrationId: string | null }
  // Build 72 (5): raw offering kind for the List type filter (Private needs
  // private vs semi_private, which `kind: 'lesson'` lumps together).
  kindDetail?: string | null
  // Build 72 (5): row price for the Paid-hitting filter (payTag is nulled).
  priceCents?: number | null
  invitees?: SessionInvitee[]
  isInvite?: boolean
  // Build 75 (1): pending series summary for grouped invited/pending
  // bookings (same offering + player, 2+ open rows); null otherwise.
  series?: SeriesInfo | null
}

export interface SeriesInfo {
  count: number
  startDate: string
  endDate: string
  label: string
  totalPriceCents: number
  priceText: string
  firstBookingId: string
  offeringId: string
}

// Show-later grows the window 21 days per tap inside the ±366 clamp
// (canShowLater caps growth there), so the span cap covers the horizon.
const MAX_SPAN = 366
const firstName = (name: string) => name.trim().split(/\s+/)[0] || name

export function validTimeZone(tz: string | null | undefined): string | null {
  if (!tz) return null
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz })
    return tz
  } catch {
    return null
  }
}

function zoneName(tz: string): string {
  const part = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'longGeneric' }).formatToParts(new Date()).find((p) => p.type === 'timeZoneName')
  return part?.value ?? tz
}

function shortRange(startsAt: Date, endsAt: Date, tz: string): string {
  const part = (t: string) => { const [h, m] = t.split(':').map(Number); return { h: h % 12 || 12, min: m ? `:${String(m).padStart(2, '0')}` : '', ap: h < 12 ? 'AM' : 'PM' } }
  const a = part(zonedParts(startsAt, tz).time)
  const b = part(zonedParts(endsAt, tz).time)
  return a.ap === b.ap ? `${a.h}${a.min}–${b.h}${b.min} ${b.ap}` : `${a.h}${a.min} ${a.ap}–${b.h}${b.min} ${b.ap}`
}

const clock = (at: Date, tz: string) => formatTime(at, tz).replace(/ /g, ' ').replace(':00 ', ' ')

const KIND_OF: Record<Exclude<CalendarKind, 'booking'>, ItemKind> = { lesson: 'lesson', group_lesson: 'group', hitting: 'hitting', camp: 'camp', tournament: 'tournament' }
const offeringKind = (k: string): ItemKind => (k === 'group' ? 'group' : k === 'hitting' ? 'hitting' : 'lesson')

async function whoseLookup(db: Db, actor: Actor): Promise<{ teach: Whose | null; me: Whose; kids: Map<string, Whose>; chips: Chip[] }> {
  const kids = await db.query<{ id: string; name: string; photo: string | null }>(`SELECT id, display_name AS name, avatar_url AS photo FROM players WHERE guardian_user_id = $1 AND removed_at IS NULL ORDER BY display_name, id`, [actor.userId])
  const plays = await playsAsSelf(db, actor.userId)
  const hittingOnly = actor.providerId ? await isHittingOnly(db, actor.providerId) : false
  const teach = actor.providerId ? { key: 'teach', label: hittingOnly ? C.paidHitting : C.teach, color: 0 } : null
  const me = { key: 'me', label: C.me, color: 1 }
  const kidMap = new Map(kids.map((k, i) => [k.id, { key: k.id, label: firstName(k.name), color: 2 + i }]))
  const photos = new Map(kids.map((k) => [k.id, k.photo]))
  const [self] = await db.query<{ photo: string | null }>(`SELECT avatar_url AS photo FROM users WHERE id = $1`, [actor.userId])
  const kinds: Chip[] = [...(teach ? [teach] : []), ...(plays ? [{ ...me, label: C.play, photoUrl: self?.photo ?? null }] : []), ...[...kidMap.values()].map((k) => ({ ...k, photoUrl: photos.get(k.key) ?? null }))]
  return { teach, me, kids: kidMap, chips: kinds.length > 1 ? [{ key: 'all' as const, label: C.all, color: null }, ...kinds] : [] }
}

function payTag(row: { price: number; paymentStatus: string; payMethod: string | null; cardTiming: string | null; status: string }): ListItem['pay'] {
  if (row.price <= 0 || row.status === 'held' || row.status === 'waitlisted' || row.status === 'requested') return null
  if (['paid', 'paid_external', 'credit', 'waived', 'refunded'].includes(row.paymentStatus)) return { key: 'paid', label: C.paid }
  if (row.payMethod === 'cash') return { key: 'pay_at_court', label: C.payAtCourt }
  if (row.payMethod === 'card' && row.cardTiming && row.cardTiming !== 'at_booking') return null
  return { key: 'not_paid', label: C.notPaid }
}

function statusOf(status: string, coach: string, until: Date | null, tz: string): ListItem['status'] {
  switch (status) {
    case 'invited': return { key: status, label: C.invited }
    case 'requested': return { key: status, label: C.requested.replace('{coach}', firstName(coach)) }
    case 'waitlisted': return { key: status, label: C.waitlisted }
    case 'offered': return { key: status, label: until ? C.offered.replace('{time}', clock(until, tz)) : C.waitlisted }
    case 'held': return { key: status, label: until ? C.held.replace('{time}', clock(until, tz)) : C.held.replace(' until {time}', '') }
    case 'attended': return { key: status, label: C.attended }
    case 'no_show': return { key: status, label: C.noShow }
    default: return null
  }
}

export async function calendarList(db: Db, actor: Actor, input: { from: string; to: string; timezone?: string | null }) {
  const viewTz = validTimeZone(input.timezone) ?? (await fallbackZone(db, actor))
  const rangeTz = viewTz ?? 'UTC'
  const today = todayIn(rangeTz, businessNow())
  const from = input.from < addDays(today, -366) ? addDays(today, -366) : input.from
  const to = input.to > addDays(today, 366) ? addDays(today, 366) : input.to
  const span = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1
  if (span < 1 || span > MAX_SPAN) throw fail.badRequest(C.rangeTooBig, { reason: 'range_invalid' })
  const start = zonedToUtc(from, '00:00', rangeTz)
  const end = zonedToUtc(addDays(to, 1), '00:00', rangeTz)
  const who = await whoseLookup(db, actor)
  const items: ListItem[] = []
  const place = (tz: string, at: Date, endsAt: Date) => {
    const shown = viewTz ?? tz
    const date = zonedParts(new Date(at), shown).date
    let zoneNote: string | null = null
    if (viewTz && viewTz !== tz) {
      zoneNote = `${shortRange(new Date(at), new Date(endsAt), tz)} ${zoneName(tz)}`
      if (zonedParts(new Date(at), tz).date !== date) zoneNote = `${formatDateTime(at, tz, { weekday: 'short', month: 'short', day: 'numeric' })} · ${zoneNote}`
    }
    return { timezone: tz, zoneNote, date, timeText: timeRangeText(at, endsAt, shown) }
  }

  if (actor.providerId && who.teach) {
    const tz = (await maybeOne<{ tz: string }>(db, `SELECT timezone AS tz FROM providers WHERE id = $1`, [actor.providerId]))!.tz
    for (const e of await loadEntries(db, actor.providerId, actor.userId, from, to, rangeTz)) {
      if (e.item.kind === 'booking') continue
      // Build 79 (79-1): unbooked 1-on-1 time (private/hitting, no seats, no
      // invites) is Availability, not agenda — it shows only as green
      // Available blocks on Day/Week. Group clinics/camps keep "0 of 8".
      // Sessions carrying invites still list (pending phone invites are not
      // bookings, but the family must see them).
      if (e.item.open && (e.offeringKind === 'private' || e.offeringKind === 'hitting') && !e.item.isInvite) continue
      const it = e.item
      items.push({
        id: it.id, kind: KIND_OF[it.kind as Exclude<CalendarKind, 'booking'>], startsAt: it.startsAt, endsAt: it.endsAt, ...place(tz, it.startsAt, it.endsAt),
        title: it.dayText ? C.campDay.replace('{title}', it.title).replace('{n}', it.dayText.replace(/^Day (\d+) of \d+$/, '$1')) : it.title,
        place: it.place, who: it.who, whose: who.teach, pay: null, payTag: it.payTag, photoUrl: it.photoUrl, notPaid: it.notPaid, status: it.cancelled ? { key: 'cancelled', label: C.cancelled } : it.statusLabel ? { key: 'late_cancelled', label: it.statusLabel } : null,
        alerts: it.alerts, clash: null, path: it.link.sessionId ? `/sessions/${it.link.sessionId}` : `/events/${it.link.eventId}`, link: it.link,
        invitees: it.invitees ?? [], isInvite: it.isInvite ?? false,
      })
    }
  }

  const bookings = await db.query<{ id: string; status: string; paymentStatus: string; payMethod: string | null; cardTiming: string | null; price: number; playerId: string | null; playerName: string; self: boolean; coachPhoto: string | null; holdUntil: Date | null; offerUntil: Date | null; kind: string; title: string; timezone: string; startsAt: Date; endsAt: Date; cancelled: boolean; place: string | null; coach: string; sessionId: string ; minePhoto: string | null; offeringId: string }>(
    `SELECT b.id, b.status, b.payment_status AS "paymentStatus", ${shownMethodSql('b')} AS "payMethod", b.card_timing AS "cardTiming", b.price_cents AS price, b.player_id AS "playerId", b.player_name AS "playerName",
       (p.user_id = $1 OR (b.player_id IS NULL AND b.booked_by_user_id = $1)) AS self, b.hold_expires_at AS "holdUntil", b.offer_expires_at AS "offerUntil",
       o.kind, o.title, o.timezone, s.starts_at AS "startsAt", s.ends_at AS "endsAt", s.status = 'cancelled' AS cancelled, COALESCE(c.name, o.location_name) AS place, u.display_name AS coach, u.avatar_url AS "coachPhoto",
       CASE WHEN p.user_id = $1 OR p.guardian_user_id = $1 OR (p.id IS NULL AND b.booked_by_user_id = $1)
         THEN COALESCE(p.avatar_url, (SELECT u2.avatar_url FROM users u2 WHERE u2.id = COALESCE(p.user_id, b.booked_by_user_id))) END AS "minePhoto", s.id AS "sessionId", o.id AS "offeringId"
     FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id JOIN providers pr ON pr.id = b.provider_id JOIN users u ON u.id = pr.user_id
     LEFT JOIN players p ON p.id = b.player_id LEFT JOIN courts c ON c.id = o.court_id
     WHERE (b.booked_by_user_id = $1 OR p.user_id = $1 OR p.guardian_user_id = $1) AND pr.user_id <> $1
       AND b.status IN ('confirmed','attended','no_show','invited','requested','waitlisted','offered','held') AND s.starts_at >= $2 AND s.starts_at < $3
     ORDER BY s.starts_at, b.created_at, b.id`, [actor.userId, start, end])
  const signups = await db.query<{ id: string; dayId: string; eventId: string; kind: string; title: string; timezone: string; startsAt: Date; endsAt: Date; place: string | null; status: string; paymentStatus: string; payMethod: string | null; price: number; playerId: string | null; playerName: string; self: boolean; coachPhoto: string | null; holdUntil: Date | null; offerUntil: Date | null; dayNumber: number; dayCount: number; coach: string | null ; minePhoto: string | null}>(
    `SELECT r.id, d.id AS "dayId", e.id AS "eventId", e.kind, e.title, e.timezone, d.starts_at AS "startsAt", d.ends_at AS "endsAt", COALESCE(c.name, e.location_name) AS place,
       r.status, r.payment_status AS "paymentStatus", ${shownMethodSql('r')} AS "payMethod", r.price_cents AS price, r.player_id AS "playerId", r.player_name AS "playerName",
       (p.user_id = $1 OR (r.player_id IS NULL AND r.booked_by_user_id = $1)) AS self, r.hold_expires_at AS "holdUntil", r.offer_expires_at AS "offerUntil",
       (SELECT count(*) FROM event_days d2 WHERE d2.event_id = e.id AND d2.status = 'scheduled' AND d2.starts_at <= d.starts_at)::int AS "dayNumber",
       (SELECT count(*) FROM event_days d2 WHERE d2.event_id = e.id AND d2.status = 'scheduled')::int AS "dayCount",
       (SELECT hu.display_name FROM event_hosts h JOIN users hu ON hu.id = h.user_id WHERE h.event_id = e.id AND h.role = 'creator' LIMIT 1) AS coach,
       (SELECT hu.avatar_url FROM event_hosts h JOIN users hu ON hu.id = h.user_id WHERE h.event_id = e.id AND h.role = 'creator' LIMIT 1) AS "coachPhoto",
       CASE WHEN p.user_id = $1 OR p.guardian_user_id = $1 OR (p.id IS NULL AND r.booked_by_user_id = $1)
         THEN COALESCE(p.avatar_url, (SELECT u2.avatar_url FROM users u2 WHERE u2.id = COALESCE(p.user_id, r.booked_by_user_id))) END AS "minePhoto"
     FROM event_registrations r JOIN event_options o ON o.id = r.option_id JOIN event_days d ON d.id = ANY(${regDaysSql('r', 'o')}) JOIN events e ON e.id = r.event_id
     LEFT JOIN players p ON p.id = r.player_id LEFT JOIN courts c ON c.id = e.court_id
     WHERE (r.booked_by_user_id = $1 OR p.user_id = $1 OR p.guardian_user_id = $1) AND r.status IN ('held','confirmed','waitlisted','offered')
       AND NOT EXISTS (SELECT 1 FROM event_hosts h WHERE h.event_id = e.id AND h.user_id = $1 AND h.status = 'accepted')
       AND d.status = 'scheduled' AND e.status IN ('published','completed') AND d.starts_at >= $2 AND d.starts_at < $3
     ORDER BY d.starts_at, r.created_at, r.id`, [actor.userId, start, end])
  const claims = (await pendingGroups(db, actor, { bookingIds: bookings.map((b) => b.id), registrationIds: [...new Set(signups.map((r) => r.id))] })).groups
  const payOf = (kind: 'booking' | 'registration', id: string, fallback: ListItem['pay']): ListItem['pay'] => {
    const status = groupStatusOf(claims, { kind, id }, 'pay')
    return status?.state === 'sent' ? { key: 'sent', label: status.label } : fallback
  }
  const groupSessionIds = [...new Set(bookings.filter((b) => b.kind === 'group').map((b) => b.sessionId))]
  const mateRows = groupSessionIds.length ? await db.query<{ sessionId: string; photo: string | null }>(
    `SELECT b.session_id AS "sessionId",
       COALESCE(p.avatar_url, (SELECT u2.avatar_url FROM users u2 WHERE u2.id = p.user_id)) AS photo
     FROM bookings b LEFT JOIN players p ON p.id = b.player_id
     WHERE b.session_id = ANY($2::text[]) AND b.status NOT IN ('cancelled','expired','declined')
       AND (p.user_id = $1 OR p.guardian_user_id = $1) AND COALESCE(p.avatar_url, (SELECT u2.avatar_url FROM users u2 WHERE u2.id = p.user_id)) IS NOT NULL
     ORDER BY b.created_at`, [actor.userId, groupSessionIds]) : []
  const mates = new Map<string, string[]>()
  for (const m of mateRows) {
    const list = mates.get(m.sessionId) ?? []
    if (m.photo && !list.includes(m.photo)) list.push(m.photo)
    mates.set(m.sessionId, list)
  }
  // Build 75 (1): group invited/pending bookings by offering + player. Only
  // groups of 2+ open rows get a series summary (rows arrive ordered by
  // session start, so the first member is the earliest session).
  const OPEN_SERIES = new Set(['invited', 'requested', 'waitlisted', 'offered', 'held'])
  // Same-year ranges never repeat the year (eventDateRange via spanText); a
  // Dec→Jan straddle within one season reads dateless too ("Dec 20 – Jan 17",
  // never "Dec 20, 2026 – Jan 17, 2027").
  const seriesRange = (startDate: string, endDate: string, range: string): string => {
    const [sy, sm, sd] = startDate.split('-').map(Number)
    const [ey, em, ed] = endDate.split('-').map(Number)
    if (!(ey === sy + 1 && sm === 12 && em === 1)) return range
    const fmt = (m: number, d: number) => new Date(Date.UTC(2024, m - 1, d)).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' })
    return `${fmt(sm, sd)} – ${fmt(em, ed)}`
  }
  const seriesByKey = new Map<string, SeriesInfo>()
  {
    const groups = new Map<string, typeof bookings>()
    for (const b of bookings) {
      if (!OPEN_SERIES.has(b.status)) continue
      const key = `${b.offeringId}|${b.playerId ?? ''}`
      groups.set(key, [...(groups.get(key) ?? []), b])
    }
    for (const [key, members] of groups) {
      if (members.length < 2) continue
      const tz = members[0].timezone
      const { days, range } = spanText(members.map((m) => ({ startsAt: m.startsAt })), tz)
      const startDate = zonedParts(new Date(members[0].startsAt), tz).date
      const endDate = zonedParts(new Date(members[members.length - 1].startsAt), tz).date
      const total = members.reduce((n, m) => n + m.price, 0)
      seriesByKey.set(key, {
        count: members.length,
        startDate,
        endDate,
        label: `${days} ${shortRange(new Date(members[0].startsAt), new Date(members[0].endsAt), tz)} · ${members.length} lessons · ${seriesRange(startDate, endDate, range)}`,
        totalPriceCents: total,
        priceText: total > 0 ? formatMoney(total) : 'Free',
        firstBookingId: members[0].id,
        offeringId: members[0].offeringId,
      })
    }
  }
  for (const b of bookings) {
    const whose = b.self ? who.me : who.kids.get(b.playerId ?? '') ?? who.me
    items.push({
      id: `booking:${b.id}`, kind: offeringKind(b.kind), kindDetail: b.kind, priceCents: b.price, startsAt: b.startsAt, endsAt: b.endsAt, ...place(b.timezone, b.startsAt, b.endsAt), title: b.title, place: b.place,
      who: whose.key === 'me' ? b.coach : C.kidWho.replace('{kid}', firstName(b.playerName)).replace('{coach}', b.coach), whose,
      pay: payOf('booking', b.id, payTag(b)), payTag: null, photoUrl: b.minePhoto ?? null, notPaid: null, status: b.cancelled ? { key: 'cancelled', label: C.cancelled } : statusOf(b.status, b.coach, b.status === 'held' ? b.holdUntil : b.offerUntil, viewTz ?? b.timezone),
      alerts: [], clash: null, path: `/b/${b.id}`, link: { sessionId: b.sessionId, eventId: null, dayId: null, bookingId: b.id, registrationId: null },
      invitees: [], isInvite: b.status === 'invited',
      series: OPEN_SERIES.has(b.status) ? (seriesByKey.get(`${b.offeringId}|${b.playerId ?? ''}`) ?? null) : null,
      whoPhotos: (mates.get(b.sessionId) ?? []).slice(0, 3), whoTotal: (mates.get(b.sessionId) ?? []).length,
    })
  }

  for (const r of signups) {
    const whose = r.self ? who.me : who.kids.get(r.playerId ?? '') ?? who.me
    const coach = r.coach ?? ''
    items.push({
      id: `signup:${r.id}:${r.dayId}`, kind: r.kind === 'match' ? 'tournament' : 'camp', priceCents: r.price, startsAt: r.startsAt, endsAt: r.endsAt, ...place(r.timezone, r.startsAt, r.endsAt),
      title: r.dayCount > 1 ? C.campDay.replace('{title}', r.title).replace('{n}', String(r.dayNumber)) : r.title, place: r.place,
      who: whose.key === 'me' ? coach : C.kidWho.replace('{kid}', firstName(r.playerName)).replace('{coach}', coach), whose,
      pay: payOf('registration', r.id, payTag({ ...r, cardTiming: 'at_booking' })), payTag: null, photoUrl: r.minePhoto ?? null, notPaid: null, status: statusOf(r.status, coach, r.status === 'held' ? r.holdUntil : r.offerUntil, viewTz ?? r.timezone),
      alerts: [], clash: null, path: `/r/${r.id}`, link: { sessionId: null, eventId: r.eventId, dayId: r.dayId, bookingId: null, registrationId: r.id },
      invitees: [], isInvite: false,
      whoPhotos: [], whoTotal: 0,
    })
  }

  items.sort((a, b) => new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime() || a.id.localeCompare(b.id))
  const live = items.filter((i) => i.status?.key !== 'cancelled')
  for (const item of live) {
    const together = (o: ListItem) => (o.link.sessionId !== null && o.link.sessionId === item.link.sessionId) || (o.link.dayId !== null && o.link.dayId === item.link.dayId)
    const other = live.find((o) => o !== item && !together(o) && new Date(o.startsAt) < new Date(item.endsAt) && new Date(item.startsAt) < new Date(o.endsAt))
    if (!other) continue
    const noun = CALENDAR_NOUNS[other.kind]
    const what = other.whose.key === 'me' || other.whose.key === 'teach' ? C.yourThing.replace('{noun}', noun) : C.kidThing.replace('{kid}', other.whose.label).replace('{noun}', noun)
    item.clash = C.clash.replace('{what}', what).replace('{time}', clock(other.startsAt, viewTz ?? other.timezone))
  }

  return { today, chips: who.chips, items, empty: items.length ? null : await emptyState(db, actor), nextDate: await nextDate(db, actor, end, rangeTz) }
}

export async function fallbackZone(db: Db, actor: Actor): Promise<string | null> {
  const row = await maybeOne<{ saved: string | null; coach: string | null; nearest: string | null }>(db,
    `SELECT (SELECT timezone FROM users WHERE id = $1) AS saved,
       (SELECT timezone FROM providers WHERE id = $2) AS coach,
       (SELECT tz FROM (
          SELECT o.timezone AS tz, s.starts_at AS at FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id LEFT JOIN players p ON p.id = b.player_id
          WHERE b.booked_by_user_id = $1 OR p.user_id = $1 OR p.guardian_user_id = $1
          UNION ALL
          SELECT e.timezone, d.starts_at FROM event_registrations r JOIN events e ON e.id = r.event_id JOIN event_days d ON d.event_id = e.id LEFT JOIN players p ON p.id = r.player_id
          WHERE r.booked_by_user_id = $1 OR p.user_id = $1 OR p.guardian_user_id = $1
        ) x ORDER BY abs(extract(epoch FROM at - COALESCE($3::timestamptz, now()))) LIMIT 1) AS nearest`, [actor.userId, actor.providerId, fixtureBusinessNow()])
  return validTimeZone(row?.saved) ?? validTimeZone(row?.coach) ?? validTimeZone(row?.nearest)
}

async function emptyState(db: Db, actor: Actor) {
  const any = await maybeOne(db,
    `SELECT 1 FROM bookings b LEFT JOIN players p ON p.id = b.player_id WHERE b.booked_by_user_id = $1 OR p.user_id = $1 OR p.guardian_user_id = $1
     UNION ALL SELECT 1 FROM event_registrations r LEFT JOIN players p ON p.id = r.player_id WHERE r.booked_by_user_id = $1 OR p.user_id = $1 OR p.guardian_user_id = $1
     UNION ALL SELECT 1 FROM offerings o WHERE o.provider_id = $2
     UNION ALL SELECT 1 FROM event_hosts h WHERE h.user_id = $1 AND h.status = 'accepted' LIMIT 1`, [actor.userId, actor.providerId])
  if (any) return null
  return actor.providerId
    ? { text: C.newCoach, action: { label: C.addFirst, path: '/offerings/new' } }
    : { text: C.nothingYet, action: { label: C.findCoach, path: '/find' } }
}

async function nextDate(db: Db, actor: Actor, after: Date, tz: string): Promise<string | null> {
  const row = await maybeOne<{ at: Date | null }>(db,
    `SELECT min(at) AS at FROM (
       SELECT min(s.starts_at) AS at FROM sessions s WHERE s.provider_id = $2 AND s.status = 'scheduled' AND s.starts_at >= $3
       UNION ALL SELECT min(d.starts_at) FROM event_days d JOIN event_hosts h ON h.event_id = d.event_id AND h.user_id = $1 AND h.status = 'accepted' WHERE d.status = 'scheduled' AND d.starts_at >= $3
       UNION ALL SELECT min(s.starts_at) FROM bookings b JOIN sessions s ON s.id = b.session_id LEFT JOIN players p ON p.id = b.player_id
         WHERE (b.booked_by_user_id = $1 OR p.user_id = $1 OR p.guardian_user_id = $1) AND b.status IN ('confirmed','invited','requested','waitlisted','offered','held') AND s.starts_at >= $3
       UNION ALL SELECT min(d.starts_at) FROM event_registrations r JOIN event_options o ON o.id = r.option_id JOIN event_days d ON d.id = ANY(${regDaysSql('r', 'o')}) LEFT JOIN players p ON p.id = r.player_id
         WHERE (r.booked_by_user_id = $1 OR p.user_id = $1 OR p.guardian_user_id = $1) AND r.status IN ('held','confirmed','waitlisted','offered') AND d.status = 'scheduled' AND d.starts_at >= $3
     ) x`, [actor.userId, actor.providerId, after])
  return row?.at ? zonedParts(new Date(row.at), tz).date : null
}
