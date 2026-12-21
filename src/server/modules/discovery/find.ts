import { z } from 'zod'
import { isoDate } from '../../schemas'
import { businessNow, fixtureBusinessNow } from '../../business-clock'
import { FIND_PROVIDER_SQL, LISTED_SESSION_SQL } from '../providers/setup'
import { maybeOne, type Db } from '../../db'
import type { Actor } from '../users/accounts'
import { getPlayer, requireManagedPlayer, type Player } from '../users/players'
import { checkEligibility } from '../bookings/eligibility'
import { COACH_FREE_SQL, SESSION_SELECT, type SessionView } from '../schedule/sessions'
import { requirePublicProvider, type PublicProvider } from '../providers/profile'
import { findEvents, eventCards } from '../events/lists'
import { eligibilityFor, limitsFor, listOptions, type EventCard } from '../events/views'
import { getEventRow } from '../events/events'
import { SEAT_SQL } from '../bookings/status'
import { listPackages, type Package } from '../packages/packages'
import { ratingText, type Level } from '../clients/people'
import { weeklyText } from '../messaging/subtitles'
import { FIND_CARD_COPY, formatMoney, levelLimitLabel } from '@/lib/format'
import { eventDateRange } from '@/lib/events-format'
import { formatDateTime, formatOccurrence, formatSessionRange, formatTime, zonedParts } from '@/lib/time'

export const FIND_DEFAULT_DAYS = 14
export const FIND_MAX_WINDOW_DAYS = 90
const FIND_MAX_RANGE_DAYS = 90

const WHAT = ['private', 'semi_private', 'group', 'hitting', 'camp', 'tournament'] as const
type What = typeof WHAT[number]

const findDate = isoDate.refine((date) => !date.startsWith('0000-'), 'Use a date in year 0001 or later.')

export const findSearchInput = z.object({
  what: z.array(z.enum(WHAT)).max(6).optional(),
  forPlayerId: z.string().nullable().optional(),
  audience: z.enum(['adults', 'kids']).optional(),
  matchLevel: z.boolean().default(true),
  days: z.array(z.number().int().min(0).max(6)).max(7).optional(),
  times: z.array(z.enum(['morning', 'afternoon', 'evening'])).max(3).optional(),
  q: z.string().trim().max(80).optional(),
  area: z.string().trim().max(80).optional(),
  maxPriceCents: z.number().int().min(0).max(1_000_000).optional(),
  minPriceCents: z.number().int().min(0).max(1_000_000).optional(),
  dateFrom: findDate.optional(),
  dateTo: findDate.optional(),
  timeFromMinutes: z.number().int().min(0).max(1439).optional(),
  timeToMinutes: z.number().int().min(0).max(1439).optional(),
}).superRefine((v, ctx) => {
  const bad = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message, params: { reason: 'invalid_range' } })
  if ((v.dateFrom === undefined) !== (v.dateTo === undefined)) bad('dateFrom', 'Send both dates or neither.')
  else if (v.dateFrom !== undefined && v.dateTo !== undefined) {
    if (v.dateTo < v.dateFrom) bad('dateTo', 'The end date is before the start date.')
    else if ((Date.parse(`${v.dateTo}T00:00:00Z`) - Date.parse(`${v.dateFrom}T00:00:00Z`)) / 86_400_000 > FIND_MAX_RANGE_DAYS) bad('dateTo', `Pick up to ${FIND_MAX_RANGE_DAYS} days.`)
  }
  if ((v.timeFromMinutes === undefined) !== (v.timeToMinutes === undefined)) bad('timeFromMinutes', 'Send both times or neither.')
  else if (v.timeFromMinutes !== undefined && v.timeToMinutes !== undefined && v.timeToMinutes < v.timeFromMinutes) bad('timeToMinutes', 'The end time is before the start time.')
  if (v.minPriceCents !== undefined && v.maxPriceCents !== undefined && v.minPriceCents > v.maxPriceCents) bad('minPriceCents', 'The lowest price is above the highest.')
})

interface CoachChip { providerId: string; slug: string; name: string; photoUrl: string | null }

interface PersonCard extends CoachChip { target: { kind: 'provider'; slug: string; userId: null; href: string }; roleLabel: string; rating: string | null; area: string | null; fromText: string | null; nextOpenText: string | null; nextOpenAt: Date | null }

