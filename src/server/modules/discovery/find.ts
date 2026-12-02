import { z } from 'zod'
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
import { formatDateTime, formatTime, zonedParts } from '@/lib/time'

const WHAT = ['private', 'semi_private', 'group', 'hitting', 'camp', 'tournament'] as const
type What = typeof WHAT[number]

export const findSearchInput = z.object({
  what: z.array(z.enum(WHAT)).max(6).optional(),
  forPlayerId: z.string().optional(),
  matchLevel: z.boolean().default(true),
  days: z.array(z.number().int().min(0).max(6)).max(7).optional(),
  times: z.array(z.enum(['morning', 'afternoon', 'evening'])).max(3).optional(),
  q: z.string().trim().max(80).optional(),
  area: z.string().trim().max(80).optional(),
  maxPriceCents: z.number().int().min(0).max(1_000_000).optional(),
})

interface CoachChip { providerId: string; slug: string; name: string; photoUrl: string | null }

interface PersonCard extends CoachChip { roleLabel: string; rating: string | null; area: string | null; fromText: string | null; nextOpenText: string | null; nextOpenAt: Date | null }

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

async function eventFit(db: Db, card: EventCard, player: Player | null): Promise<Fit> {
  if (!player) return 'fits'
  const row = await getEventRow(db, card.id)
  if (!row) return 'no'
  const options = await listOptions(db, row)
  const ageOnDate = row.kind === 'match' && card.startDate ? `${card.startDate.slice(0, 4)}-12-31` : card.startDate
  const what = row.kind === 'match' ? 'division' as const : 'camp' as const
  const fits = options.some((o) => eligibilityFor(limitsFor(row, o), player, { ageOnDate, seatsLeft: Math.max(1, o.seatsLeft), open: true, alreadyRegistered: false, what }).eligible)
  return fits ? 'fits' : 'no'
}

function sessionCard(s: SessionView, needsOk: boolean): SessionCard {
  const spotsLeft = Math.max(0, s.capacity - s.seatsTaken)
  return {
    kind: 'session', sessionId: s.id, eventId: null, title: s.title, providerName: s.providerName, whenText: formatDateTime(s.startsAt, s.timezone),
    levelText: levelLimitLabel(s.levelSystem, s.levelMin, s.levelMax, s.levelTiers), kidsOnly: s.audience === 'juniors',
    spotsText: spotsLeft > 0 ? count(FIND_CARD_COPY.spotsLeft, spotsLeft) : FIND_CARD_COPY.fullWaitlist, priceText: priceText(s.priceCents),
    needsOk: needsOk ? FIND_CARD_COPY.needsOk.replace('{coach}', first(s.providerName)) : null, link: `/s/${s.id}`, startsAt: s.startsAt,
  }
}

function eventCard(e: EventCard, needsOk: boolean): SessionCard {
  const host = e.hosts[0]?.name ?? ''
  const level = e.levels[0]
  return {
    kind: e.kind === 'camp' ? 'camp' : 'tournament', sessionId: null, eventId: e.id, title: e.title, providerName: host,
    whenText: e.startDate && e.endDate ? eventDateRange(e.startDate, e.endDate) : '', levelText: level ? levelLimitLabel(level.system, level.min, level.max, level.tiers) : null,
    kidsOnly: e.audience === 'juniors', spotsText: e.spotsLeft === null ? null : e.spotsLeft > 0 ? count(FIND_CARD_COPY.spotsLeft, e.spotsLeft) : FIND_CARD_COPY.fullWaitlist,
    priceText: e.priceFromCents > 0 ? FIND_CARD_COPY.from.replace('{price}', formatMoney(e.priceFromCents)) : FIND_CARD_COPY.free,
    needsOk: needsOk ? FIND_CARD_COPY.needsOk.replace('{coach}', first(host)) : null, link: `/e/${e.id}`, startsAt: e.firstStartsAt,
  }
}

async function searchPlayer(db: Db, actor: Actor | null, forPlayerId?: string): Promise<Player | null> {
  if (!actor) return null
  return forPlayerId ? requireManagedPlayer(db, actor, forPlayerId) : getPlayer(db, actor.playerId)
}

