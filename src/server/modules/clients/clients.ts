import { paidFixes, type PaidFix, markPaidWays, type OutsideMethod } from '../payments/paid-fix'
import { z } from 'zod'
import { parseContacts, type ContactRow } from '@/lib/contacts'
import { appUrl } from '../../config'
import { maybeOne, type Db } from '../../db'
import { fail } from '../../errors'
import { personName, optionalText } from '../../schemas'
import { OPEN_SQL } from '../bookings/status'
import { businessNow } from '../../business-clock'
import { COACH_OWED_SQL, OWED_AMOUNT_SQL, PLAYER_OWES_SQL, UPCOMING_UNPAID_SQL } from '../bookings/owed'
import { unclaimedSql } from '../payments/direct'
import { REG_OPEN_SQL, REG_OWED_SQL } from '../events/events'
import { newId } from '../../ids'
import { isBlocked, requireNotBlocked, requirePairNotBlocked, providerUserId, pairBlockState, type PairBlockState } from './blocks'
import { reportV3Enabled } from '../app/commands'
import { postJoined } from '../messaging/system'
import { connectClient } from '../connections/connections'
import { normalizeEmail, normalizePhone, type Actor } from '../users/accounts'
import { COACH_PHOTO_SQL, requireManagedPlayer } from '../users/players'
import { formatPhone } from '@/lib/phone'
import { formatDateTime, formatSessionRange } from '@/lib/time'
import { eventDateRange, REGISTRATION_STATUS_LABELS } from '@/lib/events-format'
import { presentedKind, type OfferingKind } from '@/lib/format'
import { formatMoney, INVITE_COPY, MESSAGE_COPY, lessonWhat, studentComingUpTitle, markPaidConfirm, notPaidAmount, paymentLabel, ROSTER_STATUS_LABELS, STUDENT_COPY, upcomingText } from '@/lib/format'
import { whoText } from '../bookings/owed'
import { ratingText, type Level } from './people'
import { PICKER_GUARDIAN_SQL, PICKER_PROVIDER_SQL, PICKER_ROLE_SQL, pickerRatingNumbers, type PickerRoleLabel } from './picker-display'
import { regDaysSql } from '../events/coverage'
import { coachLessonHistory, type HistoryRow } from '../progress/lessons'

export interface Client {
  playerId: string
  playerName: string
  junior: boolean
  age: number | null
  contactUserId: string
  contactName: string
  contactUsername: string
  ratingText: string | null
  area: string | null
  ntrp: number | null
  utr: number | null
  familyKids: string[]
  roleLabel: PickerRoleLabel
  photoUrl: string | null
  status: 'active' | 'archived'
  source: string
  notes: string | null
  groups: { offeringId: string; title: string }[]
  kinds: ('private' | 'group' | 'camp' | 'hitting')[]
  upcoming: number
  upcomingText: string
  whoText: string
  lastSessionAt: Date | null
  lastEndedAt: Date | null
  nextSessionAt: Date | null
  owedCents: number
}

export const BOOKED_SQL = (provider: string, player: string) => `(
  EXISTS (SELECT 1 FROM bookings bk WHERE bk.provider_id = ${provider} AND bk.player_id = ${player} AND bk.status NOT IN ('held','invited','expired','declined','requested'))
  OR EXISTS (SELECT 1 FROM event_registrations er WHERE er.provider_id = ${provider} AND er.player_id = ${player} AND er.status NOT IN ('held','expired','declined')))`

