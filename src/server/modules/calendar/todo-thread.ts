import { TODO_THREAD_COPY as C } from '@/lib/format'
import { maybeOne, type Db } from '../../db'
import { fail } from '../../errors'
import type { Actor } from '../users/accounts'
import { unreadCount } from '../messaging/messages'
import { todoCards, type TodoCard, type TodoCardX } from './todo-list'

export const DONE_HISTORY_DAYS = 30
export const DONE_HISTORY_LIMIT = 50

export interface TodoItem {
  id: string
  kind: string
  title: string
  context: string
  detail: string
  at: string
  state: 'open' | 'done'
  outcome: string | null
  completedAt: string | null
  pending: string | null
  manual: false
  path: string
  actions: TodoCard['actions']
}

export interface TodoThread {
  count: number
  pinned: { title: 'To do'; count: number; preview: string; at: string | null }
  open: TodoItem[]
  done: TodoItem[]
  history: { days: number; limit: number }
}

const ids = (rows: { id: string }[]) => rows.map((r) => r.id)

export async function itemTimes(db: Db, cards: TodoCard[]): Promise<Map<string, Date>> {
  const out = new Map<string, Date>()
  const by = (kind: string) => cards.filter((c) => c.kind === kind).map((c) => c.id)
  const after = (id: string) => id.slice(id.indexOf(':') + 1)
  const put = (rows: { id: string; at: Date | null }[], key: (id: string) => string) => { for (const r of rows) if (r.at) out.set(key(r.id), new Date(r.at)) }
  const invites = by('invite').map(after)
  if (invites.length) put(await db.query(`SELECT id, created_at AS at FROM bookings WHERE id = ANY($1::text[])`, [invites]), (id) => `invite:${id}`)
  const series = by('invite_series').map(after).map((v) => v.split(':'))
  for (const [offeringId, playerId] of series) {
    const row = await maybeOne<{ at: Date }>(db, `SELECT min(created_at) AS at FROM bookings WHERE offering_id = $1 AND player_id = $2 AND status = 'invited'`, [offeringId, playerId])
    if (row?.at) out.set(`invite_series:${offeringId}:${playerId}`, new Date(row.at))
  }
  const offers = by('offer').map(after)
  if (offers.length) {
    put(await db.query(`SELECT id, COALESCE(offer_expires_at - interval '30 minutes', created_at) AS at FROM bookings WHERE id = ANY($1::text[])`, [offers]), (id) => `offer:${id}`)
    put(await db.query(`SELECT id, created_at AS at FROM event_registrations WHERE id = ANY($1::text[])`, [offers]), (id) => `offer:${id}`)
  }
  const moves = by('move_ok').map(after)
  if (moves.length) put(await db.query(`SELECT id, moved_at AS at FROM bookings WHERE id = ANY($1::text[])`, [moves]), (id) => `move:${id}`)
  const pays = by('pay').map(after)
  if (pays.length) {
    put(await db.query(`SELECT id, created_at AS at FROM bookings WHERE id = ANY($1::text[])`, [pays]), (id) => `pay:${id}`)
    put(await db.query(`SELECT id, created_at AS at FROM event_registrations WHERE id = ANY($1::text[])`, [pays]), (id) => `pay:${id}`)
  }
  const checks = by('claim_check').map(after)
  if (checks.length) put(await db.query(`SELECT id, created_at AS at FROM claim_checks WHERE id = ANY($1::text[])`, [checks]), (id) => `check:${id}`)
  const claims = by('claim').map(after)
  if (claims.length) {
    put(await db.query(`SELECT COALESCE(order_id, id) AS id, max(sent_at) AS at FROM bookings WHERE COALESCE(order_id, id) = ANY($1::text[]) GROUP BY 1`, [claims]), (id) => `claim:${id}`)
    put(await db.query(`SELECT COALESCE(order_id, id) AS id, max(sent_at) AS at FROM event_registrations WHERE COALESCE(order_id, id) = ANY($1::text[]) GROUP BY 1`, [claims]), (id) => `claim:${id}`)
  }
  const requests = by('join_request').map(after)
  if (requests.length) put(await db.query(`SELECT id, created_at AS at FROM bookings WHERE id = ANY($1::text[])`, [requests]), (id) => `request:${id}`)
  const waiting = by('waiting').map(after)
  if (waiting.length) put(await db.query(`SELECT id, COALESCE(waitlisted_at, created_at) AS at FROM bookings WHERE id = ANY($1::text[])`, [waiting]), (id) => `waiting:${id}`)
  const attendance = by('attendance').map(after)
  if (attendance.length) put(await db.query(`SELECT id, ends_at AS at FROM sessions WHERE id = ANY($1::text[])`, [attendance]), (id) => `attendance:${id}`)
  void ids
  return out
}

