import { TIERS, type Tier } from '@/lib/format'
import { formatSessionRange } from '@/lib/time'
import { maybeOne, type Db } from '../../db'
import { fail } from '../../errors'
import { newId } from '../../ids'
import { enqueue } from '../notifications/outbox'
import { playerRatings, type Rating } from '../users/players'
import { firstRound, nextPowerOfTwo, roundLabel, roundRobin, scoreLabel, standings, type Format, type Outcome, type SetScore } from './bracket'
import { requireEventRow, type EventRow } from './events'

export interface DrawEntry {
  key: string; names: string[]; ratings: Rating[][]; tiers: (Tier | null)[]; seedRating: number | null; seed: number | null
  registrationIds: string[]; noPhotos?: boolean[]
}
export interface MatchView {
  id: string; round: number; roundLabel: string; position: number; a: DrawEntry | null; b: DrawEntry | null
  startsAt: Date | null; courtLabel: string | null; status: 'pending' | 'scheduled' | 'completed'
  outcome: Outcome | null; sets: SetScore[] | null; matchTiebreak: { a: number; b: number } | null; winner: 'a' | 'b' | null; scoreLabel: string | null
}
export interface DrawView {
  eventId: string; optionId: string; divisionLabel: string; timezone: string; format: Format; status: 'draft' | 'published'; entries: DrawEntry[]
  rounds: { round: number; label: string; matches: MatchView[] }[]
  standings: { entry: DrawEntry; played: number; wins: number; losses: number; setsWon: number; setsLost: number; gamesWon: number; gamesLost: number; rank: number }[] | null
  permissions: { canRunDraw: boolean; canScore: boolean }
}

const BYE: DrawEntry = { key: 'bye', names: ['Bye'], ratings: [], tiers: [], seedRating: null, seed: null, registrationIds: [] }

interface Division { id: string; eventId: string; label: string; format: 'singles' | 'doubles' | null; levelSystem: 'utr' | 'ntrp' | 'wtn' | null }

export async function requireDivision(db: Db, optionId: string): Promise<Division & { event: EventRow }> {
  const d = await maybeOne<Division>(db,
    `SELECT id, event_id AS "eventId", label, format, level_system AS "levelSystem" FROM event_options WHERE id = $1`, [optionId])
  if (!d || !d.format) throw fail.notFound('Division')
  return { ...d, event: await requireEventRow(db, d.eventId) }
}

interface EntrantRow {
  id: string; partnerId: string | null; playerName: string; junior: boolean; photoConsent: boolean; seed: number | null; bookedBy: string
  utrSingles: number | null; utrDoubles: number | null; ntrp: number | null; wtn: number | null; utrProfileId: string | null; tier: Tier | null
}

async function entrants(db: Db, optionId: string, seeded: boolean): Promise<EntrantRow[]> {
  return db.query<EntrantRow>(
    `SELECT r.id, r.partner_registration_id AS "partnerId", r.player_name AS "playerName", p.guardian_user_id IS NOT NULL AS junior,
       r.photo_consent AS "photoConsent", r.seed, r.booked_by_user_id AS "bookedBy",
       p.utr_singles AS "utrSingles", p.utr_doubles AS "utrDoubles", p.ntrp, p.wtn, p.utr_profile_id AS "utrProfileId", p.tier
     FROM event_registrations r LEFT JOIN players p ON p.id = r.player_id
     WHERE r.option_id = $1 AND ${seeded ? 'r.seed IS NOT NULL' : `r.status = 'confirmed'`} ORDER BY r.created_at, r.id`, [optionId])
}

export const publicName = (name: string) => {
  const [first, ...rest] = name.trim().split(/\s+/)
  return rest.length ? `${first} ${rest[rest.length - 1][0]}.` : first
}

function ratingFor(e: EntrantRow, system: 'utr' | 'ntrp' | 'wtn', doubles: boolean): number | null {
  if (system === 'utr') return (doubles ? e.utrDoubles ?? e.utrSingles : e.utrSingles ?? e.utrDoubles) ?? null
  return e[system] ?? null
}

