import { maybeOne, type Db } from '../../db'
import { enforceRateLimit } from '../../ratelimit'
import { normalizePhone, type Actor } from '../users/accounts'
import { ratingText, type Level } from '../clients/people'
import { connectionStates, type ConnectionState } from '../connections/connections'
import { PLAYERS_COPY } from '@/lib/format'

type PlayerRole = 'coach' | 'hitter' | 'both' | 'player'

export interface PlayerResult {
  userId: string
  playerId: string | null
  providerId: string | null
  slug: string | null
  name: string
  photoUrl: string | null
  role: PlayerRole
  roleLabel: string
  city: string | null
  ratingText: string | null
  connection: ConnectionState
  kids: { playerId: string; name: string; age: number | null }[]
}

const VISIBLE_SQL = (viewer: string, viewerProvider: string, target: string) => `(
  NOT EXISTS (SELECT 1 FROM user_blocks ub WHERE (ub.blocker_user_id = ${viewer} AND ub.blocked_user_id = ${target}) OR (ub.blocker_user_id = ${target} AND ub.blocked_user_id = ${viewer}))
  AND NOT EXISTS (SELECT 1 FROM provider_blocks pb JOIN providers bp ON bp.id = pb.provider_id
    WHERE (bp.user_id = ${viewer} AND pb.user_id = ${target}) OR (bp.user_id = ${target} AND pb.user_id = ${viewer}))
  AND ((SELECT show_in_find FROM users WHERE id = ${target})
    OR EXISTS (SELECT 1 FROM clients cl JOIN players cp ON cp.id = cl.player_id
      WHERE cl.provider_id = ${viewerProvider} AND cl.status = 'active' AND (cp.user_id = ${target} OR cp.guardian_user_id = ${target}))
    OR EXISTS (SELECT 1 FROM connections cn WHERE (cn.user_a = ${viewer} AND cn.user_b = ${target}) OR (cn.user_b = ${viewer} AND cn.user_a = ${target}))
    OR EXISTS (SELECT 1 FROM conversation_members a JOIN conversation_members b ON b.conversation_id = a.conversation_id
      JOIN conversations cv ON cv.id = a.conversation_id
      WHERE cv.kind IN ('direct', 'pair') AND a.user_id = ${viewer} AND b.user_id = ${target}
        AND EXISTS (SELECT 1 FROM messages mm WHERE mm.conversation_id = cv.id))))`

export async function canSee(db: Db, viewer: Actor, userId: string): Promise<boolean> {
  return Boolean(await maybeOne(db, `SELECT 1 WHERE ${VISIBLE_SQL('$1', '$2', '$3')}`, [viewer.userId, viewer.providerId ?? null, userId]))
}

function phoneOf(query: string): string | null {
  if (!/^[\d\s()+.-]+$/.test(query) || query.replace(/\D/g, '').length < 10) return null
  try {
    return normalizePhone(query)
  } catch {
    return null
  }
}

const roleOf = (r: { offersCoaching: boolean | null; offersHitting: boolean | null }): PlayerRole =>
  r.offersCoaching && r.offersHitting ? 'both' : r.offersCoaching ? 'coach' : r.offersHitting ? 'hitter' : 'player'

export async function searchPlayers(db: Db, actor: Actor, query: string): Promise<{ results: PlayerResult[]; phone: string | null }> {
  await enforceRateLimit(db, `players.search:${actor.userId}`, 30, 60)
  const text = query.trim()
  const phone = phoneOf(text)
  if (!phone && text.length < 2) return { results: [], phone: null }
  const coach = Boolean(actor.providerId)
  const rows = await db.query<Level & { userId: string; playerId: string | null; providerId: string | null; slug: string | null; name: string; photoUrl: string | null;
    offersCoaching: boolean | null; offersHitting: boolean | null; city: string | null; area: string | null }>(
    `SELECT u.id AS "userId", pl.id AS "playerId", pr.id AS "providerId", pr.slug, u.display_name AS name, u.avatar_url AS "photoUrl",
       pr.offers_coaching AS "offersCoaching", pr.offers_hitting AS "offersHitting", u.city, pr.home_area AS area,
       pl.utr_singles AS "utrSingles", pl.utr_doubles AS "utrDoubles", pl.ntrp, pl.wtn, pl.utr_profile_id AS "utrProfileId", pl.tier
     FROM users u LEFT JOIN providers pr ON pr.user_id = u.id LEFT JOIN players pl ON pl.user_id = u.id
     WHERE u.id <> $1 AND u.onboarded_at IS NOT NULL
       AND (CASE WHEN $3::text IS NOT NULL THEN u.phone = $3 AND u.phone_verified_at IS NOT NULL ELSE u.display_name ILIKE '%' || $4 || '%' END)
       AND ($5 OR pr.id IS NOT NULL OR u.plays_tennis)
       AND ${VISIBLE_SQL('$1', '$2', 'u.id')}
     ORDER BY u.display_name, u.id LIMIT 20`,
    [actor.userId, actor.providerId ?? null, phone, text.replace(/[%_\\]/g, (c) => `\\${c}`), coach])
  const kids = coach && rows.length ? await db.query<{ guardian: string; playerId: string; name: string; age: number | null }>(
    `SELECT guardian_user_id AS guardian, id AS "playerId", display_name AS name, date_part('year', age(birth_date))::int AS age
     FROM players WHERE guardian_user_id = ANY($1) ORDER BY display_name`, [rows.map((r) => r.userId)]) : []
  const states = await connectionStates(db, actor.userId, rows.map((r) => r.userId))
  return {
    phone,
    results: rows.map((r) => {
      const role = roleOf(r)
      return {
        userId: r.userId, playerId: r.playerId, providerId: r.providerId, slug: r.slug, name: r.name, photoUrl: r.photoUrl,
        role, roleLabel: PLAYERS_COPY.roles[role], city: r.providerId ? r.area : r.city, ratingText: ratingText(r), connection: states.get(r.userId) ?? null,
        kids: kids.filter((k) => k.guardian === r.userId).map(({ playerId, name, age }) => ({ playerId, name, age })),
      }
    }),
  }
}
