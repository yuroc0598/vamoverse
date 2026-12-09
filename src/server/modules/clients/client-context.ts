import { maybeOne, type Db } from '../../db'
import { fail } from '../../errors'
import { enforceRateLimit } from '../../ratelimit'
import { ADULT_VISIBLE_WHERE } from '../discovery/players'
import { studentPrepaid, type StudentPage } from './clients'

export interface ClientContext {
  client: { playerId: string; prepaid: StudentPage['prepaid'] } | null
}

export async function coachClientContext(db: Db, actor: { userId: string; providerId: string }, userId: string): Promise<ClientContext> {
  await enforceRateLimit(db, `players.clientContext:${actor.userId}`, 120, 60)
  const visible = await maybeOne(db,
    `SELECT 1 FROM users u LEFT JOIN providers pr ON pr.user_id = u.id WHERE ${ADULT_VISIBLE_WHERE}`, [actor.userId, userId, true])
  if (!visible) throw fail.notFound('Person')
  const own = await maybeOne<{ playerId: string }>(db,
    `SELECT p.id AS "playerId" FROM clients c JOIN players p ON p.id = c.player_id
     WHERE c.provider_id = $1 AND c.status = 'active' AND p.user_id = $2 AND p.guardian_user_id IS NULL AND p.removed_at IS NULL`, [actor.providerId, userId])
  if (!own) return { client: null }
  return { client: { playerId: own.playerId, prepaid: await studentPrepaid(db, actor.providerId, { contactUserId: userId, junior: false, status: 'active' }) } }
}
