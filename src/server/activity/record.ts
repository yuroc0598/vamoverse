import { logger, onLogged } from '@/lib/logger'
import { cleanProps, isEventName, type ActivitySource, type Props } from '@/lib/activity'
import type { Db } from '../db'
import { AppError } from '../errors'
import type { Actor } from '../modules/users/accounts'
import { activityRetentionDays, activitySink } from './config'
import { commandEvent } from './events'
import { dropPendingActivity, enqueueActivity, pendingActivity, settleActivity, type ActivityRow } from './sink'

export interface CommandTrace {
  actor: Actor | null
  client?: 'app' | 'web'
  sessionId?: string | null
  actionId?: string | null
  requestId: string
  appVersion?: string | null
}

function sourceOf(trace: CommandTrace): ActivitySource {
  return trace.client === 'app' ? 'ios' : trace.client === 'web' ? 'web' : 'server'
}

function base(trace: CommandTrace) {
  return { source: sourceOf(trace), userId: trace.actor?.userId ?? null, sessionId: trace.sessionId ?? null, requestId: trace.requestId, appVersion: trace.appVersion ?? null }
}

const FORGETS = new Set(['account.delete', 'family.removeJunior'])

export function recordCommandOk(name: string, trace: CommandTrace, ms: number, input: unknown, result: unknown): void {
  if (activitySink() === 'off') return
  const forget = name === 'account.delete'
  const who = forget ? { userId: null, sessionId: null } : {}
  const ts = new Date()
  enqueueActivity({ ts, ...base(trace), ...who, kind: 'command', name, ok: true, durationMs: ms, props: trace.actionId && !forget ? { action: trace.actionId } : {} })
  const event = commandEvent(name, input, result)
  if (event) enqueueActivity({ ts, ...base(trace), ...who, kind: 'event', name: event.name, ok: true, props: forget ? {} : event.props })
}

export function recordCommandFailed(name: string, trace: CommandTrace, ms: number, error: unknown): void {
  if (activitySink() === 'off') return
  const app = error instanceof AppError ? error : null
  const details = (app?.details ?? {}) as { reason?: unknown; field?: unknown }
  const props: Props = cleanProps({ reason: details.reason, field: details.field, status: app?.status ?? 500, action: trace.actionId ?? undefined }, { trustedKeys: true })
  enqueueActivity({ ts: new Date(), ...base(trace), kind: 'command', name: isEventName(name) ? name : 'unknown', ok: false, code: app?.code ?? 'internal', durationMs: ms, props })
}

export function recordEvent(row: Omit<ActivityRow, 'ts' | 'kind' | 'props'> & { kind?: ActivityRow['kind']; props?: Record<string, unknown> }): void {
  if (activitySink() === 'off') return
  enqueueActivity({ ts: new Date(), kind: 'event', ...row, props: cleanProps(row.props ?? {}, { trustedKeys: true }) })
}

async function whoToForget(db: Db, name: string, actor: Actor | null, input: unknown): Promise<{ userId: string | null; playerIds: string[] } | null> {
  if (!FORGETS.has(name) || !actor) return null
  if (name === 'family.removeJunior') {
    const playerId = (input as { playerId?: unknown } | null)?.playerId
    return typeof playerId === 'string' ? { userId: null, playerIds: [playerId] } : null
  }
  const kids = await db.query<{ id: string }>(`SELECT id FROM players WHERE guardian_user_id = $1`, [actor.userId])
  return { userId: actor.userId, playerIds: [actor.playerId, ...kids.map((k) => k.id)] }
}

function mentions(props: Props | undefined, ids: Set<string>): boolean {
  const subjects = props?.subjects
  return Array.isArray(subjects) && subjects.some((s) => typeof s === 'string' && ids.has(s))
}

async function forgetActivity(db: Db, who: { userId: string | null; playerIds: string[] }): Promise<void> {
  const ids = [...new Set([...(who.userId ? [who.userId] : []), ...who.playerIds])]
  const set = new Set(ids)
  const mine = (row: ActivityRow) => who.userId !== null && row.userId === who.userId
  const sessions = new Set(pendingActivity().filter(mine).map((row) => row.sessionId).filter((id): id is string => !!id))
  dropPendingActivity((row) => mine(row) || mentions(row.props, set) || (!!row.sessionId && sessions.has(row.sessionId)))
  await settleActivity()
  await db.query(
    `DELETE FROM activity_log
      WHERE ($1::text IS NOT NULL AND (user_id = $1 OR session_id = ANY($3::text[])
               OR session_id IN (SELECT session_id FROM activity_log WHERE user_id = $1 AND session_id IS NOT NULL)))
         OR (jsonb_typeof(props->'subjects') = 'array' AND props->'subjects' ?| $2::text[])`,
    [who.userId, ids, [...sessions]])
}

export async function safelyWhoToForget(db: Db, name: string, actor: Actor | null, input: unknown) {
  try {
    return await whoToForget(db, name, actor, input)
  } catch (error) {
    logger.warn('activity.forget_lookup_failed', { name, error })
    return null
  }
}

export async function safelyForget(db: Db, who: { userId: string | null; playerIds: string[] }): Promise<void> {
  try {
    await forgetActivity(db, who)
  } catch (error) {
    logger.warn('activity.forget_failed', { error })
  }
}

export async function pruneActivity(db: Db): Promise<number> {
  const [row] = await db.query<{ n: number }>(
    `WITH gone AS (DELETE FROM activity_log WHERE ts < now() - make_interval(days => $1) RETURNING 1) SELECT count(*)::int AS n FROM gone`, [activityRetentionDays()])
  return row?.n ?? 0
}

onLogged('activity', (level, event) => {
  if (event.startsWith('activity.') || !isEventName(event)) return
  recordEvent({ source: 'server', kind: 'error', name: event, code: level, ok: false })
})