async function divisionEntries(db: Db, d: Division, opts: { seeded?: boolean } = {}): Promise<{ entries: DrawEntry[]; unpaired: EntrantRow[] }> {
  const rows = await entrants(db, d.id, Boolean(opts.seeded))
  const doubles = d.format === 'doubles'
  const system = d.levelSystem ?? 'utr'
  const byId = new Map(rows.map((r) => [r.id, r]))
  const seen = new Set<string>()
  const entries: DrawEntry[] = []
  const unpaired: EntrantRow[] = []
  for (const r of rows) {
    if (seen.has(r.id)) continue
    const team = doubles ? (r.partnerId && byId.get(r.partnerId) ? [r, byId.get(r.partnerId)!] : null) : [r]
    if (!team) { unpaired.push(r); continue }
    team.forEach((t) => seen.add(t.id))
    team.sort((a, b) => a.id.localeCompare(b.id))
    const values = team.map((t) => ratingFor(t, system, doubles)).filter((v): v is number => v !== null)
    entries.push({
      key: team.map((t) => t.id).join('+'), names: team.map((t) => t.playerName), ratings: team.map((t) => playerRatings(t)), tiers: team.map((t) => t.tier),
      seedRating: values.length === team.length ? Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 100) / 100 : null,
      seed: team[0].seed, registrationIds: team.map((t) => t.id), noPhotos: team.map((t) => !t.photoConsent),
    })
  }
  return { entries, unpaired }
}

function seedByRating(entries: DrawEntry[], system: 'utr' | 'ntrp' | 'wtn'): DrawEntry[] {
  const tierRank = (e: DrawEntry) => Math.max(...e.tiers.map((t) => (t ? TIERS.indexOf(t) : -1)))
  const shuffled = shuffle(entries)
  return shuffled.sort((x, y) => {
    if (x.seedRating !== null && y.seedRating !== null) return system === 'wtn' ? x.seedRating - y.seedRating : y.seedRating - x.seedRating
    if (x.seedRating !== null) return -1
    if (y.seedRating !== null) return 1
    return tierRank(y) - tierRank(x)
  })
}

function shuffle<T>(list: T[]): T[] {
  const a = [...list]
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]] }
  return a
}

async function buildMatches(db: Db, optionId: string, format: Format, seeded: DrawEntry[]): Promise<void> {
  await db.query(`DELETE FROM event_matches WHERE option_id = $1`, [optionId])
  for (const [i, e] of seeded.entries()) await db.query(`UPDATE event_registrations SET seed = $2 WHERE id = ANY($1)`, [e.registrationIds, i + 1])
  if (format === 'round_robin') {
    for (const [r, matches] of roundRobin(seeded).entries()) {
      for (const [p, [a, b]] of matches.entries()) {
        await db.query(`INSERT INTO event_matches (id, option_id, round, position, entry_a, entry_b) VALUES ($1, $2, $3, $4, $5, $6)`, [newId('mat'), optionId, r + 1, p + 1, a.key, b.key])
      }
    }
    return
  }
  const size = nextPowerOfTwo(seeded.length)
  const rounds = Math.log2(size)
  const ids: string[][] = []
  for (let r = rounds; r >= 1; r--) {
    ids[r] = []
    const count = size / 2 ** r
    for (let p = 1; p <= count; p++) {
      const id = newId('mat')
      const next = r < rounds ? ids[r + 1][Math.ceil(p / 2) - 1] : null
      await db.query(`INSERT INTO event_matches (id, option_id, round, position, next_match_id, next_slot) VALUES ($1, $2, $3, $4, $5, $6)`,
        [id, optionId, r, p, next, next ? (p % 2 ? 'a' : 'b') : null])
      ids[r].push(id)
    }
  }
  for (const [p, [a, b]] of firstRound(seeded).entries()) {
    await db.query(`UPDATE event_matches SET entry_a = $2, entry_b = $3 WHERE id = $1`, [ids[1][p], a?.key ?? 'bye', b?.key ?? 'bye'])
    if (!a || !b) {
      const winner = a ? 'a' : 'b'
      await db.query(`UPDATE event_matches SET status = 'completed', outcome = 'bye', winner = $2 WHERE id = $1`, [ids[1][p], winner])
      await advance(db, ids[1][p])
    }
  }
}

