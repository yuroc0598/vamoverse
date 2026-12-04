import { createHmac } from 'crypto'
import { MESSAGE_COPY } from '@/lib/format'
import { secret } from '../../config'
import type { Db } from '../../db'
import { fail } from '../../errors'

export const MENTIONS_MAX = 20
export const MENTION_SPANS_MAX = 50
export const MENTION_TOKEN = '@member'

export interface MentionSpanInput { ref: string; start: number; end: number }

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

const REF_FORMAT = /^[A-Za-z0-9_-]{22}$/

export async function resolveMentionRefs(db: Db, conversationId: string, providerId: string | null, senderUserId: string, refs: string[] | undefined): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  if (!refs?.length) return out
  if (refs.length > MENTIONS_MAX || refs.some((ref) => !REF_FORMAT.test(ref))) throw invalidMention()
  const eligible = new Map((await mentionableUsers(db, conversationId, providerId, senderUserId)).map((id) => [mentionRef(conversationId, senderUserId, id), id]))
  for (const ref of refs) {
    const userId = eligible.get(ref)
    if (!userId) throw invalidMention()
    out.set(ref, userId)
  }
  return out
}

export async function resolveMentions(db: Db, conversationId: string, providerId: string | null, senderUserId: string, refs: string[] | undefined): Promise<string[]> {
  return [...new Set((await resolveMentionRefs(db, conversationId, providerId, senderUserId, refs)).values())]
}

export function checkMentionSpans(body: string, refs: string[] | undefined, spans: unknown): MentionSpanInput[] {
  if (spans === undefined) return []
  if (!Array.isArray(spans) || spans.length > MENTION_SPANS_MAX) throw invalidMention()
  const checked: MentionSpanInput[] = []
  let previousEnd = 0
  for (const span of spans) {
    if (!span || typeof span !== 'object' || Array.isArray(span)) throw invalidMention()
    const keys = Object.keys(span)
    const { ref, start, end } = span as Record<string, unknown>
    if (keys.length !== 3 || typeof ref !== 'string' || !REF_FORMAT.test(ref) || !Number.isSafeInteger(start) || !Number.isSafeInteger(end)) throw invalidMention()
    const from = start as number
    const to = end as number
    if (from < previousEnd || to !== from + MENTION_TOKEN.length || to > body.length || body.slice(from, to) !== MENTION_TOKEN) throw invalidMention()
    previousEnd = to
    checked.push({ ref, start: from, end: to })
  }
  const wanted = new Set(refs ?? [])
  const seen = new Set(checked.map((span) => span.ref))
  if (wanted.size !== seen.size || [...seen].some((ref) => !wanted.has(ref))) throw invalidMention()
  return checked
}
