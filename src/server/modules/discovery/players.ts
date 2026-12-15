import { maybeOne, type Db } from '../../db'
import { fail } from '../../errors'
import { privacyEnabled } from '../app/commands'
import { enforceRateLimit } from '../../ratelimit'
import { normalizePhone, type Actor } from '../users/accounts'
import { CITY_KEY_SQL, cityKey, distancesFrom } from './cities'
import { ratingText, type Level } from '../clients/people'
import { pickerRatingNumbers } from '../clients/picker-display'
import { connectionStates, type ConnectionState } from '../connections/connections'
import { pairBlockState, type PairBlockState } from '../clients/blocks'
import { PLAYERS_COPY } from '@/lib/format'

type PlayerRole = 'coach' | 'hitter' | 'both' | 'player'

export interface PlayerTarget {
  kind: 'provider' | 'adult'
  slug: string | null
  userId: string | null
  href: string
}

export const playerTarget = (r: { userId: string; slug: string | null; providerId: string | null }): PlayerTarget =>
  r.providerId && r.slug ? { kind: 'provider', slug: r.slug, userId: null, href: `/p/${r.slug}` } : { kind: 'adult', slug: null, userId: r.userId, href: `/players/${r.userId}` }

export interface PlayerResult {
  target: PlayerTarget
  userId: string
  playerId: string | null
  providerId: string | null
  slug: string | null
  name: string
  username: string
  photoUrl: string | null
  role: PlayerRole
  roleLabel: string
  city: string | null
  area: string | null
  ntrp: number | null
  utr: number | null
  pickerRole: 'Player' | null
  ratingText: string | null
  connection: ConnectionState
  isStudent: boolean
  kids: { playerId: string; name: string; age: number | null }[]
}

const CONNECTED_SQL = (viewer: string, target: string) =>
  `EXISTS (SELECT 1 FROM connections cn WHERE (cn.user_a = ${viewer} AND cn.user_b = ${target}) OR (cn.user_b = ${viewer} AND cn.user_a = ${target}))`

const CHANNEL_SQL = (viewer: string, col: 'find_visibility' | 'name_searchable' | 'find_by_username' | 'find_by_phone' | 'find_by_email') =>
  `(CASE u.${col} WHEN 'everyone' THEN true WHEN 'connections' THEN ${CONNECTED_SQL(viewer, 'u.id')} ELSE false END)`

const VISIBLE_SQL = (viewer: string, target: string) => `(
  NOT EXISTS (SELECT 1 FROM user_blocks ub WHERE (ub.blocker_user_id = ${viewer} AND ub.blocked_user_id = ${target}) OR (ub.blocker_user_id = ${target} AND ub.blocked_user_id = ${viewer}))
  AND NOT EXISTS (SELECT 1 FROM provider_blocks pb JOIN providers bp ON bp.id = pb.provider_id
    WHERE (bp.user_id = ${viewer} AND pb.user_id = ${target}) OR (bp.user_id = ${target} AND pb.user_id = ${viewer}))
  AND (SELECT CASE fu.find_visibility WHEN 'everyone' THEN true WHEN 'connections' THEN ${CONNECTED_SQL(viewer, target)} ELSE false END
    FROM users fu WHERE fu.id = ${target}))`

const BLOCKS_SQL = (viewer: string, target: string) => `(
  NOT EXISTS (SELECT 1 FROM user_blocks ub WHERE (ub.blocker_user_id = ${viewer} AND ub.blocked_user_id = ${target}) OR (ub.blocker_user_id = ${target} AND ub.blocked_user_id = ${viewer}))
  AND NOT EXISTS (SELECT 1 FROM provider_blocks pb JOIN providers bp ON bp.id = pb.provider_id
    WHERE (bp.user_id = ${viewer} AND pb.user_id = ${target}) OR (bp.user_id = ${target} AND pb.user_id = ${viewer})))`

export async function canSee(db: Db, viewer: Actor, userId: string): Promise<boolean> {
  return Boolean(await maybeOne(db, `SELECT 1 WHERE ${VISIBLE_SQL('$1', '$2')}`, [viewer.userId, userId]))
}

