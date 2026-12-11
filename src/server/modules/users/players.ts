import { z } from 'zod'
import { maybeOne, updateRow, type Db } from '../../db'
import { fail } from '../../errors'
import { JUNIOR_TIERS, TIERS, type RatingSource, type RatingSystem, type Tier } from '@/lib/format'
import { gender, isoDate, personName, ratings } from '../../schemas'
import { OPEN_SQL, UNSETTLED_SQL } from '../bookings/status'
import type { Actor } from './accounts'
import { PHOTO_USER_OK } from './photo-policy'

export interface Player {
  id: string
  userId: string | null
  guardianUserId: string | null
  displayName: string
  birthDate: string | null
  birthYear: number | null
  gender: 'male' | 'female' | 'nonbinary' | null
  utrSingles: number | null
  utrDoubles: number | null
  ntrp: number | null
  wtn: number | null
  utrProfileId: string | null
  tier: Tier | null
}

export interface Rating { system: RatingSystem; value: number; source: RatingSource }

export function playerRatings(p: Pick<Player, 'utrSingles' | 'utrDoubles' | 'ntrp' | 'wtn' | 'utrProfileId'>): Rating[] {
  const utrSource: RatingSource = p.utrProfileId ? 'utr_profile_linked' : 'self_reported'
  const out: Rating[] = []
  if (p.utrSingles !== null) out.push({ system: 'utr_singles', value: p.utrSingles, source: utrSource })
  if (p.utrDoubles !== null) out.push({ system: 'utr_doubles', value: p.utrDoubles, source: utrSource })
  if (p.ntrp !== null) out.push({ system: 'ntrp', value: p.ntrp, source: 'self_reported' })
  if (p.wtn !== null) out.push({ system: 'wtn', value: p.wtn, source: 'self_reported' })
  return out
}

export function hasLevel(p: Pick<Player, 'utrSingles' | 'utrDoubles' | 'ntrp' | 'wtn' | 'tier'>): boolean {
  return p.utrSingles !== null || p.utrDoubles !== null || p.ntrp !== null || p.wtn !== null || p.tier !== null
}

export interface PlayerView extends Player { ratings: Rating[]; needsRatingOrTier: boolean }
const toPlayerView = (p: Player): PlayerView => ({ ...p, ratings: playerRatings(p), needsRatingOrTier: !hasLevel(p) })

export const levelInput = z.object({ ...ratings, utrProfileId: z.string().trim().regex(/^\d{1,12}$/, 'UTR profile id is the number in your UTR profile link').nullish(), tier: z.enum(TIERS).nullish() })
export type LevelInput = z.output<typeof levelInput>

export function resolveLevel(current: Pick<Player, 'utrSingles' | 'utrDoubles' | 'ntrp' | 'wtn' | 'tier' | 'utrProfileId'> | null, input: LevelInput, opts: { junior: boolean; required: boolean }) {
  const pick = <K extends keyof LevelInput>(k: K, fallback: LevelInput[K]) => (input[k] === undefined ? fallback : input[k]) ?? null
  const next = {
    utrSingles: pick('utrSingles', current?.utrSingles), utrDoubles: pick('utrDoubles', current?.utrDoubles),
    ntrp: pick('ntrp', current?.ntrp), wtn: pick('wtn', current?.wtn), utrProfileId: pick('utrProfileId', current?.utrProfileId),
    tier: pick('tier', current?.tier) as Tier | null,
  }
  const rated = next.utrSingles !== null || next.utrDoubles !== null || next.ntrp !== null || next.wtn !== null
  if (rated && next.tier) {
    if (input.tier) throw fail.badRequest('A level is only for players without a rating.', { reason: 'tier_with_rating' })
    next.tier = null
  }
  if (next.tier && JUNIOR_TIERS.includes(next.tier) && !opts.junior) throw fail.badRequest('Red, orange and green ball are for juniors.', { reason: 'tier_juniors_only' })
  const after = rated || next.tier !== null
  if (!after && current && hasLevel(current)) throw fail.badRequest('A player needs a rating or a level. Add another before removing this one.', { reason: 'rating_or_tier_required' })
  if (!after && opts.required) throw fail.badRequest('Add a rating or a level.', { reason: 'rating_or_tier_missing' })
  return next
}

