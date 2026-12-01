import type { Db } from '../../db'
import type { Actor } from '../users/accounts'
import { MESSAGE_COPY } from '@/lib/format'
import { whoText } from '../bookings/owed'
import type { StartTarget } from './messages'

export interface Contact { label: string; target: StartTarget | { playerId: string } }

export async function listContacts(db: Db, actor: Actor): Promise<{ coaches: Contact[]; students: Contact[] }> {
  const coachRows = await db.query<{ providerId: string; coachName: string; playerId: string; playerName: string; junior: boolean }>(
    `SELECT pr.id AS "providerId", u.display_name AS "coachName", p.id AS "playerId", p.display_name AS "playerName", p.guardian_user_id IS NOT NULL AS junior
     FROM clients c JOIN players p ON p.id = c.player_id JOIN providers pr ON pr.id = c.provider_id JOIN users u ON u.id = pr.user_id
     WHERE c.status = 'active' AND (p.user_id = $1 OR p.guardian_user_id = $1) AND pr.user_id <> $1
       AND NOT EXISTS (SELECT 1 FROM provider_blocks bl WHERE bl.provider_id = pr.id AND bl.user_id = $1)
     ORDER BY u.display_name, p.guardian_user_id IS NOT NULL, p.display_name`, [actor.userId])
  const coaches = coachRows.map((r) => r.junior
    ? { label: MESSAGE_COPY.about.replace('{name}', r.coachName).replace('{kid}', r.playerName), target: { providerId: r.providerId, aboutPlayerId: r.playerId } }
    : { label: r.coachName, target: { providerId: r.providerId } })
  if (!actor.providerId) return { coaches, students: [] }
  const studentRows = await db.query<{ playerId: string; playerName: string; parentName: string | null }>(
    `SELECT p.id AS "playerId", p.display_name AS "playerName", g.display_name AS "parentName"
     FROM clients c JOIN players p ON p.id = c.player_id LEFT JOIN users g ON g.id = p.guardian_user_id
     WHERE c.provider_id = $1 AND c.status = 'active' ORDER BY p.display_name`, [actor.providerId])
  return { coaches, students: studentRows.map((r) => ({ label: whoText(r.playerName, r.parentName), target: { playerId: r.playerId } })) }
}