async function advance(db: Db, matchId: string): Promise<void> {
  const m = await maybeOne<{ next: string | null; slot: 'a' | 'b' | null; winner: 'a' | 'b' | null; a: string | null; b: string | null }>(db,
    `SELECT next_match_id AS next, next_slot AS slot, winner, entry_a AS a, entry_b AS b FROM event_matches WHERE id = $1`, [matchId])
  if (!m?.next || !m.slot) return
  const key = m.winner === 'a' ? m.a : m.winner === 'b' ? m.b : null
  await db.query(`UPDATE event_matches SET entry_${m.slot} = $2, updated_at = now() WHERE id = $1`, [m.next, key])
  const next = await requireMatch(db, m.next)
  if (next.status === 'completed' || !next.a || !next.b) return
  const [aOut, bOut] = [await isOut(db, next.a), await isOut(db, next.b)]
  if (aOut !== bOut) {
    await db.query(`UPDATE event_matches SET status = 'completed', outcome = 'walkover', winner = $2, updated_at = now() WHERE id = $1`, [next.id, aOut ? 'b' : 'a'])
    await advance(db, next.id)
  }
}

async function isOut(db: Db, key: string): Promise<boolean> {
  if (key === 'bye') return false
  return Boolean(await maybeOne(db, `SELECT 1 FROM event_registrations WHERE id = ANY($1) AND status IN ('withdrawn','cancelled','expired')`, [key.split('+')]))
}

export async function generateDraw(db: Db, d: Division & { event: EventRow }, format: Format, seeding: 'rating' | 'random'): Promise<void> {
  const draw = await maybeOne<{ status: string }>(db, `SELECT status FROM event_draws WHERE option_id = $1`, [d.id])
  if (draw?.status === 'published') throw fail.conflict('The draw is published. Results are entered on it now.', { reason: 'draw_published' })
  const [{ paying }] = await db.query<{ paying: number }>(`SELECT count(*)::int AS paying FROM event_registrations WHERE option_id = $1 AND status IN ('held','offered')`, [d.id])
  if (paying) throw fail.conflict(`${paying} ${paying === 1 ? 'entry is' : 'entries are'} still paying or deciding on an offered spot. Wait for them to finish or expire.`, { reason: 'entries_paying', count: paying })
  await db.query(`UPDATE event_registrations SET seed = NULL WHERE option_id = $1`, [d.id])
  const { entries, unpaired } = await divisionEntries(db, d)
  if (unpaired.length) throw fail.conflict(`${unpaired.length} player${unpaired.length === 1 ? ' has' : 's have'} no partner yet. Pair or remove them first.`, { reason: 'unpaired_entries' })
  if (entries.length < 2) throw fail.conflict('A draw needs at least two entries.', { reason: 'too_few_entries' })
  const seeded = seeding === 'random' ? shuffle(entries) : seedByRating(entries, d.levelSystem ?? 'utr')
  await db.query(
    `INSERT INTO event_draws (option_id, format, seeding, size) VALUES ($1, $2, $3, $4)
     ON CONFLICT (option_id) DO UPDATE SET format = $2, seeding = $3, size = $4, generated_at = now()`, [d.id, format, seeding, entries.length])
  await buildMatches(db, d.id, format, seeded)
  await db.query(`UPDATE event_registrations SET status = 'expired', offer_expires_at = NULL, updated_at = now() WHERE option_id = $1 AND status IN ('waitlisted','offered')`, [d.id])
}

export async function setSeeds(db: Db, d: Division, order: string[]): Promise<void> {
  const draw = await maybeOne<{ status: string; format: Format }>(db, `SELECT status, format FROM event_draws WHERE option_id = $1`, [d.id])
  if (!draw) throw fail.conflict('Generate the draw first.', { reason: 'no_draw' })
  if (draw.status === 'published') throw fail.conflict('The draw is published.', { reason: 'draw_published' })
  const { entries } = await divisionEntries(db, d, { seeded: true })
  const byKey = new Map(entries.map((e) => [e.key, e]))
  if (order.length !== entries.length || new Set(order).size !== order.length || order.some((k) => !byKey.has(k))) {
    throw fail.badRequest('List every entry exactly once.', { reason: 'seeds_invalid' })
  }
  await db.query(`UPDATE event_draws SET seeding = 'manual', generated_at = now() WHERE option_id = $1`, [d.id])
  await buildMatches(db, d.id, draw.format, order.map((k) => byKey.get(k)!))
}