const secondary = (actions: TodoCard['actions']) => {
  const primary = actions.find((a) => a.style === 'primary') ?? actions[0]
  if (!primary) return []
  const other = actions.find((a) => a !== primary && a.key !== 'message')
  return other ? [primary, other] : [primary]
}

export async function openItems(db: Db, actor: Actor, cards?: TodoCardX[], at?: Date | null): Promise<TodoItem[]> {
  const all = cards ?? await todoCards(db, actor, at)
  const times = await itemTimes(db, all)
  const now = new Date()
  return all.map((card) => ({
    id: card.id, kind: card.kind, title: card.r6.title, context: card.r6.context, detail: [card.text, card.detail].filter(Boolean).join(' · '),
    at: (times.get(card.id) ?? now).toISOString(), state: 'open' as const, outcome: null, completedAt: null,
    pending: card.r6.pending ?? null, manual: false as const, path: card.path, actions: secondary(card.actions),
  })).sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id))
}

interface DoneRow { id: string; kind: string; title: string; context: string; detail: string; at: Date; outcome: string; completedAt: Date; path: string }

export async function doneItems(db: Db, actor: Actor, openIds: Set<string>): Promise<TodoItem[]> {
  const rows = await db.query<DoneRow>(
    `SELECT item_id AS id, kind, title, context, detail, at, outcome, completed_at AS "completedAt", path FROM todo_done
     WHERE user_id = $1 AND completed_at > now() - make_interval(days => $2) ORDER BY completed_at DESC, item_id LIMIT $3`, [actor.userId, DONE_HISTORY_DAYS, DONE_HISTORY_LIMIT + openIds.size])
  return rows.filter((r) => !openIds.has(r.id)).slice(0, DONE_HISTORY_LIMIT).map((r) => ({
    id: r.id, kind: r.kind, title: r.title, context: r.context, detail: r.detail, at: new Date(r.at).toISOString(), state: 'done' as const,
    outcome: r.outcome, completedAt: new Date(r.completedAt).toISOString(), pending: null, manual: false as const, path: r.path, actions: [],
  }))
}

export function pinnedOf(open: TodoItem[], done: TodoItem[]): TodoThread['pinned'] {
  // Newest unresolved first: a completed item must never hide an open invite.
  const byTime = (a: TodoItem, b: TodoItem) => (a.state === 'open' ? a.at : a.completedAt!).localeCompare(b.state === 'open' ? b.at : b.completedAt!)
  const newest = [...open].sort(byTime).at(-1) ?? [...done].sort(byTime).at(-1)
  return {
    title: 'To do', count: open.length,
    preview: newest ? (newest.state === 'done' ? `${C.donePrefix} · ${newest.outcome}` : newest.title) : C.empty,
    at: newest ? (newest.state === 'open' ? newest.at : newest.completedAt) : null,
  }
}

export async function todoThread(db: Db, actor: Actor, at?: Date | null): Promise<TodoThread> {
  const open = await openItems(db, actor, undefined, at)
  const done = await doneItems(db, actor, new Set(open.map((i) => i.id)))
  return { count: open.length, pinned: pinnedOf(open, done), open, done, history: { days: DONE_HISTORY_DAYS, limit: DONE_HISTORY_LIMIT } }
}

export async function todoItem(db: Db, actor: Actor, itemId: string, at?: Date | null): Promise<TodoItem> {
  const open = (await openItems(db, actor, undefined, at)).find((i) => i.id === itemId)
  if (open) return open
  const done = (await doneItems(db, actor, new Set())).find((i) => i.id === itemId)
  if (!done) throw fail.notFound('Item')
  return done
}

export async function openTodoCount(db: Db, actor: Actor, at?: Date | null): Promise<number> {
  return (await todoCards(db, actor, at)).length
}

export async function chatBadgeOf(db: Db, actor: Actor, at?: Date | null): Promise<{ unread: number; todo: number; total: number }> {
  const [unread, todo] = await Promise.all([unreadCount(db, actor.userId), openTodoCount(db, actor, at)])
  return { unread, todo, total: unread + todo }
}
