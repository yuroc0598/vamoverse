import { tx, type Db } from '../../db'
import { runEffects } from '../payments/settlement'
import { fail } from '../../errors'
import { newId } from '../../ids'
import type { Actor } from '../users/accounts'
import { block, blockUser } from '../clients/blocks'
import { MESSAGE_COPY } from '@/lib/format'
import { userBlockTarget, requireCoachThread } from './messages'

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
