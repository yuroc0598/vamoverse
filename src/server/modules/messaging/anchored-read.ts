import { MESSAGE_COPY } from '@/lib/format'
import { fail } from '../../errors'
import { maybeOne, type Db } from '../../db'
import type { Actor } from '../users/accounts'
import { requireStillReader } from './group-details'
import { MESSAGE_COLUMNS_SQL, MESSAGE_JOINS_SQL, oneToOne, presentMessages, requireMember, threadViewOf, type Message, type MessageRow, type ThreadView } from './messages'
import { UPDATE_VISIBLE_SQL } from './visibility'

export const ANCHORED_DEFAULT = 25
export const ANCHORED_MAX = 100

export interface AnchoredWindow { anchorId: string; thread: ThreadView; messages: Message[]; hasOlder: boolean; hasNewer: boolean }

const bounded = (n: number | undefined, fallback: number) => Math.min(Math.max(Math.trunc(n ?? fallback), 0), ANCHORED_MAX)

export async function readAround(db: Db, actor: Actor, conversationId: string, messageId: string, before?: number, after?: number): Promise<AnchoredWindow> {
  const convo = await requireMember(db, actor, conversationId)
  if (oneToOne(convo.kind)) throw fail.badRequest(MESSAGE_COPY.onlyGroups)
  await requireStillReader(db, conversationId, actor.userId)
  const back = bounded(before, ANCHORED_DEFAULT)
  const forward = bounded(after, ANCHORED_DEFAULT)
  const anchor = await maybeOne<{ id: string }>(db,
    `SELECT m.id FROM messages m JOIN conversations c ON c.id = m.conversation_id LEFT JOIN providers pr ON pr.id = c.provider_id
     WHERE m.id = $1 AND m.conversation_id = $2 AND m.kind = 'text' AND ${UPDATE_VISIBLE_SQL('m', '$3', 'c', 'pr')}`, [messageId, conversationId, actor.userId])
  if (!anchor) throw fail.notFound('Message')
  const side = (direction: 'older' | 'newer', limit: number) => db.query<MessageRow>(
    `SELECT ${MESSAGE_COLUMNS_SQL} ${MESSAGE_JOINS_SQL}
     WHERE m.conversation_id = $1 AND ${UPDATE_VISIBLE_SQL('m', '$2', 'c', 'pr')}
       AND (m.created_at, m.id) ${direction === 'older' ? '<' : '>'} (SELECT a.created_at, a.id FROM messages a WHERE a.id = $3)
     ORDER BY m.created_at ${direction === 'older' ? 'DESC' : 'ASC'}, m.id ${direction === 'older' ? 'DESC' : 'ASC'} LIMIT $4`, [conversationId, actor.userId, messageId, limit + 1])
  const older = await side('older', back)
  const newer = await side('newer', forward)
  const own = await db.query<MessageRow>(`SELECT ${MESSAGE_COLUMNS_SQL} ${MESSAGE_JOINS_SQL} WHERE m.id = $3 AND m.conversation_id = $1 AND $2::text IS NOT NULL`, [conversationId, actor.userId, messageId])
  const rows = [...older.slice(0, back).reverse(), ...own, ...newer.slice(0, forward)]
  const messages = await presentMessages(db, actor, convo, rows)
  await requireStillReader(db, conversationId, actor.userId)
  return { anchorId: anchor.id, thread: await threadViewOf(db, actor, convo), messages, hasOlder: older.length > back, hasNewer: newer.length > forward }
}