const PLAYER_COLUMNS = `p.id, p.user_id AS "userId", p.guardian_user_id AS "guardianUserId",
  p.display_name AS "displayName", p.birth_date AS "birthDate", p.birth_year AS "birthYear", p.gender,
  p.utr_singles AS "utrSingles", p.utr_doubles AS "utrDoubles", p.ntrp, p.wtn, p.utr_profile_id AS "utrProfileId", p.tier`

export async function getPlayer(db: Db, playerId: string): Promise<Player | null> {
  return maybeOne<Player>(db, `SELECT ${PLAYER_COLUMNS} FROM players p WHERE p.id = $1`, [playerId])
}

export async function requireManagedPlayer(db: Db, actor: Actor, playerId: string): Promise<Player> {
  const player = await maybeOne<Player>(db, `SELECT ${PLAYER_COLUMNS} FROM players p WHERE p.id = $1 AND p.removed_at IS NULL FOR SHARE OF p`, [playerId])
  if (!player) throw fail.notFound('Player')
  if (player.userId !== actor.userId && player.guardianUserId !== actor.userId) throw fail.forbidden()
  return player
}

export async function lockLivePlayer(t: Db, playerId: string): Promise<void> {
  if (!(await maybeOne(t, `SELECT 1 FROM players WHERE id = $1 AND removed_at IS NULL FOR SHARE`, [playerId]))) throw fail.notFound('Player')
}

const PLAYER_PHOTO_SQL = (p: string) => `CASE WHEN ${p}.guardian_user_id IS NOT NULL THEN ${p}.avatar_url ELSE (SELECT avatar_url FROM users WHERE id = ${p}.user_id) END`

export const COACH_PHOTO_SQL = (provider: string, p: string) =>
  `CASE WHEN ${p}.removed_at IS NULL AND EXISTS (SELECT 1 FROM clients pc WHERE pc.provider_id = ${provider} AND pc.player_id = ${p}.id AND pc.status = 'active') THEN ${PLAYER_PHOTO_SQL(p)} END`

const ACTIVE_CLIENT_SQL = (provider: string, p: string) =>
  `${p}.removed_at IS NULL AND EXISTS (SELECT 1 FROM clients pc WHERE pc.provider_id = ${provider} AND pc.player_id = ${p}.id AND pc.status = 'active')`

const COACH_VIEWER_SQL = (provider: string) => `(SELECT cp.user_id FROM providers cp WHERE cp.id = ${provider})`

export const COACH_ADULT_PHOTO_SQL = (provider: string, p: string) =>
  `CASE WHEN ${p}.guardian_user_id IS NULL AND ${ACTIVE_CLIENT_SQL(provider, p)} THEN
     (SELECT u.avatar_url FROM users u WHERE u.id = ${p}.user_id AND ${PHOTO_USER_OK(COACH_VIEWER_SQL(provider))}) END`

export const COACH_PAYER_PHOTO_SQL = (provider: string, p: string, payer: string) =>
  `CASE WHEN ${p}.guardian_user_id IS NULL AND ${p}.user_id = ${payer}.id AND ${ACTIVE_CLIENT_SQL(provider, p)} THEN
     (SELECT u.avatar_url FROM users u WHERE u.id = ${payer}.id AND ${PHOTO_USER_OK(COACH_VIEWER_SQL(provider))}) END`

export const COACH_CONNECTED_PAYER_PHOTO_SQL = (provider: string, payer: string) =>
  `(SELECT u.avatar_url FROM users u WHERE u.id = ${payer}.id AND u.id <> ${COACH_VIEWER_SQL(provider)} AND ${PHOTO_USER_OK(COACH_VIEWER_SQL(provider))}
     AND EXISTS (SELECT 1 FROM connections cn WHERE (cn.user_a = ${COACH_VIEWER_SQL(provider)} AND cn.user_b = u.id) OR (cn.user_a = u.id AND cn.user_b = ${COACH_VIEWER_SQL(provider)})))`

export const SETTLING_SQL = (p: string) => `EXISTS (SELECT 1 FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.player_id = ${p} AND ${UNSETTLED_SQL} AND b.status <> 'invited' AND s.ends_at <= now())`

