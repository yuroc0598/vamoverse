import { fail } from '../../errors'
import { maybeOne, type Db } from '../../db'
import { businessNow } from '../../business-clock'
import type { Actor } from '../users/accounts'
import { requireStillReader } from './group-details'
import { loadConvo, NOT_BLOCKED, oneToOne, qualifyingSql, type Convo } from './messages'
import { MUTE_CHOICE_SQL, MUTE_UNTIL_SQL, MUTED_SQL, NOTIFY_TIER_SQL, type MuteChoice, type NotifyTier } from './notify-tier'

export type ReadEntitled = Convo & { muted: boolean; notifyTier: NotifyTier | 'mute'; muteUntil: Date | null; muteChoice: MuteChoice }

export async function requireReadEntitlement(db: Db, actor: Actor, conversationId: string): Promise<ReadEntitled> {
  const convo = await loadConvo(db, conversationId)
  if (!convo) throw fail.notFound('Conversation')
  const live = await maybeOne(db, `SELECT 1 FROM users WHERE id = $1 AND deleted_at IS NULL`, [actor.userId])
  if (!live) throw fail.notFound('Conversation')
  const member = await maybeOne<{ muted: boolean; notifyTier: NotifyTier | 'mute'; muteUntil: Date | null; muteChoice: MuteChoice }>(db,
    `SELECT ${MUTED_SQL('cm')} AS muted, ${NOTIFY_TIER_SQL('cm')} AS "notifyTier", ${MUTE_UNTIL_SQL('cm')} AS "muteUntil", ${MUTE_CHOICE_SQL('cm')} AS "muteChoice"
     FROM conversation_members cm WHERE cm.conversation_id = $1 AND cm.user_id = $2 AND cm.left_at IS NULL`, [conversationId, actor.userId])
  if (!member) throw fail.notFound('Conversation')
  if (convo.kind === 'adult_group') {
    if (convo.archivedAt) throw fail.notFound('Conversation')
  } else if (!oneToOne(convo.kind)) {
    const eligible = await maybeOne<{ ok: boolean }>(db,
      `SELECT EXISTS (SELECT 1 FROM (SELECT pr.user_id AS u, '-infinity'::timestamptz AS since FROM conversations c JOIN providers pr ON pr.id = c.provider_id WHERE c.id = $1
         UNION ALL ${qualifyingSql(convo.kind, false, '$3')}) q WHERE q.u = $2 AND ${NOT_BLOCKED}) AS ok`, [conversationId, actor.userId, businessNow()])
    if (!eligible?.ok) throw fail.notFound('Conversation')
    await requireStillReader(db, conversationId, actor.userId)
  }
  return { ...convo, ...member }
}
