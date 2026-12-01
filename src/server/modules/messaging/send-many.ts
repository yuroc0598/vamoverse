import type { Db } from '../../db'
import { AppError, fail } from '../../errors'
import type { Actor } from '../users/accounts'
import { directThread, sendMessage } from './messages'

export interface SendManyResult { sent: number; skipped: { name: string; reason: string }[] }

export async function sendMany(db: Db, actor: Actor & { providerId: string }, playerIds: string[], body: string): Promise<SendManyResult> {
  const rows = await db.query<{ playerId: string; playerName: string; contactUserId: string; junior: boolean }>(
    `SELECT p.id AS "playerId", p.display_name AS "playerName", COALESCE(p.user_id, p.guardian_user_id) AS "contactUserId", p.guardian_user_id IS NOT NULL AS junior
     FROM clients c JOIN players p ON p.id = c.player_id WHERE c.provider_id = $1 AND c.player_id = ANY($2::text[]) ORDER BY p.display_name`,
    [actor.providerId, [...new Set(playerIds)]])
  if (!rows.length) throw fail.notFound('Student')
  const families = new Map<string, typeof rows>()
  for (const r of rows) families.set(r.contactUserId, [...(families.get(r.contactUserId) ?? []), r])
  const result: SendManyResult = { sent: 0, skipped: [] }
  for (const [userId, kids] of families) {
    const about = kids.length === 1 && kids[0].junior ? kids[0].playerId : null
    try {
      const threadId = await directThread(db, actor.providerId, userId, about)
      await sendMessage(db, actor, threadId, body)
      result.sent += 1
    } catch (error) {
      if (!(error instanceof AppError) || error.code !== 'forbidden') throw error
      result.skipped.push({ name: kids.map((k) => k.playerName).join(', '), reason: error.message })
    }
  }
  return result
}
