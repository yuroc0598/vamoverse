import { CLAIMS_COPY, TODO_THREAD_COPY as C } from '@/lib/format'
import { logger } from '@/lib/logger'
import { tx, type Db } from '../../db'
import type { Actor } from '../users/accounts'
import { todoCards, type TodoCardX } from './todo-list'
import { DONE_HISTORY_DAYS, itemTimes } from './todo-thread'

const WATCHED = new Set([
  'bookings.declineInvite', 'bookings.acceptInvite', 'bookings.moveAnswer', 'money.claimAnswer',
  'bookings.markPaid', 'events.markPaid', 'orders.markPaid', 'bookings.approve', 'bookings.decline',
  'bookings.admit', 'events.admit', 'attendance.everyoneCame',
])

export interface Watch { actor: Actor; name: string; cards: TodoCardX[] }

export const WATCH_BUDGET_MS = 1500
export const RECORD_BUDGET_MS = 2500
const STATEMENT_TIMEOUT_MS = 750
const LOCK_TIMEOUT_MS = 250

export async function withDeadline<T>(job: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), ms) })
  try {
    return await Promise.race([job.catch(() => null), late])
  } finally {
    clearTimeout(timer)
  }
}

export async function boundedTx<T>(ms: number, fn: (t: Db, live: () => boolean) => Promise<T>): Promise<T | null> {
  let live = true
  const job = tx(async (t) => {
    await t.query(`SET LOCAL statement_timeout = ${STATEMENT_TIMEOUT_MS}`)
    await t.query(`SET LOCAL lock_timeout = ${LOCK_TIMEOUT_MS}`)
    return fn(t, () => live)
  })
  try {
    return await withDeadline(job, ms)
  } finally {
    live = false
  }
}

export const changedByThisRun = (name: string, result: unknown): boolean => {
  const out = result && typeof result === 'object' ? result as Record<string, unknown> : {}
  if (name === 'money.claimAnswer') return out.message !== CLAIMS_COPY.alreadyAnswered
  if (name === 'attendance.everyoneCame') return typeof out.marked === 'number' && out.marked > 0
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

function outcomeFor(name: string, input: Record<string, unknown>, card: TodoCardX): string | null {
  const bookingPath = typeof input.bookingId === 'string' ? `/b/${input.bookingId}` : null
  if (name === 'bookings.acceptInvite') {
    return (card.kind === 'invite' || card.kind === 'invite_series') && card.path === bookingPath ? C.acceptedInvite.replace('{coach}', first(card.person?.name) || 'your coach') : null
  }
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

export async function watchCompletion(name: string, actor: Actor | null): Promise<Watch | null> {
  if (!actor || !WATCHED.has(name)) return null
  try {
    const cards = await boundedTx(WATCH_BUDGET_MS, (t) => todoCards(t, actor))
    if (!cards) {
      logger.warn('todo.watch_skipped', { name })
      return null
    }
    return { actor, name, cards }
  } catch (error) {
    logger.warn('todo.watch_failed', { name, error })
    return null
  }
}

export async function recordCompletion(watch: Watch, input: unknown, result: unknown = undefined): Promise<void> {
  try {
    const executed = input && typeof input === 'object' ? input as Record<string, unknown> : {}
    if (!changedByThisRun(watch.name, result)) return
    const done = await boundedTx(RECORD_BUDGET_MS, async (t, live) => {
      const now = new Set((await todoCards(t, watch.actor)).map((c) => c.id))
      const rows = watch.cards.filter((c) => !now.has(c.id)).flatMap((card) => {
        const outcome = outcomeFor(watch.name, executed, card)
        return outcome ? [{ card, outcome }] : []
      })
      if (!rows.length || !live()) return false
      const times = await itemTimes(t, rows.map((r) => r.card))
      if (!live()) return false
      const payload = rows.map(({ card, outcome }) => ({
        item_id: card.id, kind: card.kind, title: card.r6.title, context: card.r6.context, detail: [card.text, card.detail].filter(Boolean).join(' · '),
        path: card.path, at: (times.get(card.id) ?? new Date()).toISOString(), outcome,
      }))
      await t.query(
        `INSERT INTO todo_done (user_id, item_id, kind, title, context, detail, path, at, outcome, command)
         SELECT $1, x.item_id, x.kind, x.title, x.context, x.detail, x.path, x.at::timestamptz, x.outcome, $3
         FROM jsonb_to_recordset($2::jsonb) AS x(item_id text, kind text, title text, context text, detail text, path text, at text, outcome text)
         ON CONFLICT (user_id, item_id) DO UPDATE SET kind = EXCLUDED.kind, title = EXCLUDED.title, context = EXCLUDED.context, detail = EXCLUDED.detail,
           path = EXCLUDED.path, at = EXCLUDED.at, outcome = EXCLUDED.outcome, command = EXCLUDED.command, completed_at = now()`,
        [watch.actor.userId, JSON.stringify(payload), watch.name])
      if (!live()) return true
      await t.query(`DELETE FROM todo_done WHERE ctid IN (SELECT ctid FROM todo_done WHERE completed_at < now() - make_interval(days => $1) LIMIT 100)`, [DONE_HISTORY_DAYS])
      return true
    })
    if (done === null) logger.warn('todo.record_skipped', { name: watch.name })
  } catch (error) {
    logger.warn('todo.record_failed', { name: watch.name, error })
  }
}
