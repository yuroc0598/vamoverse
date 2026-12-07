import { CLAIMS_COPY, TODO_THREAD_COPY as C } from '@/lib/format'
import { logger } from '@/lib/logger'
import { maybeOne, type Db } from '../../db'
import type { Actor } from '../users/accounts'
import { todoCards, type TodoCardX } from './todo-list'
import { DONE_HISTORY_DAYS, itemTimes } from './todo-thread'

const WATCHED = new Set([
  'bookings.declineInvite', 'bookings.acceptInvite', 'bookings.moveAnswer', 'money.claimAnswer',
  'bookings.markPaid', 'events.markPaid', 'orders.markPaid', 'bookings.approve', 'bookings.decline',
  'bookings.admit', 'events.admit', 'attendance.everyoneCame', 'bookings.attendance',
])

export interface Watch { actor: Actor; name: string; cards: TodoCardX[]; sessionId: string | null; priorStatus: string | null }

export const WATCH_DEADLINE_MS = 2000

export async function withDeadline<T>(job: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), ms) })
  try {
    return await Promise.race([job.catch(() => null), late])
  } finally {
    clearTimeout(timer)
  }
}

export const changedByThisRun = (name: string, watch: Watch, input: Record<string, unknown>, result: unknown): boolean => {
  const out = result && typeof result === 'object' ? result as Record<string, unknown> : {}
  if (name === 'money.claimAnswer') return out.message !== CLAIMS_COPY.alreadyAnswered
  if (name === 'attendance.everyoneCame') return typeof out.marked === 'number' && out.marked > 0
  if (name === 'bookings.attendance') return watch.priorStatus !== null && watch.priorStatus !== input.outcome
  return true
}

const IGNORED_INPUT_KEYS = new Set(['method', 'ledgerSnapshot', 'token', 'allInSeries'])

const sameInput = (action: Record<string, unknown> | null, executed: Record<string, unknown>): boolean => {
  if (!action) return false
  const keys = Object.keys(action).filter((k) => !IGNORED_INPUT_KEYS.has(k))
  return keys.length > 0 && keys.every((k) => action[k] === executed[k])
}

const first = (name: string | undefined | null) => (name ?? '').trim().split(/\s+/)[0]
const amountIn = (card: TodoCardX) => /\$[\d,]+(?:\.\d{2})?/.exec(`${card.r6.title} ${card.text}`)?.[0] ?? null
const payerOf = (card: TodoCardX) => card.person?.name ?? ''

function outcomeFor(name: string, input: Record<string, unknown>, card: TodoCardX, sessionId: string | null): string | null {
  const bookingPath = typeof input.bookingId === 'string' ? `/b/${input.bookingId}` : null
  if (name === 'bookings.acceptInvite') {
    return (card.kind === 'invite' || card.kind === 'invite_series') && card.path === bookingPath ? C.acceptedInvite.replace('{coach}', first(card.person?.name) || 'your coach') : null
  }
  if (name === 'bookings.attendance') return card.kind === 'attendance' && sessionId && card.id === `attendance:${sessionId}` ? C.attendanceSaved : null
  const action = card.actions.find((a) => a.command === name && sameInput(a.input, input))
  if (!action) return null
  if (name === 'bookings.declineInvite') return C.declinedInvite.replace('{coach}', first(card.person?.name) || 'your coach')
  if (name === 'bookings.moveAnswer') return C.confirmedMove
  if (name === 'money.claimAnswer' || name.endsWith('.markPaid')) {
    const amount = amountIn(card)
    return (amount ? C.confirmedPayment.replace('{amount}', amount) : C.confirmedPaymentNoAmount).replace('{payer}', first(payerOf(card)) || 'them')
  }
  if (name === 'bookings.approve' || name === 'bookings.admit' || name === 'events.admit') return C.letIn.replace('{name}', first(card.person?.name) || 'them')
  if (name === 'bookings.decline') return C.declinedRequest.replace('{name}', first(card.person?.name) || 'them')
  if (name === 'attendance.everyoneCame') return C.attendanceAll
  return null
}

export async function watchCompletion(db: Db, name: string, actor: Actor | null, input: unknown): Promise<Watch | null> {
  if (!actor || !WATCHED.has(name)) return null
  try {
    const prior = name === 'bookings.attendance' && input && typeof (input as { bookingId?: unknown }).bookingId === 'string'
      ? await maybeOne<{ id: string; status: string }>(db, `SELECT session_id AS id, status FROM bookings WHERE id = $1`, [(input as { bookingId: string }).bookingId])
      : null
    const cards = await withDeadline(todoCards(db, actor), WATCH_DEADLINE_MS)
    if (!cards) {
      logger.warn('todo.watch_late', { name })
      return null
    }
    return { actor, name, cards, sessionId: prior?.id ?? null, priorStatus: prior?.status ?? null }
  } catch (error) {
    logger.warn('todo.watch_failed', { name, error })
    return null
  }
}

export async function recordCompletion(db: Db, watch: Watch, input: unknown, result: unknown = undefined): Promise<void> {
  try {
    const executed = input && typeof input === 'object' ? input as Record<string, unknown> : {}
    if (!changedByThisRun(watch.name, watch, executed, result)) return
    const after = await withDeadline(todoCards(db, watch.actor), WATCH_DEADLINE_MS)
    if (!after) {
      logger.warn('todo.record_late', { name: watch.name })
      return
    }
    const now = new Set(after.map((c) => c.id))
    const gone = watch.cards.filter((c) => !now.has(c.id))
    if (!gone.length) return
    const times = await itemTimes(db, gone)
    for (const card of gone) {
      const outcome = outcomeFor(watch.name, executed, card, watch.sessionId)
      if (!outcome) continue
      await db.query(
        `INSERT INTO todo_done (user_id, item_id, kind, title, context, detail, path, at, outcome, command) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         ON CONFLICT (user_id, item_id) DO UPDATE SET kind = EXCLUDED.kind, title = EXCLUDED.title, context = EXCLUDED.context, detail = EXCLUDED.detail, path = EXCLUDED.path,
           at = EXCLUDED.at, outcome = EXCLUDED.outcome, command = EXCLUDED.command, completed_at = now()`,
        [watch.actor.userId, card.id, card.kind, card.r6.title, card.r6.context, [card.text, card.detail].filter(Boolean).join(' · '), card.path, times.get(card.id) ?? new Date(), outcome, watch.name])
    }
    await db.query(`DELETE FROM todo_done WHERE ctid IN (SELECT ctid FROM todo_done WHERE completed_at < now() - make_interval(days => $1) LIMIT 100)`, [DONE_HISTORY_DAYS])
  } catch (error) {
    logger.warn('todo.record_failed', { name: watch.name, error })
  }
}