interface SessionCard {
  kind: 'session' | 'camp' | 'tournament'
  sessionId: string | null
  eventId: string | null
  title: string
  providerName: string
  whenText: string
  levelText: string | null
  kidsOnly: boolean
  spotsText: string | null
  priceText: string
  needsOk: string | null
  link: string
  startsAt: Date | null
  booked: boolean
}

interface FindCard extends Omit<SessionCard, 'startsAt'> {
  lessonKind: 'private' | 'semi_private' | 'group' | 'hitting' | null
  typeText: string
  providerSlug: string | null
  providerPhotoUrl: string | null
  startsAt: Date | null
  endsAt: Date | null
  timezone: string
  rangeText: string | null
  occurrenceText: string | null
  capacity: number | null
  spotsLeft: number | null
  availability: 'open' | 'waitlist'
  weekly: boolean
  recurrence: string | null
  dayCount: number | null
  amountCents: number | null
  amountIsFrom: boolean
  target: { kind: 'session' | 'event'; id: string }
}

interface Raw {
  card: SessionCard
  at: number | null
  kind: What
  lessonKind: FindCard['lessonKind']
  capacity: number | null
  spotsLeft: number | null
  availability: FindCard['availability']
  dayCount: number | null
  amountCents: number | null
  amountIsFrom: boolean
  target: FindCard['target']
  endsAt: Date | null
  timezone: string
  rangeText: string | null
  providerId: string | null
  offeringId: string | null
  hostSlug: string | null
}

function typeText(kind: What, capacity: number | null, weekly: boolean, dayCount: number | null): string {
  const T = FIND_CARD_COPY.types
  if (kind === 'tournament') return T.tournament
  if (kind === 'camp') return dayCount ? T.camp.replace('{days}', count(T.days, dayCount)) : T.campPlain
  if (kind === 'hitting') return T.hitting
  if (kind === 'private') return T.private
  const size = capacity === 2 ? T.two : T.upTo.replace('{n}', String(capacity ?? 6))
  return T.group.replace('{weekly}', weekly ? T.weekly : '').replace('{size}', size)
}

const first = (name: string) => name.trim().split(/\s+/)[0] || name

const count = (forms: string, n: number) => {
  const [one, many] = forms.split('|')
  return (n === 1 ? one : many).replace('{n}', String(n))
}

const priceText = (cents: number) => (cents > 0 ? formatMoney(cents) : FIND_CARD_COPY.free)

const roleLabel = (p: { offersCoaching: boolean; offersHitting: boolean }) =>
  p.offersCoaching && p.offersHitting ? FIND_CARD_COPY.both : p.offersHitting ? FIND_CARD_COPY.hitter : FIND_CARD_COPY.coach

function timeOfDay(hour: number): 'morning' | 'afternoon' | 'evening' {
  return hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening'
}

function fitsWhen(at: Date, timeZone: string, days?: number[], times?: string[]): boolean {
  const parts = zonedParts(new Date(at), timeZone)
  const hour = Number(parts.time.slice(0, 2))
  return (!days?.length || days.includes(parts.weekday)) && (!times?.length || times.includes(timeOfDay(hour)))
}

type Fit = 'fits' | 'needsOk' | 'no'

async function fit(db: Db, session: SessionView, player: Player | null): Promise<Fit> {
  if (!player) return 'fits'
  const sameGender = session.discipline === 'mixed_doubles' && player.gender
    ? (await maybeOne<{ n: number }>(db, `SELECT count(*)::int AS n FROM bookings b JOIN players p ON p.id = b.player_id
        WHERE b.session_id = $1 AND b.status IN ${SEAT_SQL} AND p.gender = $2`, [session.id, player.gender]))!.n
    : 0
  const result = checkEligibility(session, player, sameGender)
  return !result.ok ? 'no' : result.needsApproval ? 'needsOk' : 'fits'
}

async function eventFit(db: Db, card: EventCard, player: Player | null, at?: Date): Promise<Fit> {
  if (!player) return 'fits'
  const row = await getEventRow(db, card.id)
  if (!row) return 'no'
  const options = await listOptions(db, row, undefined, undefined, at)
  const ageOnDate = row.kind === 'match' && card.startDate ? `${card.startDate.slice(0, 4)}-12-31` : card.startDate
  const what = row.kind === 'match' ? 'division' as const : 'camp' as const
  const fits = options.some((o) => eligibilityFor(limitsFor(row, o), player, { ageOnDate, seatsLeft: Math.max(1, o.seatsLeft), open: true, alreadyRegistered: false, what }).eligible)
  return fits ? 'fits' : 'no'
}