export async function listClients(db: Db, providerId: string, opts: { search?: string; includeArchived?: boolean; playerId?: string; booked?: boolean } = {}): Promise<Client[]> {
  const now = businessNow()
  const rows = await db.query<Omit<Client, 'upcoming' | 'upcomingText' | 'whoText' | 'ratingText' | 'ntrp' | 'utr' | 'familyKids' | 'kinds'> & Level & { upcomingLessons: number; upcomingCamps: number; upcomingTournaments: number }>(
    `SELECT p.id AS "playerId", p.display_name AS "playerName", p.guardian_user_id IS NOT NULL AS junior,
       p.utr_singles AS "utrSingles", p.utr_doubles AS "utrDoubles", p.ntrp, p.wtn, p.utr_profile_id AS "utrProfileId", p.tier,
       ${COACH_PHOTO_SQL('c.provider_id', 'p')} AS "photoUrl",
       CASE WHEN p.birth_date IS NOT NULL THEN date_part('year', age(p.birth_date))::int END AS age,
       u.id AS "contactUserId", u.display_name AS "contactName", u.username AS "contactUsername", u.city AS area,
       ${PICKER_ROLE_SQL(PICKER_PROVIDER_SQL('u.id'), 'p.guardian_user_id IS NOT NULL', PICKER_GUARDIAN_SQL('u.id'), "'Player'")},
       CASE WHEN p.removed_at IS NULL THEN c.status ELSE 'archived' END AS status, c.source, c.notes,
       (SELECT count(*) FROM bookings b JOIN sessions s ON s.id = b.session_id
         WHERE b.player_id = p.id AND b.provider_id = c.provider_id AND s.starts_at > $6::timestamptz AND s.status = 'scheduled' AND b.status = 'confirmed')::int AS "upcomingLessons",
       (SELECT count(*) FILTER (WHERE e.kind = 'camp') FROM event_registrations r JOIN events e ON e.id = r.event_id
         WHERE r.player_id = p.id AND r.provider_id = c.provider_id AND e.status = 'published' AND r.status = 'confirmed'
           AND (SELECT max(d.ends_at) FROM event_days d WHERE d.event_id = e.id AND d.status = 'scheduled') > $6::timestamptz)::int AS "upcomingCamps",
       (SELECT count(*) FILTER (WHERE e.kind <> 'camp') FROM event_registrations r JOIN events e ON e.id = r.event_id
         WHERE r.player_id = p.id AND r.provider_id = c.provider_id AND e.status = 'published' AND r.status = 'confirmed'
           AND (SELECT max(d.ends_at) FROM event_days d WHERE d.event_id = e.id AND d.status = 'scheduled') > $6::timestamptz)::int AS "upcomingTournaments",
       (SELECT max(s.starts_at) FROM bookings b JOIN sessions s ON s.id = b.session_id
         WHERE b.player_id = p.id AND b.provider_id = c.provider_id AND b.status = 'attended') AS "lastSessionAt",
       (SELECT max(s.starts_at) FROM bookings b JOIN sessions s ON s.id = b.session_id
         WHERE b.player_id = p.id AND b.provider_id = c.provider_id AND b.status IN ('confirmed','attended') AND s.status = 'scheduled' AND s.starts_at <= $6::timestamptz) AS "lastEndedAt",
       (SELECT min(at) FROM (
         SELECT s.starts_at AS at FROM bookings b JOIN sessions s ON s.id = b.session_id
           WHERE b.player_id = p.id AND b.provider_id = c.provider_id AND b.status = 'confirmed' AND s.status = 'scheduled' AND s.starts_at > $6::timestamptz
         UNION ALL
         SELECT d.starts_at FROM event_registrations r JOIN events e ON e.id = r.event_id JOIN event_options eo ON eo.id = r.option_id JOIN event_days d ON d.id = ANY(${regDaysSql('r', 'eo')})
           WHERE r.player_id = p.id AND r.provider_id = c.provider_id AND r.status = 'confirmed' AND e.kind = 'camp' AND e.status = 'published'
             AND d.status = 'scheduled' AND d.starts_at > $6::timestamptz) x) AS "nextSessionAt",
       (SELECT COALESCE(sum(${unclaimedSql('b', OWED_AMOUNT_SQL, PLAYER_OWES_SQL)}), 0) FROM bookings b JOIN sessions s ON s.id = b.session_id
         WHERE b.player_id = p.id AND b.provider_id = c.provider_id AND ${COACH_OWED_SQL})::int
       + (SELECT COALESCE(sum(${unclaimedSql('r', 'COALESCE(r.balance_due_cents, r.price_cents)')}), 0) FROM event_registrations r
         WHERE r.player_id = p.id AND r.provider_id = c.provider_id AND ${REG_OWED_SQL})::int AS "owedCents"
     FROM clients c JOIN players p ON p.id = c.player_id JOIN users u ON u.id = COALESCE(p.user_id, p.guardian_user_id)
     WHERE c.provider_id = $1 AND ($2 OR (c.status = 'active' AND p.removed_at IS NULL)) AND ($4::text IS NULL OR p.id = $4)
       AND (NOT $5::boolean OR ${BOOKED_SQL('c.provider_id', 'p.id')})
       AND ($3::text IS NULL OR p.display_name ILIKE '%' || $3 || '%' OR u.display_name ILIKE '%' || $3 || '%' OR u.username ILIKE ltrim($3, '@') || '%')
     ORDER BY p.display_name, p.id`, [providerId, Boolean(opts.includeArchived), opts.search?.trim() || null, opts.playerId ?? null, Boolean(opts.booked), now])
  const membership = rows.length ? await db.query<{ playerId: string; offeringId: string; title: string }>(
    `SELECT DISTINCT b.player_id AS "playerId", o.id AS "offeringId", o.title
     FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id
     WHERE b.provider_id = $1 AND b.player_id = ANY($2) AND b.status = 'confirmed'
       AND s.status = 'scheduled' AND s.starts_at > $3::timestamptz AND o.kind IN ('group', 'semi_private')
     ORDER BY b.player_id, o.title, o.id`, [providerId, rows.map((r) => r.playerId), businessNow()]) : []
  const groupsOf = new Map<string, { offeringId: string; title: string }[]>()
  for (const m of membership) groupsOf.set(m.playerId, [...(groupsOf.get(m.playerId) ?? []), { offeringId: m.offeringId, title: m.title }])
  const kids = rows.length ? await db.query<{ guardian: string; name: string }>(
    `SELECT p.guardian_user_id AS guardian, p.display_name AS name FROM players p
     WHERE p.guardian_user_id = ANY($1) AND p.removed_at IS NULL ORDER BY p.guardian_user_id, p.birth_date NULLS LAST, p.display_name, p.id`,
    [rows.map((r) => r.contactUserId)]) : []
  const kidsOf = new Map<string, string[]>()
  for (const k of kids) kidsOf.set(k.guardian, [...(kidsOf.get(k.guardian) ?? []), k.name])
  // Lesson kinds per student, from live bookings + camp registrations; gone rows
  // (cancelled/declined/expired) never count. One batched query, no N+1.
  const KIND_ORDER = ['private', 'group', 'camp', 'hitting'] as const
  const kindRows = rows.length ? await db.query<{ playerId: string; kind: string }>(
    `SELECT b.player_id AS "playerId", o.kind FROM bookings b JOIN offerings o ON o.id = b.offering_id
     WHERE b.provider_id = $1 AND b.player_id = ANY($2) AND b.status NOT IN ('cancelled','declined','expired')
     UNION
     SELECT r.player_id AS "playerId", 'camp' FROM event_registrations r JOIN events e ON e.id = r.event_id
     WHERE r.provider_id = $1 AND r.player_id = ANY($2) AND e.kind = 'camp' AND r.status NOT IN ('cancelled','declined','expired')`,
    [providerId, rows.map((r) => r.playerId)]) : []
  const kindsOf = new Map<string, (typeof KIND_ORDER)[number][]>()
  for (const k of kindRows) {
    const presented = k.kind === 'camp' ? 'camp' as const : presentedKind(k.kind as OfferingKind)
    const list = kindsOf.get(k.playerId) ?? []
    if (!list.includes(presented)) list.push(presented)
    kindsOf.set(k.playerId, list)
  }
  return rows.map(({ upcomingLessons, upcomingCamps, upcomingTournaments, utrSingles, utrDoubles, ntrp, wtn, utrProfileId, tier, ...c }) => {
    const rated = ratingText({ utrSingles, utrDoubles, ntrp, wtn, utrProfileId, tier })
    return {
    ...c, groups: groupsOf.get(c.playerId) ?? [], familyKids: kidsOf.get(c.contactUserId) ?? [],
    kinds: [...(kindsOf.get(c.playerId) ?? [])].sort((a, b) => KIND_ORDER.indexOf(a) - KIND_ORDER.indexOf(b)),
    ratingText: rated, ...pickerRatingNumbers({ ntrp, utrSingles }), whoText: whoText(c.playerName, c.junior ? c.contactName : null),
    upcoming: upcomingLessons + upcomingCamps + upcomingTournaments,
    upcomingText: upcomingText({ lessons: upcomingLessons, camps: upcomingCamps, tournaments: upcomingTournaments }),
    }
  })
}

