import { MESSAGE_COPY } from '@/lib/format'
import { maybeOne, tx, type Db } from '../../db'
import { fail } from '../../errors'
import { newId } from '../../ids'
import { enqueue } from '../notifications/outbox'
import type { Actor } from '../users/accounts'
import { GROUP_RECORDS_PAGE, pinsPage, type Page, type PinRecord } from './group-details'
import { HOST_SQL, memberLabel, oneToOne, PAST_SQL, requireCoachThreadRows } from './messages'
import { MUTED_SQL } from './notify-tier'

export interface PinChange { unchanged: boolean; pinId: string | null; announcementId: string | null; messageId: string | null; pins: Page<PinRecord> }

const preview = (body: string) => (body.length > 160 ? `${body.slice(0, 157)}…` : body)

async function groupCoach(t: Db, actor: Actor, conversationId: string) {
  const convo = await requireCoachThreadRows(t, actor, conversationId)
  if (oneToOne(convo.kind)) throw fail.badRequest(MESSAGE_COPY.onlyGroups)
  const ended = Boolean((await maybeOne<{ past: boolean }>(t, `SELECT ${PAST_SQL()} AS past FROM conversations c WHERE c.id = $1`, [conversationId]))?.past)
  if (ended) throw fail.forbidden('This group has ended.', { reason: 'group_ended' })
  return convo
}

async function firstPins(db: Db, actor: Actor, conversationId: string): Promise<Page<PinRecord>> {
  return pinsPage(db, conversationId, { actor, viewerHost: true, owner: true }, null, GROUP_RECORDS_PAGE)
}

export async function announce(db: Db, actor: Actor, conversationId: string, body: string): Promise<PinChange> {
  const result = await tx(async (t) => {
    const convo = await groupCoach(t, actor, conversationId)
    const messageId = newId('msg')
    const announcementId = newId('gan')
    const pinId = newId('gpn')
    await t.query(`INSERT INTO messages (id, conversation_id, sender_user_id, body) VALUES ($1, $2, $3, $4)`, [messageId, conversationId, actor.userId, body])
    const at = (await maybeOne<{ at: string }>(t, `SELECT created_at::text AS at FROM messages WHERE id = $1`, [messageId]))!.at
    await t.query(`UPDATE conversations SET last_message_at = now() WHERE id = $1`, [conversationId])
    await t.query(`UPDATE conversation_members SET last_read_at = now() WHERE conversation_id = $1 AND user_id = $2`, [conversationId, actor.userId])
    await t.query(`INSERT INTO chat_group_announcements (id, conversation_id, author_user_id, body, message_id, created_at) VALUES ($1, $2, $3, $4, $5, $6::timestamptz)`, [announcementId, conversationId, actor.userId, body, messageId, at])
    await t.query(`INSERT INTO chat_group_pins (id, conversation_id, kind, announcement_id, body, author_user_id, origin_at, pinned_by_user_id) VALUES ($1, $2, 'announcement', $3, $4, $5, $6::timestamptz, $5)`, [pinId, conversationId, announcementId, body, actor.userId, at])
    const me = (await maybeOne<{ alias: string | null; showName: boolean; photoUrl: string | null }>(t,
      `SELECT m.alias, m.show_name AS "showName", u.avatar_url AS "photoUrl" FROM conversation_members m JOIN users u ON u.id = m.user_id WHERE m.conversation_id = $1 AND m.user_id = $2`, [conversationId, actor.userId]))!
    const recipients = await t.query<{ userId: string; host: boolean }>(
      `SELECT m.user_id AS "userId", ${HOST_SQL('m.user_id')} AS host FROM conversation_members m JOIN conversations c ON c.id = m.conversation_id LEFT JOIN providers pr ON pr.id = c.provider_id
       WHERE m.conversation_id = $1 AND m.user_id <> $2 AND m.left_at IS NULL AND NOT ${MUTED_SQL('m')}
         AND NOT EXISTS (SELECT 1 FROM provider_blocks vb WHERE vb.provider_id = c.provider_id AND vb.user_id = m.user_id)`, [conversationId, actor.userId])
    const link = `/messages/${conversationId}`
    for (const r of recipients) {
      const name = memberLabel(r.host, { ...me, mine: false, host: true, name: actor.displayName })
      await enqueue(t, {
        userId: r.userId, kind: 'message.broadcast', title: MESSAGE_COPY.fromIn.replace('{name}', name).replace('{title}', convo.title), body: preview(body),
        link, dedupeKey: `msg:${messageId}:${r.userId}`, email: false, sms: false,
      })
    }
    return { unchanged: false, pinId, announcementId, messageId }
  })
  return { ...result, pins: await firstPins(db, actor, conversationId) }
}

export async function pinMessage(db: Db, actor: Actor, conversationId: string, messageId: string): Promise<PinChange> {
  const result = await tx(async (t) => {
    await groupCoach(t, actor, conversationId)
    const message = await maybeOne<{ body: string; authorId: string; at: string }>(t,
      `SELECT body, sender_user_id AS "authorId", created_at::text AS at FROM messages WHERE id = $1 AND conversation_id = $2 AND kind = 'text'`, [messageId, conversationId])
    if (!message) throw fail.notFound('Message')
    const announcement = await maybeOne<{ id: string }>(t, `SELECT id FROM chat_group_announcements WHERE message_id = $1 AND conversation_id = $2`, [messageId, conversationId])
    const pinId = newId('gpn')
    const rows = announcement
      ? await t.query<{ id: string }>(`INSERT INTO chat_group_pins (id, conversation_id, kind, announcement_id, body, author_user_id, origin_at, pinned_by_user_id) VALUES ($1, $2, 'announcement', $3, $4, $5, $6::timestamptz, $7) ON CONFLICT DO NOTHING RETURNING id`,
        [pinId, conversationId, announcement.id, message.body, message.authorId, message.at, actor.userId])
      : await t.query<{ id: string }>(`INSERT INTO chat_group_pins (id, conversation_id, kind, message_id, body, author_user_id, origin_at, pinned_by_user_id) VALUES ($1, $2, 'message', $3, $4, $5, $6::timestamptz, $7) ON CONFLICT DO NOTHING RETURNING id`,
        [pinId, conversationId, messageId, message.body, message.authorId, message.at, actor.userId])
    if (rows.length) return { unchanged: false, pinId, announcementId: announcement?.id ?? null, messageId }
    const existing = await maybeOne<{ id: string }>(t, `SELECT id FROM chat_group_pins WHERE conversation_id = $1 AND (message_id = $2 OR announcement_id = $3)`, [conversationId, messageId, announcement?.id ?? null])
    return { unchanged: true, pinId: existing?.id ?? null, announcementId: announcement?.id ?? null, messageId }
  })
  return { ...result, pins: await firstPins(db, actor, conversationId) }
}

export async function unpin(db: Db, actor: Actor, conversationId: string, pinId: string): Promise<PinChange> {
  const result = await tx(async (t) => {
    await groupCoach(t, actor, conversationId)
    const gone = await t.query<{ id: string }>(`DELETE FROM chat_group_pins WHERE id = $1 AND conversation_id = $2 RETURNING id`, [pinId, conversationId])
    return { unchanged: gone.length === 0, pinId: null, announcementId: null, messageId: null }
  })
  return { ...result, pins: await firstPins(db, actor, conversationId) }
}