export async function adultVisibleUsers(db: Db, viewerUserId: string, isProvider: boolean, userIds: string[]): Promise<Set<string>> {
  const unique = [...new Set(userIds)]
  if (!unique.length) return new Set()
  const rows = await db.query<{ userId: string }>(
    `SELECT u.id AS "userId" FROM users u LEFT JOIN providers pr ON pr.user_id = u.id
     WHERE u.id = ANY($2::text[]) AND u.id <> $1 AND u.onboarded_at IS NOT NULL AND u.deleted_at IS NULL AND u.adult_confirmed_at IS NOT NULL
       AND ($3::boolean OR pr.id IS NOT NULL OR u.plays_tennis)
       AND ${VISIBLE_SQL('$1', 'u.id')}`, [viewerUserId, unique, isProvider])
  return new Set(rows.map((r) => r.userId))
}
function phoneOf(query: string): string | null {
  if (!/^[\d\s()+.-]+$/.test(query) || query.replace(/\D/g, '').length < 10) return null
  try {
    return normalizePhone(query)
  } catch {
    return null
  }
}

function emailOf(query: string): string | null {
  const text = query.trim().toLowerCase()
  if (!/^\S+@\S+\.\S+$/.test(text)) return null
  return text
}

function phoneDigitsOf(query: string): string | null {
  if (!/^[\d\s()+.-]+$/.test(query)) return null
  const digits = query.replace(/\D/g, '')
  return digits.length >= 3 ? digits : null
}

const roleOf = (r: { offersCoaching: boolean | null; offersHitting: boolean | null }): PlayerRole =>
  r.offersCoaching && r.offersHitting ? 'both' : r.offersCoaching ? 'coach' : r.offersHitting ? 'hitter' : 'player'

export interface PlayerSearchOptions {
  adultOnly?: boolean
  role?: 'coach' | 'hitter' | 'player'
  level?: 'low' | 'high'
  area?: string
  nearMiles?: number
  limit?: number
}

export async function phoneInviteAllowed(db: Db, viewerUserId: string, providerId: string, targetUserId: string | null): Promise<boolean> {
  if (!targetUserId) return true
  const [client] = await db.query(`SELECT 1 FROM clients cc JOIN players p ON p.id = cc.player_id
    WHERE cc.provider_id = $1 AND cc.status = 'active' AND p.removed_at IS NULL AND (p.user_id = $2 OR p.guardian_user_id = $2)`,
    [providerId, targetUserId])
  if (client) return true
  const [row] = await db.query<{ v: string }>(`SELECT find_by_phone AS v FROM users WHERE id = $1`, [targetUserId])
  if (!row || row.v === 'everyone') return true
  if (row.v === 'none') return false
  const [conn] = await db.query(`SELECT 1 WHERE ${CONNECTED_SQL('$1', '$2')}`, [viewerUserId, targetUserId])
  return Boolean(conn)
}