type MarkPaidWays = { markPaidMethods: OutsideMethod[]; markPaidMethod: OutsideMethod | null }

export interface StudentPage extends Client {
  blocked: PairBlockState
  lessons: { sessionId: string; title: string; whenText: string; statusLabel: string }[]
  camps: { eventId: string; registrationId: string; title: string; dateText: string; statusLabel: string }[]
  campsTitle: string
  notPaid: { amountCents: number; text: string; rows: ({ bookingId: string | null; registrationId: string | null; title: string; whenText: string; amountCents: number; markPaidConfirm: string } & MarkPaidWays)[] } | null
  comingUp: { title: string; amountCents: number; rows: ({ sessionId: string; bookingId: string; kind: OfferingKind; title: string; whenText: string; statusLabel: string; paymentText: string | null; amountCents: number; markPaidConfirm: string | null } & MarkPaidWays)[] } | null
  paid: { title: string; rows: { bookingId: string | null; registrationId: string | null; title: string; whenText: string; amountCents: number; text: string; fix: PaidFix | null }[] } | null
  threadTarget: { playerId: string }
  history: HistoryRow[]
  prepaid: { title: string; rows: PrepaidRow[] } | null
}

export interface PrepaidRow {
  id: string
  label: string
  kinds: OfferingKind[]
  durationMinutes: number | null
  left: number
  of: number
  text: string
  useByText: string | null
  expiresAt: Date | null
}

const WEEKDAY_PLURAL = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays']

const FATE_SQL = (col: string, ref: string) => `
  (SELECT COALESCE(sum(p.amount_cents + p.processing_fee_cents), 0) FROM payments p WHERE p.${col} = ${ref} AND p.status IN ('succeeded','partially_refunded','refunded'))::int AS "cardCents",
  (SELECT COALESCE(sum(p.refund_requested_cents + p.fee_refund_requested_cents), 0) FROM payments p WHERE p.${col} = ${ref})::int AS "cardBackCents",
  (SELECT COALESCE(sum(d.amount_cents), 0) FROM refunds_due d WHERE d.${col} = ${ref} AND d.sent_at IS NULL)::int AS "openBackCents",
  (SELECT COALESCE(sum(d.amount_cents), 0) FROM refunds_due d WHERE d.${col} = ${ref} AND d.sent_at IS NOT NULL)::int AS "sentBackCents",
  (EXISTS (SELECT 1 FROM refunds_due d WHERE d.${col} = ${ref} AND d.reason LIKE 'You removed%')${col === 'booking_id' ? ' OR b.removed_by_provider' : ''}) AS removed`

function paidFateText(r: { status: string; cardBackCents: number; openBackCents: number; sentBackCents: number; removed: boolean }): string | null {
  if (r.status === 'no_show') return STUDENT_COPY.fateNoShow
  if (!['cancelled', 'late_cancelled', 'withdrawn'].includes(r.status)) return null
  const what = r.removed ? STUDENT_COPY.fateRemoved : STUDENT_COPY.fateCancelled
  if (r.openBackCents > 0) return `${what}, ${STUDENT_COPY.fateToSend.replace('{amount}', formatMoney(r.openBackCents))}`
  if (r.sentBackCents > 0) return `${what} · ${STUDENT_COPY.fateSent}`
  if (r.cardBackCents > 0) return `${what} · ${STUDENT_COPY.fateRefunded.replace('{amount}', formatMoney(r.cardBackCents))}`
  return what
}