export async function publishDraw(db: Db, d: Division & { event: EventRow }): Promise<void> {
  const rows = await db.query(`UPDATE event_draws SET status = 'published', published_at = now() WHERE option_id = $1 AND status = 'draft' RETURNING option_id`, [d.id])
  if (!rows.length) throw fail.conflict('There’s no draft draw to publish.', { reason: 'no_draw' })
  const people = await db.query<{ userId: string }>(`SELECT DISTINCT booked_by_user_id AS "userId" FROM event_registrations WHERE option_id = $1 AND status = 'confirmed'`, [d.id])
  for (const p of people) {
    await enqueue(db, { userId: p.userId, kind: 'draw.published', title: `Draw is out: ${d.event.title}`, body: `${d.label}. See who you play and when.`,
      link: `/e/${d.eventId}/draws/${d.id}`, dedupeKey: `draw.published:${d.id}:${p.userId}` })
  }
}

const bookersOf = async (db: Db, keys: (string | null)[]) => {
  const ids = keys.filter((k): k is string => Boolean(k) && k !== 'bye').flatMap((k) => k.split('+'))
  if (!ids.length) return []
  return db.query<{ userId: string; whose: string; you: boolean }>(
    `SELECT DISTINCT r.booked_by_user_id AS "userId", r.player_name AS whose, (p.user_id IS NOT DISTINCT FROM r.booked_by_user_id) AS you
     FROM event_registrations r LEFT JOIN players p ON p.id = r.player_id WHERE r.id = ANY($1)`, [ids])
}
const whoseMatch = (b: { whose: string; you: boolean }) => (b.you ? 'Your match' : `${b.whose.trim().split(/\s+/)[0] || b.whose}’s match`)

interface MatchRow { id: string; optionId: string; round: number; position: number; a: string | null; b: string | null; next: string | null; slot: 'a' | 'b' | null; startsAt: Date | null; court: string | null; status: MatchView['status']; outcome: Outcome | null; sets: SetScore[] | null; tb: { a: number; b: number } | null; winner: 'a' | 'b' | null }
const MATCH_COLUMNS = `id, option_id AS "optionId", round, position, entry_a AS a, entry_b AS b, next_match_id AS next, next_slot AS slot, starts_at AS "startsAt",
  court_label AS court, status, outcome, sets, match_tiebreak AS tb, winner`

export async function requireMatch(db: Db, matchId: string): Promise<MatchRow> {
  const m = await maybeOne<MatchRow>(db, `SELECT ${MATCH_COLUMNS} FROM event_matches WHERE id = $1`, [matchId])
  if (!m) throw fail.notFound('Match')
  return m
}

export async function scheduleMatch(db: Db, m: MatchRow, d: Division & { event: EventRow }, startsAt: Date | null, court: string | null): Promise<void> {
  await db.query(`UPDATE event_matches SET starts_at = $2, court_label = $3, status = CASE WHEN status = 'completed' THEN status WHEN $2::timestamptz IS NULL THEN 'pending' ELSE 'scheduled' END, updated_at = now() WHERE id = $1`,
    [m.id, startsAt, court])
  const changed = String(m.startsAt ?? '') !== String(startsAt ?? '') || (m.court ?? null) !== court
  const published = await maybeOne(db, `SELECT 1 FROM event_draws WHERE option_id = $1 AND status = 'published'`, [m.optionId])
  if (changed && published && startsAt) {
    const when = `${formatSessionRange(startsAt, new Date(startsAt.getTime() + 90 * 60_000), d.event.timezone).split(' – ')[0]}${court ? ` · ${court}` : ''}`
    for (const b of await bookersOf(db, [m.a, m.b])) {
      await enqueue(db, { userId: b.userId, kind: 'match.scheduled', title: d.event.title, body: `${whoseMatch(b)}: ${d.label} · ${when}.`,
        link: `/e/${d.eventId}/draws/${d.id}`, dedupeKey: `match.scheduled:${m.id}:${b.userId}:${b.whose}:${startsAt.toISOString()}:${court ?? ''}` })
    }
  }
}