export async function searchPlayers(db: Db, actor: Actor, query: string, options: PlayerSearchOptions = {}): Promise<{ results: PlayerResult[]; phone: string | null; nearApplied?: boolean; nearCity?: string | null }> {
  await enforceRateLimit(db, `players.search:${actor.userId}`, 30, 60)
  const text = query.trim()
  const phone = phoneOf(text)
  const phoneDigits = phoneDigitsOf(text)
  const email = emailOf(text)
  const handle = /^@/.test(text) ? text.slice(1) : null
  if (!phone && !phoneDigits && text.length === 1) return { results: [], phone: null, ...(options.nearMiles !== undefined ? { nearApplied: false, nearCity: null } : {}) }
  const coach = Boolean(actor.providerId)
  const ownCity = (await maybeOne<{ city: string | null }>(db,
    `SELECT COALESCE(u.city, pr.home_area) AS city FROM users u LEFT JOIN providers pr ON pr.user_id = u.id WHERE u.id = $1`, [actor.userId]))?.city ?? null
  const here = cityKey(ownCity)
  const near = distancesFrom(here)
  const nearApplied = options.nearMiles !== undefined && near.keys.length > 0
  const area = options.area ? cityKey(options.area) : null
  const like = (handle ?? text).replace(/[%_\\]/g, (c) => `\\${c}`)
  const rows = await db.query<Level & { userId: string; playerId: string | null; providerId: string | null; slug: string | null; name: string; username: string; photoUrl: string | null;
    offersCoaching: boolean | null; offersHitting: boolean | null; city: string | null }>(
    `WITH near AS (SELECT * FROM unnest($6::text[], $7::float8[]) AS t(key, miles))
     SELECT u.id AS "userId", pl.id AS "playerId", pr.id AS "providerId", pr.slug, u.display_name AS name, u.username, u.avatar_url AS "photoUrl",
       pr.offers_coaching AS "offersCoaching", pr.offers_hitting AS "offersHitting", place.city,
       pl.utr_singles AS "utrSingles", pl.utr_doubles AS "utrDoubles", pl.ntrp, pl.wtn, pl.utr_profile_id AS "utrProfileId", pl.tier
     FROM users u LEFT JOIN providers pr ON pr.user_id = u.id LEFT JOIN players pl ON pl.user_id = u.id
     CROSS JOIN LATERAL (SELECT CASE WHEN pr.id IS NOT NULL THEN COALESCE(pr.home_area, u.city) ELSE u.city END AS city, COALESCE(u.city, pr.home_area) AS home) place
     LEFT JOIN near ON near.key = ${CITY_KEY_SQL('place.home')}
     WHERE u.id <> $1 AND u.onboarded_at IS NOT NULL AND u.deleted_at IS NULL
       AND (NOT $14::boolean OR u.adult_confirmed_at IS NOT NULL)
       AND (CASE WHEN $17::text IS NOT NULL THEN lower(u.email) = $17
         WHEN $2::text IS NOT NULL OR $15::text IS NOT NULL
         THEN (($2::text IS NOT NULL AND u.phone = $2 AND u.phone_verified_at IS NOT NULL)
           OR ($15::text IS NOT NULL AND $16::text IS NOT NULL AND u.phone LIKE '%' || $15 || '%' AND EXISTS (SELECT 1 FROM players pp JOIN clients cc ON cc.player_id = pp.id WHERE (pp.user_id = u.id OR pp.guardian_user_id = u.id) AND cc.provider_id = $16 AND cc.status = 'active' AND pp.removed_at IS NULL))
           OR ($2::text IS NULL AND (u.display_name ILIKE '%' || $3 || '%' OR u.username ILIKE '%' || $3 || '%')))
         WHEN $8::boolean THEN u.username ILIKE $3::text || '%'
         WHEN $3 <> '' THEN u.display_name ILIKE '%' || $3 || '%' OR u.username ILIKE '%' || $3 || '%'
         ELSE true END)
       AND ($4::boolean OR pr.id IS NOT NULL OR u.plays_tennis
         OR $17::text IS NOT NULL OR ($2::text IS NOT NULL AND u.phone = $2 AND u.phone_verified_at IS NOT NULL))
       AND ${BLOCKS_SQL('$1', 'u.id')}
       AND (NOT ($2::text IS NOT NULL AND u.phone = $2 AND u.phone_verified_at IS NOT NULL) OR ${CHANNEL_SQL('$1', 'find_by_phone')})
       AND (NOT ($17::text IS NOT NULL AND lower(u.email) = $17) OR ${CHANNEL_SQL('$1', 'find_by_email')})
       AND (NOT ($2::text IS NULL AND u.display_name ILIKE '%' || $3 || '%') OR ${CHANNEL_SQL('$1', privacyEnabled() ? 'name_searchable' : 'find_visibility')})
       AND (NOT (($2::text IS NULL AND u.username ILIKE '%' || $3 || '%') OR ($8::boolean AND u.username ILIKE $3::text || '%')) OR ${CHANNEL_SQL('$1', privacyEnabled() ? 'find_by_username' : 'find_visibility')})
       AND ($9::text IS NULL OR ($9 = 'coach' AND COALESCE(pr.offers_coaching, false)) OR ($9 = 'hitter' AND COALESCE(pr.offers_hitting, false)) OR ($9 = 'player' AND pr.id IS NULL))
       AND ($10::text IS NULL OR ($10 = 'low' AND pl.ntrp IS NOT NULL AND pl.ntrp <= 3.5) OR ($10 = 'high' AND pl.ntrp IS NOT NULL AND pl.ntrp >= 4.0))
       AND ($11::text IS NULL OR ${CITY_KEY_SQL('place.home')} = $11)
       AND ($12::float8 IS NULL OR (near.miles IS NOT NULL AND near.miles <= $12))
     ORDER BY COALESCE(${CITY_KEY_SQL('place.home')} = $5::text, false) DESC, near.miles NULLS LAST, u.display_name COLLATE "C", u.id LIMIT $13::int`,
    [actor.userId, phone, like, coach, here, near.keys, near.miles, handle !== null, options.role ?? null, options.level ?? null, area, nearApplied ? options.nearMiles : null, options.limit ?? 20, options.adultOnly === true, phoneDigits, actor.providerId ?? null, email])
  // Build 76 (1): a coach sees ONLY kids who are their active students —
  // never every matched parent's kids (same clients.status='active' rule as
  // studentIds below).
  const kids = coach && !options.adultOnly && rows.length ? await db.query<{ guardian: string; playerId: string; name: string; age: number | null }>(
    `SELECT guardian_user_id AS guardian, id AS "playerId", display_name AS name, date_part('year', age(birth_date))::int AS age
     FROM players WHERE guardian_user_id = ANY($1) AND removed_at IS NULL
     AND EXISTS (SELECT 1 FROM clients c WHERE c.player_id = players.id AND c.provider_id = $2 AND c.status = 'active')
     ORDER BY display_name, id`, [rows.map((r) => r.userId), actor.providerId]) : []
  const studentIds = actor.providerId && rows.length ? new Set((await db.query<{ id: string }>(
    `SELECT DISTINCT u.id AS id FROM users u
     JOIN players p ON p.user_id = u.id OR p.guardian_user_id = u.id
     JOIN clients c ON c.player_id = p.id
     WHERE c.provider_id = $1 AND c.status = 'active' AND p.removed_at IS NULL AND u.id = ANY($2)`,
    [actor.providerId, rows.map((r) => r.userId)])).map((r) => r.id)) : new Set<string>()
  const states = await connectionStates(db, actor.userId, rows.map((r) => r.userId))
  return {
    phone, ...(options.nearMiles !== undefined ? { nearApplied, nearCity: nearApplied ? ownCity?.trim() || null : null } : {}),
    results: rows.map((r) => {
      const role = roleOf(r)
      return {
        target: playerTarget(r), userId: r.userId, playerId: r.playerId, providerId: r.providerId, slug: r.slug, name: r.name, username: r.username, photoUrl: r.photoUrl,
        role, roleLabel: PLAYERS_COPY.roles[role], city: r.city, area: r.city, ...pickerRatingNumbers({ ntrp: r.ntrp, utrSingles: r.utrSingles }),
        pickerRole: studentIds.has(r.userId) ? 'Player' : null,
        ratingText: ratingText(r), connection: states.get(r.userId) ?? null,
        isStudent: studentIds.has(r.userId),
        kids: kids.filter((k) => k.guardian === r.userId).map(({ playerId, name, age }) => ({ playerId, name, age })),
      }
    }),
  }
}