export async function getStudent(db: Db, providerId: string, playerId: string): Promise<StudentPage> {
  const [client] = await listClients(db, providerId, { playerId, includeArchived: true })
  if (!client) throw fail.notFound('Student')
  const lessons = await db.query<{ sessionId: string; bookingId: string; offeringId: string; kind: OfferingKind; title: string; startsAt: Date; endsAt: Date; timezone: string; status: string; weekdays: number[] | null; paymentStatus: string; payMethod: string | null; priceCents: number; unpaidCents: number; cardTiming: string | null; windowHours: number }>(
    `SELECT s.id AS "sessionId", b.id AS "bookingId", o.id AS "offeringId", o.kind, o.title, s.starts_at AS "startsAt", s.ends_at AS "endsAt", o.timezone, b.status, o.repeat_weekdays AS weekdays,
       b.payment_status AS "paymentStatus", b.pay_method AS "payMethod", b.price_cents AS "priceCents", b.card_timing AS "cardTiming", pr.cancel_window_hours AS "windowHours",
       CASE WHEN ${UPCOMING_UNPAID_SQL} THEN ${unclaimedSql('b', OWED_AMOUNT_SQL, PLAYER_OWES_SQL)} ELSE 0 END AS "unpaidCents"
     FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id JOIN providers pr ON pr.id = b.provider_id
     WHERE b.player_id = $1 AND b.provider_id = $2 AND s.starts_at > now() AND b.status IN ${OPEN_SQL} ORDER BY s.starts_at, b.id LIMIT 60`.replace(/\bnow\(\)/gi, 'COALESCE($3::timestamptz, now())'), [playerId, providerId, businessNow()])
  const comingRows: Omit<NonNullable<StudentPage['comingUp']>['rows'][number], keyof MarkPaidWays>[] = []
  const invitedSeries = new Map<string, typeof lessons>()
  for (const l of lessons) if (l.status === 'invited' && l.weekdays?.length) invitedSeries.set(l.offeringId, [...(invitedSeries.get(l.offeringId) ?? []), l])
  const lessonRows: StudentPage['lessons'] = []
  const grouped = new Set<string>()
  for (const l of lessons) {
    const series = invitedSeries.get(l.offeringId)
    if (l.status === 'invited' && series && series.length > 1) {
      if (grouped.has(l.offeringId)) continue
      grouped.add(l.offeringId)
      const days = l.weekdays!.map((d) => WEEKDAY_PLURAL[d]).join(', ')
      const whenText = `${days} ${timeSpan(l.startsAt, l.endsAt, l.timezone)} · ${series.length} weeks`
      lessonRows.push({ sessionId: l.sessionId, title: l.title, whenText, statusLabel: STUDENT_COPY.notConfirmed })
      comingRows.push({ sessionId: l.sessionId, bookingId: l.bookingId, kind: l.kind, title: l.title, whenText, statusLabel: STUDENT_COPY.notConfirmed, paymentText: null, amountCents: 0, markPaidConfirm: null })
      continue
    }
    const whenText = formatSessionRange(l.startsAt, l.endsAt, l.timezone)
    const statusLabel = ROSTER_STATUS_LABELS[l.status]?.label ?? l.status
    lessonRows.push({ sessionId: l.sessionId, title: l.title, whenText, statusLabel })
    const autoCard = l.payMethod === 'card' && l.cardTiming === 'day_before' && (l.paymentStatus === 'due' || l.paymentStatus === 'charging')
    if (autoCard) {
      const charged = l.paymentStatus === 'charging' ? INVITE_COPY.charging : INVITE_COPY.chargedOn.replace('{date}', formatDateTime(new Date(new Date(l.startsAt).getTime() - l.windowHours * 3_600_000), l.timezone, { hour: undefined, minute: undefined }))
      comingRows.push({ sessionId: l.sessionId, bookingId: l.bookingId, kind: l.kind, title: l.title, whenText, statusLabel, amountCents: 0, paymentText: charged, markPaidConfirm: null })
      continue
    }
    comingRows.push({
      sessionId: l.sessionId, bookingId: l.bookingId, kind: l.kind, title: l.title, whenText, statusLabel, amountCents: l.unpaidCents,
      paymentText: l.unpaidCents > 0 ? STUDENT_COPY.notPaidYet.replace('{amount}', formatMoney(l.unpaidCents)) : l.status === 'invited' ? null : paymentLabel(l.paymentStatus, l.payMethod) ? `${paymentLabel(l.paymentStatus, l.payMethod)}${l.priceCents > 0 && ['paid', 'paid_external'].includes(l.paymentStatus) ? ` · ${formatMoney(l.priceCents)}` : ''}` : null,
      markPaidConfirm: l.unpaidCents > 0 ? markPaidConfirm(client.playerName, l.unpaidCents, lessonWhat(l.title, l.startsAt, l.timezone)) : null,
    })
  }
  const gone = await db.query<{ sessionId: string; bookingId: string; kind: OfferingKind; title: string; startsAt: Date; endsAt: Date; timezone: string; byCoach: boolean; booker: string }>(
    `SELECT s.id AS "sessionId", b.id AS "bookingId", o.kind, o.title, s.starts_at AS "startsAt", s.ends_at AS "endsAt", o.timezone,
       (b.removed_by_provider OR s.status = 'cancelled') AS "byCoach", u.display_name AS booker
     FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id JOIN users u ON u.id = b.booked_by_user_id
     WHERE b.player_id = $1 AND b.provider_id = $2 AND s.starts_at > $3::timestamptz AND b.status IN ('cancelled','late_cancelled') AND NOT b.invite_withdrawn
       AND NOT (s.status = 'cancelled' AND s.series_cancel)
       AND NOT EXISTS (SELECT 1 FROM bookings x WHERE x.session_id = s.id AND x.player_id = b.player_id AND x.status IN ${OPEN_SQL})
     ORDER BY s.starts_at, s.id LIMIT 20`, [playerId, providerId, businessNow()])
  const whenOf = new Map([...lessons.map((l) => [l.bookingId, new Date(l.startsAt).getTime()] as const), ...gone.map((g) => [g.bookingId, new Date(g.startsAt).getTime()] as const)])
  for (const g of gone) {
    comingRows.push({ sessionId: g.sessionId, bookingId: g.bookingId, kind: g.kind, title: g.title, whenText: formatSessionRange(g.startsAt, g.endsAt, g.timezone), amountCents: 0, paymentText: null, markPaidConfirm: null,
      statusLabel: g.byCoach ? STUDENT_COPY.cancelledByYou : STUDENT_COPY.cancelledBy.replace('{name}', g.booker.trim().split(/\s+/)[0] || g.booker) })
  }
  comingRows.sort((a, b) => (whenOf.get(a.bookingId) ?? 0) - (whenOf.get(b.bookingId) ?? 0))
  const camps = await db.query<{ eventId: string; registrationId: string; title: string; startDate: string; endDate: string; status: string }>(
    `SELECT e.id AS "eventId", r.id AS "registrationId", e.title || ' · ' || o.label AS title,
       (SELECT min(date)::text FROM event_days d WHERE d.id = ANY(${regDaysSql('r', 'o')}) AND d.status = 'scheduled') AS "startDate",
       (SELECT max(date)::text FROM event_days d WHERE d.id = ANY(${regDaysSql('r', 'o')}) AND d.status = 'scheduled') AS "endDate", r.status
     FROM event_registrations r JOIN events e ON e.id = r.event_id JOIN event_options o ON o.id = r.option_id
     WHERE r.player_id = $1 AND r.provider_id = $2 AND r.status IN ${REG_OPEN_SQL} ORDER BY 4, e.id`, [playerId, providerId])
  const lessonsWhere = (where: string) => db.query<{ bookingId: string; title: string; startsAt: Date; endsAt: Date; timezone: string; amountCents: number }>(
    `SELECT b.id AS "bookingId", o.title, s.starts_at AS "startsAt", s.ends_at AS "endsAt", o.timezone, ${unclaimedSql('b', OWED_AMOUNT_SQL, PLAYER_OWES_SQL)} AS "amountCents"
     FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id
     WHERE b.player_id = $1 AND b.provider_id = $2 AND ${where} ORDER BY s.starts_at, s.created_at, s.id`, [playerId, providerId])
  const owedLessons = await lessonsWhere(COACH_OWED_SQL)
  const upcomingCents = comingRows.reduce((sum, o) => sum + o.amountCents, 0)
  const owedCamps = await db.query<{ registrationId: string; title: string; startDate: string; endDate: string; amountCents: number }>(
    `SELECT r.id AS "registrationId", e.title, (SELECT min(date)::text FROM event_days d WHERE d.event_id = e.id) AS "startDate",
       (SELECT max(date)::text FROM event_days d WHERE d.event_id = e.id) AS "endDate", ${unclaimedSql('r', 'COALESCE(r.balance_due_cents, r.price_cents)')} AS "amountCents"
     FROM event_registrations r JOIN events e ON e.id = r.event_id WHERE r.player_id = $1 AND r.provider_id = $2 AND ${REG_OWED_SQL}`, [playerId, providerId])
  const rows = [
    ...owedLessons.filter((o) => o.amountCents > 0).map((o) => ({ bookingId: o.bookingId, registrationId: null, title: o.title, whenText: formatSessionRange(o.startsAt, o.endsAt, o.timezone), amountCents: o.amountCents, markPaidConfirm: markPaidConfirm(client.playerName, o.amountCents, lessonWhat(o.title, o.startsAt, o.timezone)) })),
    ...owedCamps.filter((o) => o.amountCents > 0).map((o) => ({ bookingId: null, registrationId: o.registrationId, title: o.title, whenText: eventDateRange(o.startDate, o.endDate), amountCents: o.amountCents, markPaidConfirm: markPaidConfirm(client.playerName, o.amountCents, o.title) })),
  ]
  const paidRows = await db.query<{ bookingId: string | null; registrationId: string | null; title: string; startsAt: Date | null; endsAt: Date | null; timezone: string | null; startDate: string | null; endDate: string | null; amountCents: number; paymentStatus: string; payMethod: string | null; paidAt: Date; status: string; cardCents: number; cardBackCents: number; openBackCents: number; sentBackCents: number; removed: boolean }>(
    `SELECT * FROM (
       SELECT b.id AS "bookingId", NULL AS "registrationId", o.title, s.starts_at AS "startsAt", s.ends_at AS "endsAt", o.timezone, NULL AS "startDate", NULL AS "endDate",
         b.price_cents AS "amountCents", b.payment_status AS "paymentStatus", b.pay_method AS "payMethod",
         COALESCE(b.paid_external_at, (SELECT max(p.created_at) FROM payments p WHERE p.booking_id = b.id AND p.status IN ('succeeded','partially_refunded','refunded'))) AS "paidAt",
         b.status, ${FATE_SQL('booking_id', 'b.id')}
       FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id
       WHERE b.player_id = $1 AND b.provider_id = $2 AND (b.payment_status IN ('paid','paid_external') OR (b.payment_status IN ('refunded','partially_refunded') AND b.status IN ('cancelled','late_cancelled','no_show')))
         AND (s.starts_at < now() OR b.status IN ('cancelled','late_cancelled'))
       UNION ALL
       SELECT NULL, r.id, e.title, NULL, NULL, NULL, (SELECT min(date)::text FROM event_days d WHERE d.event_id = e.id), (SELECT max(date)::text FROM event_days d WHERE d.event_id = e.id),
         r.price_cents, r.payment_status, r.pay_method,
         COALESCE(r.paid_external_at, (SELECT max(p.created_at) FROM payments p WHERE p.registration_id = r.id AND p.status IN ('succeeded','partially_refunded','refunded'))),
         r.status, ${FATE_SQL('registration_id', 'r.id')}
       FROM event_registrations r JOIN events e ON e.id = r.event_id
       WHERE r.player_id = $1 AND r.provider_id = $2 AND (r.payment_status IN ('paid','paid_external') OR (r.payment_status IN ('refunded','partially_refunded') AND r.status IN ('cancelled','withdrawn')))
     ) x WHERE "paidAt" > now() - interval '90 days' ORDER BY "paidAt" DESC, "bookingId", "registrationId"` , [playerId, providerId])
  const fixes = await paidFixes(db, { bookingIds: paidRows.flatMap((r) => (r.bookingId ? [r.bookingId] : [])), registrationIds: paidRows.flatMap((r) => (r.registrationId ? [r.registrationId] : [])) })
  const ways = await markPaidWays(db, { bookingIds: [...rows.map((r) => r.bookingId), ...comingRows.map((r) => r.bookingId)].filter((x): x is string => Boolean(x)), registrationIds: rows.map((r) => r.registrationId).filter((x): x is string => Boolean(x)) })
  const waysFor = (r: { bookingId: string | null; registrationId?: string | null; markPaidConfirm: string | null }): MarkPaidWays => (r.markPaidConfirm
    ? (r.bookingId && ways.get(`b:${r.bookingId}`)) || (r.registrationId && ways.get(`r:${r.registrationId}`)) || { markPaidMethods: [], markPaidMethod: null }
    : { markPaidMethods: [], markPaidMethod: null })
  return {
    ...client,
    blocked: await pairBlockState(db, await providerUserId(db, providerId), client.contactUserId),
    paid: paidRows.length ? {
      title: STUDENT_COPY.paidTitle,
      rows: paidRows.map((r) => ({
        bookingId: r.bookingId, registrationId: r.registrationId, title: r.title, amountCents: r.amountCents,
        whenText: r.startsAt && r.endsAt && r.timezone ? formatSessionRange(r.startsAt, r.endsAt, r.timezone) : eventDateRange(r.startDate!, r.endDate!),
        text: [paymentLabel(r.paymentStatus === 'paid_external' ? 'paid_external' : 'paid', r.payMethod), r.cardCents > r.amountCents ? STUDENT_COPY.paidWithFee.replace('{amount}', formatMoney(r.amountCents)).replace('{fee}', formatMoney(r.cardCents - r.amountCents)) : formatMoney(r.cardCents || r.amountCents), paidFateText(r)].filter(Boolean).join(' · '),
        fix: fixes.get(r.bookingId ?? r.registrationId ?? '') ?? null,
      })),
    } : null,
    lessons: lessonRows,
    camps: camps.map((c) => ({ eventId: c.eventId, registrationId: c.registrationId, title: c.title, dateText: eventDateRange(c.startDate, c.endDate), statusLabel: REGISTRATION_STATUS_LABELS[c.status] ?? c.status })),
    campsTitle: STUDENT_COPY.campsTitle,
    notPaid: client.owedCents > 0 ? { amountCents: client.owedCents, text: notPaidAmount(client.owedCents), rows: rows.map((r) => ({ ...r, ...waysFor(r) })) } : null,
    comingUp: lessons.length ? { title: studentComingUpTitle(lessons.length, upcomingCents), amountCents: upcomingCents, rows: comingRows.map((r) => ({ ...r, ...waysFor(r) })) } : null,
    threadTarget: { playerId },
    history: await coachLessonHistory(db, providerId, playerId),
    prepaid: await studentPrepaid(db, providerId, client),
  }
}