function validateSets(sets: SetScore[] | null | undefined, winner: 'a' | 'b', outcome: Outcome, tb: { a: number; b: number } | null | undefined): void {
  if (outcome === 'walkover' || outcome === 'default') return
  if (!sets?.length) throw fail.badRequest('Enter the set scores.', { reason: 'score_invalid' })
  for (const s of sets) if (s.a < 0 || s.b < 0 || s.a > 7 || s.b > 7 || (s.a === s.b && !(outcome === 'retired'))) throw fail.badRequest('Check the set scores.', { reason: 'score_invalid' })
  if (outcome === 'completed') {
    const won = (side: 'a' | 'b') => sets.filter((s) => (side === 'a' ? s.a > s.b : s.b > s.a)).length + (tb ? ((side === 'a' ? tb.a > tb.b : tb.b > tb.a) ? 1 : 0) : 0)
    if (won(winner) <= won(winner === 'a' ? 'b' : 'a')) throw fail.badRequest('The winner has to win more sets.', { reason: 'score_invalid' })
  }
}

export async function recordResult(db: Db, m: MatchRow, input: { outcome: Exclude<Outcome, 'bye'>; winner: 'a' | 'b'; sets?: SetScore[] | null; matchTiebreak?: { a: number; b: number } | null }, byUserId: string): Promise<void> {
  if (!m.a || !m.b || m.a === 'bye' || m.b === 'bye') throw fail.conflict('Both sides have to be known first.', { reason: 'match_not_ready' })
  if (m.next) {
    const next = await requireMatch(db, m.next)
    if (next.status === 'completed' && m.status === 'completed') throw fail.conflict('The next match already has a result; clear that first.', { reason: 'next_match_played' })
  }
  validateSets(input.sets, input.winner, input.outcome, input.matchTiebreak)
  await db.query(`UPDATE event_matches SET status = 'completed', outcome = $2, winner = $3, sets = $4, match_tiebreak = $5, updated_by_user_id = $6, updated_at = now() WHERE id = $1`,
    [m.id, input.outcome, input.winner, input.sets ? JSON.stringify(input.sets) : null, input.matchTiebreak ? JSON.stringify(input.matchTiebreak) : null, byUserId])
  await advance(db, m.id)
}

export async function clearResult(db: Db, m: MatchRow): Promise<void> {
  if (m.outcome === 'bye') throw fail.conflict('A bye can’t be cleared.', { reason: 'not_allowed' })
  if (m.next) {
    const next = await requireMatch(db, m.next)
    if (next.status === 'completed') throw fail.conflict('The next match already has a result; clear that first.', { reason: 'next_match_played' })
    await db.query(`UPDATE event_matches SET entry_${m.slot} = NULL WHERE id = $1`, [m.next])
  }
  await db.query(`UPDATE event_matches SET status = CASE WHEN starts_at IS NULL THEN 'pending' ELSE 'scheduled' END, outcome = NULL, winner = NULL, sets = NULL, match_tiebreak = NULL, updated_at = now() WHERE id = $1`, [m.id])
}

export async function walkoverFor(db: Db, registrationId: string): Promise<void> {
  const matches = await db.query<MatchRow>(
    `SELECT ${MATCH_COLUMNS} FROM event_matches WHERE status <> 'completed' AND (entry_a LIKE '%' || $1 || '%' OR entry_b LIKE '%' || $1 || '%') ORDER BY round, id`, [registrationId])
  for (const m of matches) {
    const out: 'a' | 'b' = m.a?.includes(registrationId) ? 'a' : 'b'
    const other = out === 'a' ? m.b : m.a
    if (!other || other === 'bye') continue
    await db.query(`UPDATE event_matches SET status = 'completed', outcome = 'walkover', winner = $2, updated_at = now() WHERE id = $1`, [m.id, out === 'a' ? 'b' : 'a'])
    await advance(db, m.id)
  }
}