function sessionCard(s: SessionView, needsOk: boolean, booked = false): SessionCard {
  const spotsLeft = Math.max(0, s.capacity - s.seatsTaken)
  return {
    kind: 'session', sessionId: s.id, eventId: null, title: s.title, providerName: s.providerName, whenText: formatDateTime(s.startsAt, s.timezone), booked,
    levelText: levelLimitLabel(s.levelSystem, s.levelMin, s.levelMax, s.levelTiers), kidsOnly: s.audience === 'juniors',
    spotsText: spotsLeft > 0 ? count(FIND_CARD_COPY.spotsLeft, spotsLeft) : FIND_CARD_COPY.fullWaitlist, priceText: priceText(s.priceCents),
    needsOk: needsOk ? FIND_CARD_COPY.needsOk.replace('{coach}', first(s.providerName)) : null, link: `/s/${s.id}`, startsAt: s.startsAt,
  }
}

function eventCard(e: EventCard, needsOk: boolean, booked = false): SessionCard {
  const host = e.hosts[0]?.name ?? ''
  const level = e.levels[0]
  return {
    kind: e.kind === 'camp' ? 'camp' : 'tournament', sessionId: null, eventId: e.id, title: e.title, providerName: host, booked,
    whenText: e.startDate && e.endDate ? eventDateRange(e.startDate, e.endDate) : '', levelText: level ? levelLimitLabel(level.system, level.min, level.max, level.tiers) : null,
    kidsOnly: e.audience === 'juniors', spotsText: e.spotsLeft === null ? null : e.spotsLeft > 0 ? count(FIND_CARD_COPY.spotsLeft, e.spotsLeft) : FIND_CARD_COPY.fullWaitlist,
    priceText: e.priceFromCents > 0 ? FIND_CARD_COPY.from.replace('{price}', formatMoney(e.priceFromCents)) : FIND_CARD_COPY.free,
    needsOk: needsOk ? FIND_CARD_COPY.needsOk.replace('{coach}', first(host)) : null, link: `/e/${e.id}`, startsAt: e.firstStartsAt,
  }
}

async function searchPlayer(db: Db, actor: Actor | null, forPlayerId?: string | null): Promise<Player | null> {
  if (!actor || forPlayerId === null) return null
  return forPlayerId ? requireManagedPlayer(db, actor, forPlayerId) : getPlayer(db, actor.playerId)
}

async function yourCoaches(db: Db, actor: Actor | null): Promise<CoachChip[]> {
  if (!actor) return []
  return db.query<CoachChip>(
    `SELECT DISTINCT pr.id AS "providerId", pr.slug, u.display_name AS name, u.avatar_url AS "photoUrl"
     FROM clients c JOIN players p ON p.id = c.player_id JOIN providers pr ON pr.id = c.provider_id JOIN users u ON u.id = pr.user_id
     WHERE c.status = 'active' AND p.removed_at IS NULL AND (p.user_id = $1 OR p.guardian_user_id = $1) AND pr.user_id <> $1 ORDER BY name, pr.id`, [actor.userId])
}

const SESSION_KINDS = ['private', 'semi_private', 'group', 'hitting'] as const

const KIND_OF: Record<string, What> = { private: 'private', semi_private: 'semi_private', group: 'group', hitting: 'hitting' }