export interface PlayerProfile {
  userId: string
  name: string
  username: string
  photoUrl: string | null
  role: PlayerRole
  roleLabel: string
  city: string | null
  aboutMe: string | null
  ratingText: string | null
  connection: ConnectionState
  blocked: PairBlockState
  target: PlayerTarget
}

export const ADULT_VISIBLE_WHERE = `u.id = $2 AND u.id <> $1 AND u.onboarded_at IS NOT NULL AND u.deleted_at IS NULL AND u.adult_confirmed_at IS NOT NULL
       AND ($3::boolean OR pr.id IS NOT NULL OR u.plays_tennis)
       AND ${VISIBLE_SQL('$1', 'u.id')}`

export async function playerProfile(db: Db, actor: Actor, userId: string): Promise<PlayerProfile> {
  await enforceRateLimit(db, `players.profile:${actor.userId}`, 120, 60)
  const row = userId === actor.userId ? null : await maybeOne<Level & { userId: string; providerId: string | null; slug: string | null; name: string; username: string; photoUrl: string | null;
    offersCoaching: boolean | null; offersHitting: boolean | null; city: string | null; aboutMe: string | null }>(db,
    `SELECT u.id AS "userId", pr.id AS "providerId", pr.slug, u.display_name AS name, u.username, u.avatar_url AS "photoUrl",
       pr.offers_coaching AS "offersCoaching", pr.offers_hitting AS "offersHitting",
       CASE WHEN pr.id IS NOT NULL THEN COALESCE(pr.home_area, u.city) ELSE u.city END AS city, u.about_me AS "aboutMe",
       pl.utr_singles AS "utrSingles", pl.utr_doubles AS "utrDoubles", pl.ntrp, pl.wtn, pl.utr_profile_id AS "utrProfileId", pl.tier
     FROM users u LEFT JOIN providers pr ON pr.user_id = u.id LEFT JOIN players pl ON pl.user_id = u.id AND pl.guardian_user_id IS NULL AND pl.removed_at IS NULL
     WHERE ${ADULT_VISIBLE_WHERE}`, [actor.userId, userId, Boolean(actor.providerId)])
  if (!row) throw fail.notFound('Person')
  const connection = (await connectionStates(db, actor.userId, [row.userId])).get(row.userId) ?? null
  const role = roleOf(row)
  return {
    userId: row.userId, name: row.name, username: row.username, photoUrl: row.photoUrl, role, roleLabel: PLAYERS_COPY.roles[role], city: row.city, aboutMe: row.aboutMe,
    ratingText: ratingText(row), connection, blocked: await pairBlockState(db, actor.userId, row.userId), target: playerTarget(row),
  }
}