async function yourCoaches(db: Db, actor: Actor | null): Promise<CoachChip[]> {
  if (!actor) return []
  return db.query<CoachChip>(
    `SELECT DISTINCT pr.id AS "providerId", pr.slug, u.display_name AS name, u.avatar_url AS "photoUrl"
     FROM clients c JOIN players p ON p.id = c.player_id JOIN providers pr ON pr.id = c.provider_id JOIN users u ON u.id = pr.user_id
     WHERE c.status = 'active' AND p.removed_at IS NULL AND (p.user_id = $1 OR p.guardian_user_id = $1) AND pr.user_id <> $1 ORDER BY name`, [actor.userId])
}

const KIND_OF: Record<string, What> = { private: 'private', semi_private: 'semi_private', group: 'group', hitting: 'hitting' }

export async function findSearch(db: Db, actor: Actor | null, input: z.output<typeof findSearchInput>) {
  const player = await searchPlayer(db, actor, input.forPlayerId)
  const what = new Set<What>(input.what?.length ? input.what : WHAT)
  const narrowed = Boolean(input.what?.length || input.days?.length || input.times?.length || input.maxPriceCents !== undefined)
  const affordable = (cents: number) => input.maxPriceCents === undefined || cents <= input.maxPriceCents
  const text = input.q || null
  const sessions = await db.query<SessionView>(
    `${SESSION_SELECT}
     WHERE ${LISTED_SESSION_SQL('pr', 's')} AND s.status = 'scheduled' AND s.starts_at > now() AND s.starts_at < now() + interval '14 days'
       AND o.status = 'active' AND o.visibility = 'public' AND ${COACH_FREE_SQL}
       AND ($1::text IS NULL OR pr.user_id <> $1)
       AND ($2::text IS NULL OR o.title ILIKE '%' || $2 || '%' OR u.display_name ILIKE '%' || $2 || '%' OR pr.home_area ILIKE '%' || $2 || '%'
            OR c.name ILIKE '%' || $2 || '%' OR c.address ILIKE '%' || $2 || '%' OR o.location_name ILIKE '%' || $2 || '%')
       AND ($3::text IS NULL OR pr.home_area ILIKE '%' || $3 || '%' OR c.name ILIKE '%' || $3 || '%' OR c.address ILIKE '%' || $3 || '%' OR o.location_name ILIKE '%' || $3 || '%')
     ORDER BY s.starts_at LIMIT 400`, [actor?.userId ?? null, text, input.area || null])
  const usable: { s: SessionView; needsOk: boolean }[] = []
  for (const s of sessions) {
    if (!what.has(KIND_OF[s.kind]) || !affordable(s.priceCents) || !fitsWhen(s.startsAt, s.timezone, input.days, input.times)) continue
    const f = await fit(db, s, player)
    if (f === 'no' || (f === 'needsOk' && input.matchLevel)) continue
    usable.push({ s, needsOk: f === 'needsOk' })
  }
  const cardKinds = new Set(input.what?.length ? input.what : ['semi_private', 'group'])
  const sessionCards = usable.filter((u) => cardKinds.has(KIND_OF[u.s.kind])).map((u) => sessionCard(u.s, u.needsOk))
  const eventKinds = (['camp', 'tournament'] as const).filter((k) => what.has(k))
  const ownSlug = actor?.providerId ? (await maybeOne<{ slug: string }>(db, `SELECT slug FROM providers WHERE id = $1`, [actor.providerId]))?.slug ?? null : null
  for (const kind of eventKinds) {
    for (const e of await findEvents(db, { kind: kind === 'camp' ? 'camp' : 'match', area: input.area, query: input.q })) {
      if (ownSlug && e.hosts.some((h) => h.slug === ownSlug)) continue
      if (!affordable(e.priceFromCents) || (e.firstStartsAt && !fitsWhen(e.firstStartsAt, e.timezone, input.days, input.times))) continue
      const f = await eventFit(db, e, player)
      if (f === 'no' || (f === 'needsOk' && input.matchLevel)) continue
      sessionCards.push(eventCard(e, f === 'needsOk'))
    }
  }
  sessionCards.sort((a, b) => (a.startsAt ? new Date(a.startsAt).getTime() : Infinity) - (b.startsAt ? new Date(b.startsAt).getTime() : Infinity))
  const people = await db.query<CoachChip & Level & { offersCoaching: boolean; offersHitting: boolean; area: string | null; rates: (number | null)[] }>(
    `SELECT pr.id AS "providerId", pr.slug, u.display_name AS name, u.avatar_url AS "photoUrl", pr.offers_coaching AS "offersCoaching", pr.offers_hitting AS "offersHitting",
       pr.home_area AS area, ARRAY[pr.rate_private_cents, pr.rate_semi_private_cents, pr.rate_group_cents, pr.rate_hitting_cents] AS rates,
       pl.utr_singles AS "utrSingles", pl.utr_doubles AS "utrDoubles", pl.ntrp, pl.wtn, pl.utr_profile_id AS "utrProfileId", pl.tier
     FROM providers pr JOIN users u ON u.id = pr.user_id LEFT JOIN players pl ON pl.user_id = pr.user_id
     WHERE ${FIND_PROVIDER_SQL('pr')} AND ($1::text IS NULL OR pr.user_id <> $1)
       AND ($2::text IS NULL OR u.display_name ILIKE '%' || $2 || '%' OR pr.headline ILIKE '%' || $2 || '%' OR pr.home_area ILIKE '%' || $2 || '%'
            OR EXISTS (SELECT 1 FROM courts c WHERE c.provider_id = pr.id AND (c.name ILIKE '%' || $2 || '%' OR c.address ILIKE '%' || $2 || '%')))
       AND ($3::text IS NULL OR pr.home_area ILIKE '%' || $3 || '%'
            OR EXISTS (SELECT 1 FROM courts c WHERE c.provider_id = pr.id AND (c.name ILIKE '%' || $3 || '%' OR c.address ILIKE '%' || $3 || '%')))
     LIMIT 200`, [actor?.userId ?? null, text, input.area || null])
  const wantsCoaching = ['private', 'semi_private', 'group'].some((k) => what.has(k as What))
  const cards: PersonCard[] = []
  for (const p of people) {
    if (!((wantsCoaching && p.offersCoaching) || (what.has('hitting') && p.offersHitting))) continue
    const next = usable.find((u) => u.s.providerId === p.providerId && u.s.capacity > u.s.seatsTaken)?.s ?? null
    if (narrowed && !next) continue
    const rateIndex = (['private', 'semi_private', 'group', 'hitting'] as const).map((k, i) => (what.has(k) ? i : -1)).filter((i) => i >= 0)
    const rates = rateIndex.map((i) => p.rates[i]).filter((r): r is number => r !== null && r > 0)
    cards.push({
      providerId: p.providerId, slug: p.slug, name: p.name, photoUrl: p.photoUrl, roleLabel: roleLabel(p), rating: ratingText(p), area: p.area,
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
    sessions: sessionCards.slice(0, 50).map(({ startsAt: _s, ...card }) => card),
  }
}

async function listedOnly(db: Db, cards: EventCard[]): Promise<EventCard[]> {
  if (!cards.length) return cards
  const listed = new Set((await db.query<{ id: string }>(`SELECT id FROM events WHERE id = ANY($1::text[]) AND listed`, [cards.map((c) => c.id)])).map((r) => r.id))
  return cards.filter((c) => listed.has(c.id))
}

interface Slot { sessionId: string; timeText: string; title: string; priceText: string; spotsLeft: number; bookLabel: string }

export async function findPage(db: Db, actor: Actor | null, slug: string): Promise<{
  provider: PublicProvider; roleLabel: string; courts: { name: string; address: string | null }[]; prices: { label: string; priceText: string }[]
  openTimes: { date: string; label: string; slots: Slot[] }[]; groups: { offeringId: string; title: string; subtitle: string; levelText: string | null; priceText: string; nextSessionId: string | null }[]
  camps: SessionCard[]; packs: Package[]; ask: { providerId: string } | null
}> {
  const provider = await requirePublicProvider(db, slug)
  const self = actor?.providerId === provider.id
  const rates = (await maybeOne<{ semi: number | null; group: number | null }>(db,
    `SELECT rate_semi_private_cents AS semi, rate_group_cents AS "group" FROM providers WHERE id = $1`, [provider.id]))!
  const prices = ([
    ['Private', provider.ratePrivateCents], ['Semi-private', rates.semi], ['Group', rates.group], [FIND_CARD_COPY.paidHitting, provider.rateHittingCents],
  ] as const).flatMap(([label, cents]) => (cents ? [{ label, priceText: formatMoney(cents) }] : []))
  const courts = await db.query<{ name: string; address: string | null }>(`SELECT name, address FROM courts WHERE provider_id = $1 ORDER BY name`, [provider.id])
  const sessions = await db.query<SessionView>(
    `${SESSION_SELECT} WHERE s.provider_id = $1 AND s.status = 'scheduled' AND o.status = 'active' AND o.visibility = 'public'
       AND s.starts_at > now() AND s.starts_at < now() + interval '14 days' AND ${COACH_FREE_SQL} ORDER BY s.starts_at`, [provider.id])
  const days = new Map<string, { date: string; label: string; slots: Slot[] }>()
  for (const s of sessions) {
    const spotsLeft = Math.max(0, s.capacity - s.seatsTaken)
    if (!spotsLeft) continue
    const date = zonedParts(new Date(s.startsAt), s.timezone).date
    const day = days.get(date) ?? { date, label: formatDateTime(s.startsAt, s.timezone, { hour: undefined, minute: undefined }), slots: [] }
    day.slots.push({ sessionId: s.id, timeText: formatTime(s.startsAt, s.timezone), title: s.kind === 'hitting' ? FIND_CARD_COPY.paidHitting : s.title, priceText: priceText(s.priceCents), spotsLeft, bookLabel: FIND_CARD_COPY.book })
    days.set(date, day)
  }
  const groups = await db.query<{ offeringId: string; title: string; weekdays: number[]; startTime: string; levelSystem: SessionView['levelSystem']; levelMin: number | null; levelMax: number | null; levelTiers: SessionView['levelTiers']; priceCents: number; nextSessionId: string | null }>(
    `SELECT o.id AS "offeringId", o.title, o.repeat_weekdays AS weekdays, o.start_time::text AS "startTime", o.level_system AS "levelSystem", o.level_min::float AS "levelMin",
       o.level_max::float AS "levelMax", o.level_tiers AS "levelTiers", o.price_cents AS "priceCents",
       (SELECT s.id FROM sessions s WHERE s.offering_id = o.id AND s.status = 'scheduled' AND s.starts_at > now() ORDER BY s.starts_at LIMIT 1) AS "nextSessionId"
     FROM offerings o WHERE o.provider_id = $1 AND o.kind = 'group' AND o.status = 'active' AND o.visibility = 'public' AND cardinality(o.repeat_weekdays) > 0
     ORDER BY o.title`, [provider.id])
  return {
    provider, roleLabel: roleLabel(provider), courts, prices,
    openTimes: [...days.values()],
    groups: groups.map((g) => ({ offeringId: g.offeringId, title: g.title, subtitle: weeklyText(g.weekdays, g.startTime), levelText: levelLimitLabel(g.levelSystem, g.levelMin, g.levelMax, g.levelTiers), priceText: priceText(g.priceCents), nextSessionId: g.nextSessionId })),
    camps: (await listedOnly(db, await eventCards(db, provider.id))).map((e) => eventCard(e, false)).map(({ startsAt: _s, ...card }) => ({ ...card, startsAt: null })),
    packs: await listPackages(db, provider.id, { activeOnly: true }),
    ask: self ? null : { providerId: provider.id },
  }
}