export async function findSearch(db: Db, actor: Actor | null, input: z.output<typeof findSearchInput>) {
  const player = await searchPlayer(db, actor, input.forPlayerId)
  const what = new Set<What>(input.what?.length ? input.what : WHAT)
  const ranged = input.dateFrom !== undefined || input.timeFromMinutes !== undefined || input.minPriceCents !== undefined
  const narrowed = Boolean(input.what?.length || input.days?.length || input.times?.length || input.maxPriceCents !== undefined || ranged)
  const affordable = (cents: number) => (input.maxPriceCents === undefined || cents <= input.maxPriceCents) && (input.minPriceCents === undefined || cents >= input.minPriceCents)
  const text = input.q || null
  const viewer = actor?.userId ?? null
  const kinds = SESSION_KINDS.filter((k) => what.has(k))
  const fixtureTime = fixtureBusinessNow()
  const at = businessNow()
  const sessions = kinds.length ? await db.query<SessionView>(
    `${SESSION_SELECT}
     WHERE ${LISTED_SESSION_SQL('pr', 's')} AND s.status = 'scheduled' AND s.starts_at > COALESCE($16::timestamptz, now())
       AND s.starts_at < COALESCE($16::timestamptz, now()) + make_interval(days => CASE WHEN $12::date IS NULL THEN $9::int ELSE $15::int END)
       AND ($12::date IS NULL OR s.starts_at < GREATEST(COALESCE($16::timestamptz, now()) + make_interval(days => $9::int),
         ($12::date + 1)::timestamp AT TIME ZONE o.timezone))
       AND o.status = 'active' AND o.visibility = 'public' AND ${COACH_FREE_SQL}
       AND u.deleted_at IS NULL
       AND ($1::text IS NULL OR (pr.user_id <> $1
         AND NOT EXISTS (SELECT 1 FROM provider_blocks pb WHERE pb.provider_id = pr.id AND pb.user_id = $1)
         AND NOT EXISTS (SELECT 1 FROM user_blocks ub WHERE (ub.blocker_user_id = $1 AND ub.blocked_user_id = pr.user_id) OR (ub.blocker_user_id = pr.user_id AND ub.blocked_user_id = $1))))
       AND ($2::text IS NULL OR o.title ILIKE '%' || $2 || '%' OR u.display_name ILIKE '%' || $2 || '%' OR pr.home_area ILIKE '%' || $2 || '%'
            OR c.name ILIKE '%' || $2 || '%' OR c.address ILIKE '%' || $2 || '%' OR o.location_name ILIKE '%' || $2 || '%')
       AND ($3::text IS NULL OR pr.home_area ILIKE '%' || $3 || '%' OR c.name ILIKE '%' || $3 || '%' OR c.address ILIKE '%' || $3 || '%' OR o.location_name ILIKE '%' || $3 || '%')
       AND o.kind = ANY($4::text[])
       AND ($5::int IS NULL OR s.price_cents <= $5)
       AND ($10::int IS NULL OR s.price_cents >= $10)
       AND ($11::date IS NULL OR (s.starts_at AT TIME ZONE o.timezone)::date BETWEEN $11::date AND $12::date)
       AND ($13::int IS NULL OR (extract(hour FROM s.starts_at AT TIME ZONE o.timezone) * 60 + extract(minute FROM s.starts_at AT TIME ZONE o.timezone))::int BETWEEN $13::int AND $14::int)
       AND ($6::int[] IS NULL OR extract(dow FROM s.starts_at AT TIME ZONE o.timezone)::int = ANY($6::int[]))
       AND ($7::text[] IS NULL OR (CASE WHEN extract(hour FROM s.starts_at AT TIME ZONE o.timezone) < 12 THEN 'morning'
              WHEN extract(hour FROM s.starts_at AT TIME ZONE o.timezone) < 17 THEN 'afternoon' ELSE 'evening' END) = ANY($7::text[]))
       AND ($8::text IS NULL OR (CASE WHEN $8 = 'adults' THEN o.audience IN ('adults', 'all') ELSE o.audience IN ('juniors', 'all') END))
     ORDER BY s.starts_at, s.id LIMIT 400`,
    [viewer, text, input.area || null, kinds, input.maxPriceCents ?? null, input.days?.length ? input.days : null, input.times?.length ? input.times : null, input.audience ?? null,
     FIND_DEFAULT_DAYS, input.minPriceCents ?? null, input.dateFrom ?? null, input.dateTo ?? null, input.timeFromMinutes ?? null, input.timeToMinutes ?? null,
     FIND_MAX_WINDOW_DAYS, fixtureTime]) : []
  const usable: { s: SessionView; needsOk: boolean }[] = []
  for (const s of sessions) {
    if (!what.has(KIND_OF[s.kind]) || !affordable(s.priceCents) || !fitsWhen(s.startsAt, s.timezone, input.days, input.times)) continue
    const f = await fit(db, s, player)
    if (f === 'no' || (f === 'needsOk' && input.matchLevel)) continue
    usable.push({ s, needsOk: f === 'needsOk' })
  }
  const raws: Raw[] = usable.map(({ s, needsOk }) => {
    const spotsLeft = Math.max(0, s.capacity - s.seatsTaken)
    const kind = KIND_OF[s.kind]
    return {
      card: sessionCard(s, needsOk), at: new Date(s.startsAt).getTime(), kind, lessonKind: kind as FindCard['lessonKind'], capacity: s.capacity, spotsLeft,
      availability: spotsLeft > 0 ? 'open' as const : 'waitlist' as const, dayCount: null, amountCents: s.priceCents, amountIsFrom: false,
      target: { kind: 'session' as const, id: s.id }, endsAt: s.endsAt, timezone: s.timezone, rangeText: formatSessionRange(s.startsAt, s.endsAt, s.timezone),
      providerId: s.providerId, offeringId: s.offeringId, hostSlug: s.providerSlug,
    }
  })
  const eventKinds = (['camp', 'tournament'] as const).filter((k) => what.has(k))
  const ownSlug = actor?.providerId ? (await maybeOne<{ slug: string }>(db, `SELECT slug FROM providers WHERE id = $1`, [actor.providerId]))?.slug ?? null : null
  const eventPool: EventCard[] = []
  for (const kind of eventKinds) {
    for (const e of await findEvents(db, {
      kind: kind === 'camp' ? 'camp' : 'match', area: input.area, query: input.q,
      dateFrom: input.dateFrom, dateTo: input.dateTo, timeFromMinutes: input.timeFromMinutes, timeToMinutes: input.timeToMinutes,
      priceRange: input.minPriceCents === undefined && input.maxPriceCents === undefined
        ? undefined : { min: input.minPriceCents, max: input.maxPriceCents },
    }, { at, instant: fixtureTime })) {
      if (ownSlug && e.hosts.some((h) => h.slug === ownSlug)) continue
      if (input.audience && !(input.audience === 'adults' ? ['adults', 'all'] : ['juniors', 'all']).includes(e.audience)) continue
      if (e.full && !e.waitlistOpen) continue
      if (!affordable(e.priceFromCents) || (e.firstStartsAt && !fitsWhen(e.firstStartsAt, e.timezone, input.days, input.times))) continue
      eventPool.push(e)
    }
  }
  const hostSlugs = [...new Set(eventPool.flatMap((e) => e.hosts.map((h) => h.slug).filter((x): x is string => Boolean(x))))]
  const hosts = hostSlugs.length ? await db.query<{ slug: string; photoUrl: string | null; hidden: boolean }>(
    `SELECT pr.slug, u.avatar_url AS "photoUrl",
       (u.deleted_at IS NOT NULL OR ($2::text IS NOT NULL AND (EXISTS (SELECT 1 FROM provider_blocks pb WHERE pb.provider_id = pr.id AND pb.user_id = $2)
         OR EXISTS (SELECT 1 FROM user_blocks ub WHERE (ub.blocker_user_id = $2 AND ub.blocked_user_id = pr.user_id) OR (ub.blocker_user_id = pr.user_id AND ub.blocked_user_id = $2))))) AS hidden
     FROM providers pr JOIN users u ON u.id = pr.user_id WHERE pr.slug = ANY($1::text[])`, [hostSlugs, viewer]) : []
  const hostInfo = new Map(hosts.map((h) => [h.slug, h]))
  for (const e of eventPool) {
    if (e.hosts.some((h) => h.slug && hostInfo.get(h.slug)?.hidden)) continue
    const f = await eventFit(db, e, player, at)
    if (f === 'no' || (f === 'needsOk' && input.matchLevel)) continue
    const kind = e.kind === 'camp' ? 'camp' as const : 'tournament' as const
    const card = eventCard(e, f === 'needsOk')
    raws.push({
      card, at: card.startsAt ? new Date(card.startsAt).getTime() : null, kind, lessonKind: null, capacity: null, spotsLeft: e.spotsLeft,
      availability: e.full ? 'waitlist' as const : 'open' as const, dayCount: e.dayCount > 0 ? e.dayCount : null, amountCents: e.priceFromCents > 0 ? e.priceFromCents : null,
      amountIsFrom: e.priceFromCents > 0, target: { kind: 'event' as const, id: e.id }, endsAt: null, timezone: e.timezone, rangeText: card.whenText || null,
      providerId: null, offeringId: null, hostSlug: e.hosts[0]?.slug ?? null,
    })
  }
  raws.sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity))
  const usableSessions = usable
  const cardKinds = new Set<string>(input.what?.length ? input.what : [...SESSION_KINDS, 'camp', 'tournament'])
  const shown = raws.filter((r) => cardKinds.has(r.kind)).slice(0, 50)
  const offeringRows = shown.some((r) => r.offeringId) ? await db.query<{ id: string; weekdays: number[] | null; startTime: string }>(
    `SELECT id, repeat_weekdays AS weekdays, start_time::text AS "startTime" FROM offerings WHERE id = ANY($1::text[])`, [shown.flatMap((r) => (r.offeringId ? [r.offeringId] : []))]) : []
  const offerings = new Map(offeringRows.map((o) => [o.id, o]))
  const photoRows = shown.some((r) => r.providerId) ? await db.query<{ id: string; photoUrl: string | null }>(
    `SELECT pr.id, u.avatar_url AS "photoUrl" FROM providers pr JOIN users u ON u.id = pr.user_id WHERE pr.id = ANY($1::text[])`, [shown.flatMap((r) => (r.providerId ? [r.providerId] : []))]) : []
  const photos = new Map(photoRows.map((p) => [p.id, p.photoUrl]))
  const bookedSessions = new Set<string>()
  const bookedEvents = new Set<string>()
  if (actor) {
    const fam = await db.query<{ id: string }>(`SELECT id FROM players WHERE user_id = $1 OR guardian_user_id = $1`, [actor.userId])
    const famIds = fam.map((pl) => pl.id)
    if (famIds.length) {
      const sIds = [...new Set(shown.map((r) => r.card.sessionId).filter((id): id is string => Boolean(id)))]
      const eIds = [...new Set(shown.map((r) => r.card.eventId).filter((id): id is string => Boolean(id)))]
      if (sIds.length) (await db.query<{ id: string }>(`SELECT DISTINCT session_id AS id FROM bookings WHERE session_id = ANY($1) AND player_id = ANY($2) AND status = 'confirmed'`, [sIds, famIds])).forEach((r) => bookedSessions.add(r.id))
      if (eIds.length) (await db.query<{ id: string }>(`SELECT DISTINCT event_id AS id FROM event_registrations WHERE event_id = ANY($1) AND player_id = ANY($2) AND status = 'confirmed'`, [eIds, famIds])).forEach((r) => bookedEvents.add(r.id))
    }
  }
  const sessionCards: FindCard[] = shown.map((r) => {
    const o = r.offeringId ? offerings.get(r.offeringId) : undefined
    const weekly = Boolean(o?.weekdays?.length)
    const { startsAt, ...card } = r.card
    const booked = r.card.sessionId ? bookedSessions.has(r.card.sessionId) : r.card.eventId ? bookedEvents.has(r.card.eventId) : false
    return {
      ...card, booked, lessonKind: r.lessonKind, typeText: typeText(r.kind, r.capacity, weekly, r.dayCount), providerSlug: r.hostSlug,
      providerPhotoUrl: r.providerId ? photos.get(r.providerId) ?? null : r.hostSlug ? hostInfo.get(r.hostSlug)?.photoUrl ?? null : null,
      startsAt, endsAt: r.endsAt, timezone: r.timezone, rangeText: r.rangeText, occurrenceText: startsAt ? formatOccurrence(startsAt, r.endsAt, r.timezone) : null, capacity: r.capacity, spotsLeft: r.spotsLeft, availability: r.availability,
      weekly, recurrence: weekly && o ? weeklyText(o.weekdays!, o.startTime) : null, dayCount: r.dayCount, amountCents: r.amountCents, amountIsFrom: r.amountIsFrom, target: r.target,
    }
  })
  const people = await db.query<CoachChip & Level & { offersCoaching: boolean; offersHitting: boolean; area: string | null; rates: (number | null)[] }>(
    `SELECT pr.id AS "providerId", pr.slug, u.display_name AS name, u.avatar_url AS "photoUrl", pr.offers_coaching AS "offersCoaching", pr.offers_hitting AS "offersHitting",
       pr.home_area AS area, ARRAY[pr.rate_private_cents, pr.rate_semi_private_cents, pr.rate_group_cents, pr.rate_hitting_cents] AS rates,
       pl.utr_singles AS "utrSingles", pl.utr_doubles AS "utrDoubles", pl.ntrp, pl.wtn, pl.utr_profile_id AS "utrProfileId", pl.tier
     FROM providers pr JOIN users u ON u.id = pr.user_id LEFT JOIN players pl ON pl.user_id = pr.user_id
     WHERE ${FIND_PROVIDER_SQL('pr', 'COALESCE($4::timestamptz, now())')} AND ($1::text IS NULL OR pr.user_id <> $1)
       AND ($2::text IS NULL OR u.display_name ILIKE '%' || $2 || '%' OR pr.headline ILIKE '%' || $2 || '%' OR pr.home_area ILIKE '%' || $2 || '%'
            OR EXISTS (SELECT 1 FROM courts c WHERE c.provider_id = pr.id AND (c.name ILIKE '%' || $2 || '%' OR c.address ILIKE '%' || $2 || '%')))
       AND ($3::text IS NULL OR pr.home_area ILIKE '%' || $3 || '%'
            OR EXISTS (SELECT 1 FROM courts c WHERE c.provider_id = pr.id AND (c.name ILIKE '%' || $3 || '%' OR c.address ILIKE '%' || $3 || '%')))
     LIMIT 200`, [actor?.userId ?? null, text, input.area || null, fixtureTime])
  const wantsCoaching = ['private', 'semi_private', 'group'].some((k) => what.has(k as What))
  const cards: PersonCard[] = []
  for (const p of people) {
    if (!((wantsCoaching && p.offersCoaching) || (what.has('hitting') && p.offersHitting))) continue
    const next = usableSessions.find((u) => u.s.providerId === p.providerId && u.s.capacity > u.s.seatsTaken)?.s ?? null
    if (narrowed && !next) continue
    const rateIndex = (['private', 'semi_private', 'group', 'hitting'] as const).map((k, i) => (what.has(k) ? i : -1)).filter((i) => i >= 0)
    const rates = rateIndex.map((i) => p.rates[i]).filter((r): r is number => r !== null && r > 0)
    cards.push({
      providerId: p.providerId, slug: p.slug, target: { kind: 'provider', slug: p.slug, userId: null, href: `/p/${p.slug}` }, name: p.name, photoUrl: p.photoUrl, roleLabel: roleLabel(p), rating: ratingText(p), area: p.area,
      fromText: rates.length ? FIND_CARD_COPY.from.replace('{price}', formatMoney(Math.min(...rates))) : null,
      nextOpenAt: next?.startsAt ?? null,
      nextOpenText: next ? FIND_CARD_COPY.nextOpen.replace('{when}', `${formatDateTime(next.startsAt, next.timezone, { month: undefined, day: undefined, hour: undefined, minute: undefined })} ${formatTime(next.startsAt, next.timezone)}`) : null,
    })
  }
  cards.sort((a, b) => (a.nextOpenAt ? new Date(a.nextOpenAt).getTime() : Infinity) - (b.nextOpenAt ? new Date(b.nextOpenAt).getTime() : Infinity) || a.name.localeCompare(b.name))
  return {
    level: player ? { forName: player.displayName, text: ratingText(player) } : null,
    yourCoaches: await yourCoaches(db, actor),
    people: cards.slice(0, 50),
    sessions: sessionCards,
  }
}