const PREPAID_KIND_NAMES = { private: 'private lessons', group: 'group lessons', hitting: 'paid hitting' } as const

export function prepaidLabel(kinds: OfferingKind[], durationMinutes: number | null): string {
  const names = (['private', 'group', 'hitting'] as const).filter((k) => kinds.some((x) => presentedKind(x) === k)).map((k) => PREPAID_KIND_NAMES[k])
  const text = names.join(', ')
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}${durationMinutes ? ` · ${durationMinutes} min` : ''}`
}

export async function studentPrepaid(db: Db, providerId: string, client: Pick<Client, 'contactUserId' | 'junior' | 'status'>): Promise<StudentPage['prepaid']> {
  if (client.junior && client.status === 'archived') return null
  const rows = await db.query<{ id: string; kinds: OfferingKind[]; durationMinutes: number | null; total: number; used: number; expiresAt: Date | null }>(
    `SELECT pp.id, pp.kinds, pp.duration_minutes AS "durationMinutes", pp.credits_total AS total, pp.credits_used AS used, pp.expires_at AS "expiresAt"
     FROM package_purchases pp
     WHERE pp.owner_user_id = $1 AND pp.provider_id = $2 AND pp.status = 'active' AND pp.credits_used < pp.credits_total
       AND (pp.expires_at IS NULL OR pp.expires_at > $3::timestamptz)
     ORDER BY pp.expires_at NULLS LAST, pp.created_at, pp.id LIMIT 20`, [client.contactUserId, providerId, businessNow()])
  if (!rows.length) return null
  const zone = (await maybeOne<{ timezone: string }>(db, `SELECT timezone FROM providers WHERE id = $1`, [providerId]))?.timezone ?? 'UTC'
  return {
    title: STUDENT_COPY.prepaidTitle,
    rows: rows.map((r) => ({
      id: r.id, label: prepaidLabel(r.kinds, r.durationMinutes), kinds: r.kinds, durationMinutes: r.durationMinutes,
      left: r.total - r.used, of: r.total, text: STUDENT_COPY.prepaidLeft.replace('{left}', String(r.total - r.used)).replace('{of}', String(r.total)),
      useByText: r.expiresAt ? STUDENT_COPY.prepaidUseBy.replace('{date}', formatDateTime(r.expiresAt, zone, { weekday: undefined, hour: undefined, minute: undefined, year: 'numeric' })) : null,
      expiresAt: r.expiresAt,
    })),
  }
}

function timeSpan(startsAt: Date, endsAt: Date, timeZone: string): string {
  const hm = (d: Date) => new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit' }).format(d).replace(':00', '')
  const [a, b] = [hm(new Date(startsAt)), hm(new Date(endsAt))]
  return a.slice(-2) === b.slice(-2) ? `${a.slice(0, -3)}–${b}` : `${a}–${b}`
}

export const contactRow = z.object({
  name: personName,
  email: z.email().nullish().transform((v) => v || null),
  phone: z.string().trim().max(32).nullish().transform((v) => v || null),
})

export interface Invite {
  id: string
  name: string
  email: string | null
  phone: string | null
  phoneText: string | null
  createdAt: Date
  subject: string
  message: string
}
export interface ImportResult {
  added: number
  duplicates: number
  failed: { name: string; reason: string }[]
  skipped: string[]
}

const MAX_PENDING_INVITES = 2000

export async function importInvites(db: Db, providerId: string, rows: z.output<typeof contactRow>[]): Promise<ImportResult> {
  const pending = (await maybeOne<{ n: number }>(db, `SELECT count(*)::int AS n FROM client_invites WHERE provider_id = $1 AND status = 'pending'`, [providerId]))!.n
  if (pending + rows.length > MAX_PENDING_INVITES) throw fail.conflict(`You can have up to ${MAX_PENDING_INVITES} pending invites. Remove some first.`)
  const result: ImportResult = { added: 0, duplicates: 0, failed: [], skipped: [] }
  for (const row of rows) {
    try {
      if (!row.email && !row.phone) throw fail.badRequest('Needs an email or phone number')
      const inserted = await db.query(
        `INSERT INTO client_invites (id, provider_id, name, email, phone) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING RETURNING id`,
        [newId('inv'), providerId, row.name, normalizeEmail(row.email), normalizePhone(row.phone)])
      if (inserted.length) result.added++
      else result.duplicates++
    } catch (error) {
      result.failed.push({ name: row.name, reason: error instanceof Error ? error.message : 'Could not add' })
    }
  }
  return result
}

const MAX_IMPORT_ROWS = 500

export interface ImportPreview {
  rows: ContactRow[]
  skipped: string[]
}

export function previewInviteText(text: string): ImportPreview {
  const { rows, skipped } = parseContacts(text)
  return { rows: rows.slice(0, MAX_IMPORT_ROWS), skipped }
}

export async function importInviteText(db: Db, providerId: string, text: string): Promise<ImportResult> {
  const { rows, skipped } = parseContacts(text)
  if (!rows.length) throw fail.badRequest(skipped.length ? 'Each line needs a name and an email or phone number.' : 'Paste at least one contact.')
  if (rows.length > MAX_IMPORT_ROWS) throw fail.badRequest(`Import up to ${MAX_IMPORT_ROWS} contacts at a time.`)
  const valid: z.output<typeof contactRow>[] = []
  const failed: ImportResult['failed'] = []
  for (const row of rows) {
    const parsed = contactRow.safeParse(row)
    if (parsed.success) valid.push(parsed.data)
    else failed.push({ name: row.name, reason: parsed.error.issues[0]?.message ?? 'Could not add' })
  }
  const result = valid.length ? await importInvites(db, providerId, valid) : { added: 0, duplicates: 0, failed: [], skipped: [] }
  return { ...result, failed: [...failed, ...result.failed], skipped }
}

function inviteText(inviteeName: string, coachName: string, joinUrl: string): { subject: string; message: string } {
  return {
    subject: `Book with ${coachName}`,
    message: `Hi ${inviteeName.split(' ')[0]}, it’s ${coachName}. I’m using Vamoverse for lessons now. Book and pay here: ${joinUrl}`,
  }
}

export async function listInvites(db: Db, providerId: string): Promise<Invite[]> {
  const rows = await db.query<Omit<Invite, 'subject' | 'message' | 'phoneText'> & { coachName: string; slug: string; code: string }>(
    `SELECT i.id, i.name, i.email, i.phone, i.created_at AS "createdAt", u.display_name AS "coachName", pr.slug, pr.invite_code AS code
     FROM client_invites i JOIN providers pr ON pr.id = i.provider_id JOIN users u ON u.id = pr.user_id
     WHERE i.provider_id = $1 AND i.status = 'pending' ORDER BY i.name, i.id`, [providerId])
  return rows.map(({ coachName, slug, code, ...invite }) => ({ ...invite, phoneText: formatPhone(invite.phone), ...inviteText(invite.name, coachName, inviteUrl(slug, code)) }))
}

export function inviteUrl(slug: string, code: string): string {
  return `${appUrl()}/p/${slug}?invite=${code}`
}

export async function removeInvite(db: Db, providerId: string, inviteId: string): Promise<void> {
  await db.query(`DELETE FROM client_invites WHERE id = $1 AND provider_id = $2 AND status = 'pending'`, [inviteId, providerId])
}

export async function addClient(db: Db, providerId: string, playerId: string, source: 'booking' | 'join'): Promise<string[]> {
  await db.query(
    `INSERT INTO clients (provider_id, player_id, source) VALUES ($1, $2, $3)
     ON CONFLICT (provider_id, player_id) DO UPDATE SET status = CASE WHEN $3 = 'booking' THEN 'active' ELSE clients.status END`, [providerId, playerId, source])
  const joined = await db.query<{ id: string }>(
    `UPDATE client_invites i SET status = 'joined', joined_player_id = $2, joined_at = now()
     FROM players p JOIN users u ON u.id = COALESCE(p.user_id, p.guardian_user_id)
     WHERE p.id = $2 AND i.provider_id = $1 AND i.status = 'pending'
       AND ((i.email IS NOT NULL AND lower(i.email) = lower(u.email)) OR (i.phone IS NOT NULL AND u.phone_verified_at IS NOT NULL AND i.phone = u.phone))
       AND ($3 = 'join' OR NOT EXISTS (SELECT 1 FROM offering_phone_invites w WHERE w.invite_id = i.id AND w.delivered_at IS NULL))
     RETURNING i.id`,
    [providerId, playerId, source])
  const byPhone = joined.length ? Boolean(await maybeOne(db, `SELECT 1 FROM offering_phone_invites WHERE invite_id = ANY($1::text[]) AND delivered_at IS NULL`, [joined.map((r) => r.id)])) : false
  await connectClient(db, providerId, playerId, byPhone ? 'phone_invite' : source === 'join' ? 'invite' : 'booking')
  return joined.map((r) => r.id)
}

export const clientUpdateInput = z.object({ playerId: z.string(), notes: optionalText(2000).optional(), status: z.enum(['active', 'archived']).optional() })

export async function updateClient(db: Db, providerId: string, input: z.output<typeof clientUpdateInput>): Promise<void> {
  const rows = await db.query(
    `UPDATE clients SET notes = CASE WHEN $3::boolean THEN $4 ELSE notes END, status = COALESCE($5, status)
     WHERE provider_id = $1 AND player_id = $2 RETURNING player_id`,
    [providerId, input.playerId, input.notes !== undefined, input.notes ?? null, input.status ?? null])
  if (!rows.length) throw fail.notFound('Student')
}

export async function joinCrew(db: Db, actor: Actor, code: string, playerId?: string): Promise<{ providerName: string; providerId: string; joinedInviteIds: string[] }> {
  const provider = await maybeOne<{ id: string; displayName: string }>(db,
    `SELECT pr.id, u.display_name AS "displayName" FROM providers pr JOIN users u ON u.id = pr.user_id WHERE pr.invite_code = $1`, [code])
  if (!provider) throw fail.forbidden(MESSAGE_COPY.needsInvite)
  const player = await requireManagedPlayer(db, actor, playerId ?? actor.playerId)
  // Claim-time no-reveal (CTO): a provider block refuses with the exact
  // neutral pair payload — same status, shape, reason and copy. Pre-check
  // (not catch) because requireNotBlocked carries no reason details, and the
  // shared named copy stays untouched for every other surface. Flag-gated so
  // OFF stays exact 6.5.
  if (reportV3Enabled() && await isBlocked(db, provider.id, actor.userId)) {
    throw fail.forbidden(MESSAGE_COPY.pairBlocked, { reason: 'blocked_pair' })
  }
  await requireNotBlocked(db, provider.id, actor.userId)
  if (reportV3Enabled()) await requirePairNotBlocked(db, actor.userId, await providerUserId(db, provider.id))
  const existing = await maybeOne<{ status: string }>(db, `SELECT status FROM clients WHERE provider_id = $1 AND player_id = $2`, [provider.id, player.id])
  if (existing?.status === 'archived') throw fail.forbidden(MESSAGE_COPY.rejoin.replace('{coach}', provider.displayName))
  const joinedInviteIds = await addClient(db, provider.id, player.id, 'join')
  await postJoined(db, provider.id, actor.userId, actor.displayName)
  return { providerName: provider.displayName, providerId: provider.id, joinedInviteIds }
}

export async function leaveCrew(db: Db, actor: Actor, providerId: string): Promise<void> {
  await db.query(
    `DELETE FROM clients c USING players p WHERE c.provider_id = $1 AND p.id = c.player_id AND (p.user_id = $2 OR p.guardian_user_id = $2)`,
    [providerId, actor.userId])
}

export interface MyCoach { providerId: string; slug: string; name: string; headline: string | null; offersCoaching: boolean; offersHitting: boolean }

export async function listMyCoaches(db: Db, actor: Actor): Promise<MyCoach[]> {
  return db.query<MyCoach>(
    `SELECT DISTINCT pr.id AS "providerId", pr.slug, u.display_name AS name, pr.headline,
       pr.offers_coaching AS "offersCoaching", pr.offers_hitting AS "offersHitting"
     FROM clients c JOIN players p ON p.id = c.player_id JOIN providers pr ON pr.id = c.provider_id JOIN users u ON u.id = pr.user_id
     WHERE c.status = 'active' AND p.removed_at IS NULL AND (p.user_id = $1 OR p.guardian_user_id = $1) ORDER BY name, pr.id`, [actor.userId])
}

export async function isClientOf(db: Db, providerId: string, playerId: string): Promise<boolean> {
  return Boolean(await maybeOne(db, `SELECT 1 FROM clients c JOIN players p ON p.id = c.player_id WHERE c.provider_id = $1 AND c.player_id = $2 AND p.removed_at IS NULL`, [providerId, playerId]))
}

export async function isClientUser(db: Db, providerId: string, userId: string): Promise<boolean> {
  return Boolean(await maybeOne(db,
    `SELECT 1 FROM clients c JOIN players p ON p.id = c.player_id
     WHERE c.provider_id = $1 AND c.status = 'active' AND p.removed_at IS NULL AND (p.user_id = $2 OR p.guardian_user_id = $2)`, [providerId, userId]))
}
