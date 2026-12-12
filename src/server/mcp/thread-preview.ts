import { maybeOne, type Db } from '../db'
import { fail } from '../errors'
import type { Actor } from '../modules/users/accounts'
import { loadConvo, threadViewOf } from '../modules/messaging/messages'
import {
  MUTED_SQL,
  MUTE_CHOICE_SQL,
  MUTE_UNTIL_SQL,
  NOTIFY_TIER_SQL,
  type MuteChoice,
  type NotifyTier,
} from '../modules/messaging/notify-tier'

/** Side-effect-free draft preview: membership + title + cantSend WITHOUT marking the thread read.
 *  `messages.read` (readThread) UPDATEs last_read_at, so draft flows must use this instead. */
export async function threadPreviewForDraft(
  db: Db,
  actor: Actor,
  conversationId: string,
): Promise<{ title: string; cantSend: string | null }> {
  const convo = await loadConvo(db, conversationId)
  if (!convo || convo.archivedAt) throw fail.notFound('Conversation')
  const member = await maybeOne<{ muted: boolean; notifyTier: NotifyTier | 'mute'; muteUntil: Date | null; muteChoice: MuteChoice }>(
    db,
    `SELECT ${MUTED_SQL('cm')} AS muted, ${NOTIFY_TIER_SQL('cm')} AS "notifyTier", ${MUTE_UNTIL_SQL('cm')} AS "muteUntil", ${MUTE_CHOICE_SQL('cm')} AS "muteChoice"
     FROM conversation_members cm WHERE cm.conversation_id = $1 AND cm.user_id = $2 AND cm.left_at IS NULL`,
    [conversationId, actor.userId],
  )
  if (!member) throw fail.notFound('Conversation')
  const view = await threadViewOf(db, actor, { ...convo, ...member })
  return { title: view.title, cantSend: view.cantSend }
}
