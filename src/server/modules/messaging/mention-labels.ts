import { MESSAGE_COPY } from '@/lib/format'
import type { Db } from '../../db'
import { HOST_SQL, memberLabel } from './messages'
import { MENTION_TOKEN, mentionableUsers } from './mentions'

export interface MentionSpan { start: number; end: number; label: string }

export const SELF_MENTION_LABEL = 'Me'

export interface MentionSource { key: string; messageId: string; body: string }

export async function mentionSpansFor(db: Db, conversationId: string, viewerUserId: string, viewerHost: boolean, sources: MentionSource[]): Promise<Map<string, MentionSpan[]>> {
  const out = new Map<string, MentionSpan[]>()
  if (!sources.length) return out
  const convo = await db.query<{ kind: string; providerId: string | null }>(`SELECT kind, provider_id AS "providerId" FROM conversations WHERE id = $1`, [conversationId])
  if (!convo.length || convo[0].kind === 'direct' || convo[0].kind === 'pair') return out
  const rows = await db.query<{ messageId: string; body: string; userId: string; start: number; end: number }>(
    `SELECT s.message_id AS "messageId", m.body, s.mentioned_user_id AS "userId", s.start_offset AS start, s.end_offset AS "end"
     FROM chat_message_mention_spans s JOIN messages m ON m.id = s.message_id AND m.conversation_id = s.conversation_id
     WHERE s.conversation_id = $1 AND s.message_id = ANY($2::text[]) AND m.kind = 'text' ORDER BY s.message_id, s.ordinal`, [conversationId, [...new Set(sources.map((s) => s.messageId))]])
  if (!rows.length) return out
  const canMention = new Set(await mentionableUsers(db, conversationId, convo[0].providerId, viewerUserId))
  const wanted = [...new Set(rows.map((r) => r.userId).filter((id) => id !== viewerUserId && canMention.has(id)))]
  const people = wanted.length ? await db.query<{ userId: string; name: string; host: boolean; showName: boolean; alias: string | null }>(
    `SELECT u.id AS "userId", u.display_name AS name, COALESCE(${HOST_SQL('u.id')}, false) AS host, m.show_name AS "showName", m.alias
     FROM conversation_members m JOIN users u ON u.id = m.user_id AND u.deleted_at IS NULL JOIN conversations c ON c.id = m.conversation_id LEFT JOIN providers pr ON pr.id = c.provider_id
     WHERE m.conversation_id = $1 AND m.left_at IS NULL AND u.id = ANY($2::text[])`, [conversationId, wanted]) : []
  const labels = new Map<string, string>()
  for (const p of people) {
    const label = memberLabel(viewerHost, { mine: false, host: p.host, showName: Boolean(p.showName), alias: p.alias, name: p.name, photoUrl: null }).trim()
    if (label && label !== MESSAGE_COPY.memberNoName) labels.set(p.userId, label)
  }
  const viewerActive = rows.some((r) => r.userId === viewerUserId)
    ? (await db.query(`SELECT 1 FROM conversation_members m JOIN users u ON u.id = m.user_id AND u.deleted_at IS NULL WHERE m.conversation_id = $1 AND m.user_id = $2 AND m.left_at IS NULL`, [conversationId, viewerUserId])).length > 0
    : false
  const byMessage = new Map<string, typeof rows>()
  for (const r of rows) byMessage.set(r.messageId, [...(byMessage.get(r.messageId) ?? []), r])
  for (const source of sources) {
    const spans: MentionSpan[] = []
    for (const r of byMessage.get(source.messageId) ?? []) {
      if (r.body !== source.body || source.body.slice(r.start, r.end) !== MENTION_TOKEN) continue
      const label = r.userId === viewerUserId ? (viewerActive ? SELF_MENTION_LABEL : undefined) : labels.get(r.userId)
      if (label) spans.push({ start: r.start, end: r.end, label })
    }
    if (spans.length) out.set(source.key, spans)
  }
  return out
}
