import { createHmac } from 'crypto'
import { MESSAGE_COPY } from '@/lib/format'
import { secret } from '../../config'
import type { Db } from '../../db'
import { fail } from '../../errors'

export const MENTIONS_MAX = 20

const REF_LENGTH = 22

export function mentionRef(conversationId: string, senderUserId: string, targetUserId: string): string {
  return createHmac('sha256', secret('LINK_SECRET')).update(`chat-mention:v1:${conversationId}:${senderUserId}:${targetUserId}`).digest('base64url').slice(0, REF_LENGTH)
}

export async function mentionableUsers(db: Db, conversationId: string, providerId: string | null, senderUserId: string): Promise<string[]> {
  const rows = await db.query<{ userId: string }>(
    `SELECT m.user_id AS "userId" FROM conversation_members m
     JOIN users u ON u.id = m.user_id AND u.deleted_at IS NULL
     WHERE m.conversation_id = $1 AND m.left_at IS NULL AND m.user_id <> $2
       AND EXISTS (SELECT 1 FROM conversation_members sm JOIN users su ON su.id = sm.user_id AND su.deleted_at IS NULL
         WHERE sm.conversation_id = $1 AND sm.user_id = $2 AND sm.left_at IS NULL)
       AND NOT EXISTS (SELECT 1 FROM user_blocks b WHERE (b.blocker_user_id = $2 AND b.blocked_user_id = m.user_id) OR (b.blocker_user_id = m.user_id AND b.blocked_user_id = $2))
       AND ($3::text IS NULL OR NOT EXISTS (SELECT 1 FROM provider_blocks vb WHERE vb.provider_id = $3 AND vb.user_id = m.user_id))
       AND NOT EXISTS (SELECT 1 FROM provider_blocks vb2 JOIN providers sp ON sp.id = vb2.provider_id
         WHERE (sp.user_id = m.user_id AND vb2.user_id = $2) OR (sp.user_id = $2 AND vb2.user_id = m.user_id))
     ORDER BY m.user_id`, [conversationId, senderUserId, providerId])
  return rows.map((r) => r.userId)
}

export const invalidMention = () => fail.badRequest(MESSAGE_COPY.mentionInvalid, { reason: 'mention_invalid', field: 'mentions' })

export async function resolveMentions(db: Db, conversationId: string, providerId: string | null, senderUserId: string, refs: string[] | undefined): Promise<string[]> {
  if (!refs?.length) return []
  if (refs.length > MENTIONS_MAX || refs.some((ref) => !/^[A-Za-z0-9_-]{22}$/.test(ref))) throw invalidMention()
  const eligible = new Map((await mentionableUsers(db, conversationId, providerId, senderUserId)).map((id) => [mentionRef(conversationId, senderUserId, id), id]))
  if (refs.some((ref) => !eligible.has(ref))) throw invalidMention()
  return [...new Set(refs.map((ref) => eligible.get(ref)!))]
}