async function listedOnly(db: Db, cards: EventCard[]): Promise<EventCard[]> {
  if (!cards.length) return cards
  const listed = new Set((await db.query<{ id: string }>(`SELECT id FROM events WHERE id = ANY($1::text[]) AND listed`, [cards.map((c) => c.id)])).map((r) => r.id))
  return cards.filter((c) => listed.has(c.id))
}

interface Slot { sessionId: string; timeText: string; title: string; priceText: string; spotsLeft: number; bookLabel: string }

export async function findPage(db: Db, actor: Actor | null, slug: string, at?: Date | null): Promise<{
  provider: PublicProvider; roleLabel: string; courts: { name: string; address: string | null }[]; prices: { label: string; priceText: string }[]
  openTimes: { date: string; label: string; slots: Slot[] }[]; groups: { offeringId: string; title: string; subtitle: string; levelText: string | null; priceText: string; nextSessionId: string | null }[]
  camps: SessionCard[]; packs: Package[]; ask: { providerId: string } | null
}> {
  const provider = await requirePublicProvider(db, slug)
  const self = actor?.providerId === provider.id
  const rates = (await maybeOne<{ semi: number | null; group: number | null }>(db,
    `SELECT rate_semi_private_cents AS semi, rate_group_cents AS "group" FROM providers WHERE id = $1`, [provider.id]))!
  const prices = ([
    ['Private', provider.ratePrivateCents], [FIND_CARD_COPY.groupSmall, rates.semi], ['Group', rates.group], [FIND_CARD_COPY.paidHitting, provider.rateHittingCents],
  ] as const).flatMap(([label, cents]) => (cents ? [{ label, priceText: formatMoney(cents) }] : []))
  const courts = await db.query<{ name: string; address: string | null }>(`SELECT id, name, address FROM courts WHERE provider_id = $1 ORDER BY name, id`, [provider.id])
  const windowWhere = at === undefined
    ? `s.starts_at > now() AND s.starts_at < now() + interval '14 days'`
    : `s.starts_at > COALESCE($2::timestamptz, now()) AND s.starts_at < COALESCE($2::timestamptz, now()) + interval '14 days'`
  const windowParams = at === undefined ? [provider.id] : [provider.id, at]
  const sessions = await db.query<SessionView>(
    `${SESSION_SELECT} WHERE s.provider_id = $1 AND s.status = 'scheduled' AND o.status = 'active' AND o.visibility = 'public'
       AND ${windowWhere} AND ${COACH_FREE_SQL} ORDER BY s.starts_at, s.id`, windowParams)
  const days = new Map<string, { date: string; label: string; slots: Slot[] }>()
  for (const s of sessions) {
    const spotsLeft = Math.max(0, s.capacity - s.seatsTaken)
    if (!spotsLeft) continue
    const date = zonedParts(new Date(s.startsAt), s.timezone).date
    const day = days.get(date) ?? { date, label: formatDateTime(s.startsAt, s.timezone, { hour: undefined, minute: undefined }), slots: [] }
    day.slots.push({ sessionId: s.id, timeText: formatTime(s.startsAt, s.timezone), title: s.kind === 'hitting' ? FIND_CARD_COPY.paidHitting : s.title, priceText: priceText(s.priceCents), spotsLeft, bookLabel: FIND_CARD_COPY.book })
    days.set(date, day)
  }
  const nextWhere = at === undefined
    ? `s.starts_at > now()`
    : `s.starts_at > COALESCE($2::timestamptz, now())`
  const groups = await db.query<{ offeringId: string; title: string; weekdays: number[]; startTime: string; levelSystem: SessionView['levelSystem']; levelMin: number | null; levelMax: number | null; levelTiers: SessionView['levelTiers']; priceCents: number; nextSessionId: string | null }>(
    `SELECT o.id AS "offeringId", o.title, o.repeat_weekdays AS weekdays, o.start_time::text AS "startTime", o.level_system AS "levelSystem", o.level_min::float AS "levelMin",
       o.level_max::float AS "levelMax", o.level_tiers AS "levelTiers", o.price_cents AS "priceCents",
       (SELECT s.id FROM sessions s WHERE s.offering_id = o.id AND s.status = 'scheduled' AND ${nextWhere} ORDER BY s.starts_at, s.id LIMIT 1) AS "nextSessionId"
     FROM offerings o WHERE o.provider_id = $1 AND o.kind = 'group' AND o.status = 'active' AND o.visibility = 'public' AND cardinality(o.repeat_weekdays) > 0
     ORDER BY o.title, o.id`, windowParams)
  return {
    provider, roleLabel: roleLabel(provider), courts, prices,
    openTimes: [...days.values()],
    groups: groups.map((g) => ({ offeringId: g.offeringId, title: g.title, subtitle: weeklyText(g.weekdays, g.startTime), levelText: levelLimitLabel(g.levelSystem, g.levelMin, g.levelMax, g.levelTiers), priceText: priceText(g.priceCents), nextSessionId: g.nextSessionId })),
    camps: (await listedOnly(db, await eventCards(db, provider.id))).map((e) => eventCard(e, false)).map(({ startsAt: _s, ...card }) => ({ ...card, startsAt: null })),
    packs: await listPackages(db, provider.id, { activeOnly: true }),
    ask: self ? null : { providerId: provider.id },
  }
}
