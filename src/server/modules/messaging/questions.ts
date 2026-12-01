import { tx, type Db } from '../../db'
import { runEffects } from '../payments/settlement'
import { fail } from '../../errors'
import { newId } from '../../ids'
import type { Actor } from '../users/accounts'
import { block, blockUser } from '../clients/blocks'
import { MESSAGE_COPY } from '@/lib/format'
import { userBlockTarget, requireCoachThread } from './messages'

export interface OpenQuestion { threadId: string; name: string; lastMessage: string; askedAt: Date }

export async function openQuestions(db: Db, providerId: string): Promise<OpenQuestion[]> {
  return db.query<OpenQuestion>(
    `SELECT c.id AS "threadId", u.display_name AS name,
       (SELECT body FROM messages m WHERE m.conversation_id = c.id ORDER BY created_at DESC LIMIT 1) AS "lastMessage",
       (SELECT min(created_at) FROM messages m WHERE m.conversation_id = c.id) AS "askedAt"
     FROM conversations c JOIN providers pr ON pr.id = c.provider_id JOIN users u ON u.id = c.direct_user_id
     WHERE c.provider_id = $1 AND c.kind = 'direct'
       AND EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = c.id AND m.sender_user_id = c.direct_user_id)
       AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = c.id AND m.sender_user_id = pr.user_id)
       AND NOT EXISTS (SELECT 1 FROM clients cl JOIN players p ON p.id = cl.player_id
         WHERE cl.provider_id = c.provider_id AND (p.user_id = c.direct_user_id OR p.guardian_user_id = c.direct_user_id))
       AND NOT EXISTS (SELECT 1 FROM provider_blocks bl WHERE bl.provider_id = c.provider_id AND bl.user_id = c.direct_user_id)
     ORDER BY c.last_message_at DESC`, [providerId])
}

export async function reportThread(db: Db, actor: Actor, threadId: string, reason: string | null): Promise<void> {
  const other = await userBlockTarget(db, actor, threadId)
  if (other) {
    await tx(async (t) => {
      await t.query(`INSERT INTO message_reports (id, conversation_id, reporter_user_id, reported_user_id, reason) VALUES ($1, $2, $3, $4, $5)`,
        [newId('rpt'), threadId, actor.userId, other, reason || null])
      await blockUser(t, actor.userId, other)
    })
    return
  }
  const convo = await requireCoachThread(db, actor, threadId)
  if (!convo.directUserId) throw fail.badRequest(MESSAGE_COPY.oneToOneOnly)
  const reported = convo.directUserId
  await runEffects(db, await tx(async (t) => {
    await t.query(
      `INSERT INTO message_reports (id, provider_id, conversation_id, reporter_user_id, reported_user_id, reason) VALUES ($1, $2, $3, $4, $5, $6)`,
      [newId('rpt'), convo.providerId, convo.id, actor.userId, reported, reason || null])
    return block(t, convo.providerId, reported)
  }))
}
