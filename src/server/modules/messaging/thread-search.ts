import { fail } from '../../errors'
import type { Db } from '../../db'
import type { Actor } from '../users/accounts'
import type { MentionSpan } from './mention-labels'
import { MESSAGE_COLUMNS_SQL, MESSAGE_JOINS_SQL, presentMessages, type MessageRow, type ShownAs } from './messages'
import { requireReadEntitlement } from './read-entitlement'
import { UPDATE_VISIBLE_SQL } from './visibility'

export const THREAD_SEARCH_PAGE = 20
export const THREAD_SEARCH_MAX = 50
export const THREAD_SEARCH_QUERY_MAX = 80
export const THREAD_SEARCH_SNIPPET = 240

export interface ThreadSearchHit { messageId: string; text: string; mentionSpans?: MentionSpan[]; sentAt: Date; sender: { label: string; shownAs: ShownAs; mine: boolean } }

export interface ThreadSearchPage { items: ThreadSearchHit[]; next: string | null }

const CURSOR = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z)~([A-Za-z0-9_]{1,80})$/

function parseCursor(after: string | null | undefined): { at: string; id: string } | null {
  if (!after) return null
  const m = CURSOR.exec(after)
  if (!m) throw fail.badRequest('That page link is not valid.')
  return { at: m[1], id: m[2] }
}

export interface Snippet { text: string; offset: number; start: number; end: number }

export function snippetWindow(body: string, query: string, size = THREAD_SEARCH_SNIPPET): Snippet {
  if (body.length <= size) return { text: body, offset: 0, start: 0, end: body.length }
  const at = Math.max(body.toLowerCase().indexOf(query.toLowerCase()), 0)
  const content = size - 2
  let start = Math.max(Math.min(at - Math.floor((content - query.length) / 2), body.length - content), 0)
  let end = Math.min(start + content, body.length)
  if (start > 0 && body.charCodeAt(start) >= 0xDC00 && body.charCodeAt(start) <= 0xDFFF) start++
  if (end < body.length && body.charCodeAt(end) >= 0xDC00 && body.charCodeAt(end) <= 0xDFFF) end--
  const lead = start > 0 ? '…' : ''
  return { text: `${lead}${body.slice(start, end)}${end < body.length ? '…' : ''}`, offset: lead.length - start, start, end }
}

export const snippetAround = (body: string, query: string, size = THREAD_SEARCH_SNIPPET): string => snippetWindow(body, query, size).text

export function spansInSnippet(spans: readonly MentionSpan[] | undefined, snippet: Snippet): MentionSpan[] {
  if (!spans?.length) return []
  return spans.filter((s) => s.start >= snippet.start && s.end <= snippet.end).map((s) => ({ start: s.start + snippet.offset, end: s.end + snippet.offset, label: s.label }))
}

export async function searchThread(db: Db, actor: Actor, conversationId: string, q: string, after?: string | null, limit?: number): Promise<ThreadSearchPage> {
  const needle = q.trim()
  if (!needle || needle.length > THREAD_SEARCH_QUERY_MAX) throw fail.badRequest('Enter a shorter word to find messages.')
  const cursor = parseCursor(after)
  const size = Math.min(Math.max(Math.trunc(limit ?? THREAD_SEARCH_PAGE), 1), THREAD_SEARCH_MAX)
  const convo = await requireReadEntitlement(db, actor, conversationId)
  const rows = await db.query<MessageRow & { cursor: string }>(
    `SELECT ${MESSAGE_COLUMNS_SQL}, to_char(m.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor ${MESSAGE_JOINS_SQL}
     WHERE m.conversation_id = $1 AND m.kind = 'text' AND ${UPDATE_VISIBLE_SQL('m', '$2', 'c', 'pr')} AND strpos(lower(m.body), lower($3)) > 0
       ${cursor ? 'AND (m.created_at, m.id) < ($5::timestamptz, $6)' : 'AND $5::text IS NULL AND $6::text IS NULL'}
     ORDER BY m.created_at DESC, m.id DESC LIMIT $4`, [conversationId, actor.userId, needle, size + 1, cursor?.at ?? null, cursor?.id ?? null])
  const page = rows.slice(0, size)
  const presented = await presentMessages(db, actor, convo, page)
  await requireReadEntitlement(db, actor, conversationId)
  const items = presented.map((m): ThreadSearchHit => {
    const snippet = snippetWindow(m.body, needle)
    const spans = spansInSnippet(m.mentionSpans, snippet)
    return {
      messageId: m.id, text: snippet.text, ...(spans.length ? { mentionSpans: spans } : {}), sentAt: m.createdAt,
      sender: { label: m.senderName, shownAs: m.senderShownAs ?? 'real', mine: m.mine },
    }
  })
  return { items, next: rows.length > size ? `${page[page.length - 1].cursor}~${page[page.length - 1].id}` : null }
}