export const UPCOMING_COUNT_SQL = (p: string) => `((SELECT count(*) FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.player_id = ${p} AND ${UNSETTLED_SQL} AND b.status <> 'invited' AND s.ends_at > now())
  + (SELECT count(*) FROM event_registrations r JOIN events e ON e.id = r.event_id
     WHERE r.player_id = ${p} AND r.status IN ('held','confirmed','waitlisted','offered') AND e.status IN ('draft','published')
       AND (SELECT max(d.ends_at) FROM event_days d WHERE d.event_id = e.id) > now()))::int`

export async function listFamily(db: Db, actor: Actor): Promise<(PlayerView & { photoUrl: string | null; upcomingCount: number; settling: boolean })[]> {
  const rows = await db.query<Player & { photoUrl: string | null; upcomingCount: number; settling: boolean }>(
    `SELECT ${PLAYER_COLUMNS}, ${UPCOMING_COUNT_SQL('p.id')} AS "upcomingCount", ${SETTLING_SQL('p.id')} AS settling, CASE WHEN p.guardian_user_id IS NOT NULL THEN p.avatar_url ELSE (SELECT avatar_url FROM users WHERE id = p.user_id) END AS "photoUrl"
     FROM players p WHERE (p.user_id = $1 OR p.guardian_user_id = $1) AND p.removed_at IS NULL
     ORDER BY p.guardian_user_id IS NOT NULL, p.display_name, p.id`, [actor.userId])
  return rows.map(({ upcomingCount, settling, ...r }) => ({ ...toPlayerView(r), photoUrl: r.photoUrl, upcomingCount, settling }))
}

export function ageOn(birthDate: string, onDate: string): number {
  const [by, bm, bd] = birthDate.split('-').map(Number)
  const [y, m, d] = onDate.split('-').map(Number)
  return y - by - (m < bm || (m === bm && d < bd) ? 1 : 0)
}

export function effectiveBirthDate(p: Pick<Player, 'birthDate' | 'birthYear'>): string | null {
  if (p.birthDate) return p.birthDate
  if (p.birthYear != null) return `${p.birthYear}-12-31`
  return null
}

export const playerUpdateInput = z.object({
  playerId: z.string(),
  displayName: personName.optional(),
  birthDate: isoDate.nullish(),
  gender,
  ...levelInput.shape,
})

export async function updatePlayer(db: Db, actor: Actor, input: z.output<typeof playerUpdateInput>): Promise<Player> {
  const player = await requireManagedPlayer(db, actor, input.playerId)
  if (player.guardianUserId && input.birthDate === null) throw fail.badRequest('Juniors need a birth date.')
  const level = resolveLevel(player, input, { junior: player.guardianUserId !== null, required: false })
  await updateRow(db, 'players', player.id, {
    birth_date: input.birthDate, gender: input.gender, utr_singles: level.utrSingles, utr_doubles: level.utrDoubles,
    ntrp: level.ntrp, wtn: level.wtn, utr_profile_id: level.utrProfileId, tier: level.tier,
  })
  if (player.userId && hasLevel(level)) await db.query(`UPDATE users SET plays_tennis = true WHERE id = $1`, [player.userId])
  if (input.displayName) await renamePlayer(db, player.id, input.displayName)
  return (await getPlayer(db, player.id))!
}

export async function renamePlayer(db: Db, playerId: string, name: string): Promise<void> {
  const [player] = await db.query<{ userId: string | null }>(
    `UPDATE players SET display_name = $2, updated_at = now() WHERE id = $1 RETURNING user_id AS "userId"`, [playerId, name])
  if (player?.userId) await updateRow(db, 'users', player.userId, { display_name: name })
  await db.query(`UPDATE bookings SET player_name = $2, updated_at = now() WHERE player_id = $1 AND status IN ${OPEN_SQL}`, [playerId, name])
  await db.query(`UPDATE event_registrations SET player_name = $2, updated_at = now() WHERE player_id = $1 AND status IN ('held','confirmed','waitlisted','offered')`, [playerId, name])
}

export async function forgetPlayersInBookings(db: Db, playerIds: string[]): Promise<void> {
  if (playerIds.length) await db.query(`UPDATE bookings SET player_name = 'Removed player', updated_at = now() WHERE player_id = ANY($1)`, [playerIds])
}