export async function drawView(db: Db, d: Division & { event: EventRow }, viewer: { isHost: boolean; ownRegistrationIds: string[]; canRunDraw: boolean; canScore: boolean }): Promise<DrawView> {
  const draw = await maybeOne<{ format: Format; status: 'draft' | 'published' }>(db, `SELECT format, status FROM event_draws WHERE option_id = $1`, [d.id])
  if (!draw || (draw.status === 'draft' && !viewer.isHost)) throw fail.notFound('Draw')
  const { entries } = await divisionEntries(db, d, { seeded: true })
  const juniors = new Set((await db.query<{ id: string }>(`SELECT r.id FROM event_registrations r JOIN players p ON p.id = r.player_id WHERE r.option_id = $1 AND p.guardian_user_id IS NOT NULL`, [d.id])).map((r) => r.id))
  const show = (e: DrawEntry): DrawEntry => ({
    ...e,
    names: viewer.isHost ? e.names : e.names.map((n, i) => (juniors.has(e.registrationIds[i]) && !viewer.ownRegistrationIds.includes(e.registrationIds[i]) ? publicName(n) : n)),
    noPhotos: viewer.isHost ? e.noPhotos : undefined,
  })
  const byKey = new Map(entries.map((e) => [e.key, show(e)]))
  const entryFor = (k: string | null) => (k === 'bye' ? BYE : k ? byKey.get(k) ?? null : null)
  const rows = await db.query<MatchRow>(`SELECT ${MATCH_COLUMNS} FROM event_matches WHERE option_id = $1 ORDER BY round, position`, [d.id])
  const totalRounds = Math.max(0, ...rows.map((r) => r.round))
  const rounds: DrawView['rounds'] = []
  for (const m of rows) {
    let round = rounds.find((r) => r.round === m.round)
    if (!round) { round = { round: m.round, label: roundLabel(draw.format, m.round, totalRounds), matches: [] }; rounds.push(round) }
    round.matches.push({
      id: m.id, round: m.round, roundLabel: round.label, position: m.position, a: entryFor(m.a), b: entryFor(m.b), startsAt: m.startsAt, courtLabel: m.court,
      status: m.status, outcome: m.outcome, sets: m.sets, matchTiebreak: m.tb, winner: m.winner, scoreLabel: scoreLabel(m.outcome, m.winner, m.sets, m.tb),
    })
  }
  const shown = [...byKey.values()].sort((x, y) => (x.seed ?? 999) - (y.seed ?? 999))
  const table = draw.format === 'round_robin'
    ? standings(shown.map((e) => e.key), rows.filter((m) => m.status === 'completed' && m.winner && m.a && m.b).map((m) => ({ a: m.a!, b: m.b!, winner: m.winner!, sets: m.sets ?? [], matchTiebreak: m.tb })))
      .map(({ key, ...s }) => ({ entry: byKey.get(key)!, ...s }))
    : null
  return { eventId: d.eventId, optionId: d.id, divisionLabel: d.label, timezone: d.event.timezone, format: draw.format, status: draw.status, entries: shown, rounds, standings: table,
    permissions: { canRunDraw: viewer.canRunDraw, canScore: viewer.canScore } }
}

export async function nextMatchFor(db: Db, registrationId: string, d: (Division & { event: EventRow }) | null) {
  if (!d) return null
  const m = await maybeOne<{ id: string }>(db,
    `SELECT m.id FROM event_matches m JOIN event_draws dr ON dr.option_id = m.option_id AND dr.status = 'published'
     WHERE m.option_id = $2 AND m.status <> 'completed' AND (m.entry_a LIKE '%' || $1 || '%' OR m.entry_b LIKE '%' || $1 || '%')
     ORDER BY m.round, m.starts_at NULLS LAST, m.id LIMIT 1`, [registrationId, d.id])
  if (!m) return null
  const view = await drawView(db, d, { isHost: false, ownRegistrationIds: [registrationId], canRunDraw: false, canScore: false })
  const match = view.rounds.flatMap((r) => r.matches).find((x) => x.id === m.id)!
  return { ...match, optionId: d.id, divisionLabel: d.label }
}
