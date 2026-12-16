import { formatDateTime, formatTime, zonedParts } from '@/lib/time'
import { logger } from '@/lib/logger'
import { maybeOne, type Db } from '../../db'
import { businessNow } from '../../business-clock'
import { OPEN_STATUSES } from '../bookings/status'
import { postUpdate, renderUpdate, UPDATE_VALUE_MAX, type PostUpdateInput, type PostUpdateResult, type UpdateAudience } from './updates'
import { regDaysSql } from '../events/coverage'

const CONTROL = /[\u0000-\u001f\u007f\u2028\u2029]/g
const DAY_MS = 86_400_000
const first = (name: string | null | undefined) => (name ?? '').trim().split(/\s+/)[0] ?? ''

function usable(value: string | null | undefined): string {
  return (value ?? '').replace(CONTROL, ' ').replace(/\s+/g, ' ').trim().slice(0, UPDATE_VALUE_MAX).trim()
}

export const clock = (at: Date, timeZone: string) => formatTime(at, timeZone).replace(/[\u202f\u00a0]/g, ' ').replace(':00 ', ' ')
export const dated = (at: Date, timeZone: string) => formatDateTime(at, timeZone, { hour: undefined, minute: undefined })

export function dayLabel(at: Date, timeZone: string, weekday: 'short' | 'long', now = businessNow()): string {
  const ahead = at.getTime() - now.getTime()
  return ahead >= -DAY_MS && ahead < 7 * DAY_MS ? new Intl.DateTimeFormat('en-US', { timeZone, weekday }).format(at) : dated(at, timeZone)
}

export function movedWording(from: Date, to: Date, timeZone: string, now = businessNow()): { day: string; from: string; to: string } {
  const day = dayLabel(from, timeZone, 'short', now)
  if (zonedParts(from, timeZone).date !== zonedParts(to, timeZone).date) return { day, from: clock(from, timeZone), to: `${dated(to, timeZone)} at ${clock(to, timeZone)}` }
  const a = clock(from, timeZone)
  const b = clock(to, timeZone)
  return { day, from: a.slice(-2) === b.slice(-2) ? a.slice(0, -3) : a, to: b }
}

export type GroupLine =
  | { status: 'posted'; audiences: UpdateAudience[] }
  | { status: 'skipped'; reason: 'no_thread' | 'unusable_facts' | 'no_recipients' | 'no_new_rows' | 'unchanged' | 'unsupported_kind' }
  | { status: 'failed'; reason: 'write_failed' }

function requireRecipients(recipients: unknown): asserts recipients is string[] {
  if (!Array.isArray(recipients) || recipients.some((id) => typeof id !== 'string' || !id)) throw new Error('a Group system line needs an explicit recipient list')
}

async function guarded(t: Db, input: PostUpdateInput, recipients: string[]): Promise<GroupLine> {
  if (!recipients.length) return { status: 'skipped', reason: 'no_recipients' }
  await t.query('SAVEPOINT group_system_line')
  try {
    const result: PostUpdateResult = await postUpdate(t, input)
    await t.query('RELEASE SAVEPOINT group_system_line')
    return result.skipped ? { status: 'skipped', reason: 'no_new_rows' } : { status: 'posted', audiences: result.posted }
  } catch (error) {
    await t.query('ROLLBACK TO SAVEPOINT group_system_line')
    await t.query('RELEASE SAVEPOINT group_system_line')
    logger.error('group_system_line_failed', { kind: input.kind, subject: input.subject.id, error })
    return { status: 'failed', reason: 'write_failed' }
  }
}

const offeringThreadId = async (t: Db, offeringId: string) =>
  (await maybeOne<{ id: string }>(t, `SELECT id FROM conversations WHERE kind = 'offering' AND offering_id = $1 AND archived_at IS NULL`, [offeringId]))?.id ?? null
// Build 78 (2): session updates land in the per-date chat when one exists.
// Build 79 (8): never an archived chat — a late update for an ended date
// resolves to no thread instead of posting where nobody reads.
const threadForSession = async (t: Db, offeringId: string, sessionId: string) =>
  (await maybeOne<{ id: string }>(t, `SELECT id FROM conversations WHERE kind = 'offering' AND session_id = $1 AND archived_at IS NULL`, [sessionId]))?.id
  ?? offeringThreadId(t, offeringId)
const eventThreadId = async (t: Db, eventId: string) =>
  (await maybeOne<{ id: string }>(t, `SELECT id FROM conversations WHERE kind = 'event' AND event_id = $1`, [eventId]))?.id ?? null

export interface GroupSession { id: string; offeringId: string; title: string; providerName: string; timezone: string; startsAt: Date }

export async function postGroupLessonMoved(t: Db, session: GroupSession, from: Date): Promise<GroupLine> {
  if (new Date(from).getTime() === new Date(session.startsAt).getTime()) return { status: 'skipped', reason: 'unchanged' }
  const threadId = await threadForSession(t, session.offeringId, session.id)
  if (!threadId) return { status: 'skipped', reason: 'no_thread' }
  const recipients = (await t.query<{ id: string }>(
    `SELECT DISTINCT booked_by_user_id AS id FROM bookings WHERE session_id = $1 AND status = ANY($2)`, [session.id, OPEN_STATUSES])).map((r) => r.id)
  const moves = (await maybeOne<{ n: number }>(t,
    `SELECT count(DISTINCT event_key)::int AS n FROM messages WHERE kind = 'update' AND update_kind = 'lesson_moved' AND subject_type = 'session' AND subject_id = $1`, [session.id]))?.n ?? 0
  requireRecipients(recipients)
  const wording = movedWording(new Date(from), new Date(session.startsAt), session.timezone)
  const params = { coach: usable(first(session.providerName)), title: usable(session.title), day: usable(wording.day), from: usable(wording.from), to: usable(wording.to) }
  if (Object.values(params).some((value) => !value)) return { status: 'skipped', reason: 'unusable_facts' }
  const input: PostUpdateInput = {
    kind: 'lesson_moved', eventKey: `lesson_moved:${session.id}:m${moves + 1}`, actor: 'coach', target: { conversationId: threadId },
    params, subject: { type: 'session', id: session.id }, recipients,
  }
  return guarded(t, input, recipients)
}

export async function postGroupLessonCancelled(t: Db, session: GroupSession, recipients: string[]): Promise<GroupLine> {
  requireRecipients(recipients)
  const threadId = await threadForSession(t, session.offeringId, session.id)
  if (!threadId) return { status: 'skipped', reason: 'no_thread' }
  const params = { coach: usable(first(session.providerName)), title: usable(session.title), day: usable(dayLabel(new Date(session.startsAt), session.timezone, 'long')) }
  if (Object.values(params).some((value) => !value)) return { status: 'skipped', reason: 'unusable_facts' }
  const input: PostUpdateInput = {
    kind: 'lesson_cancelled', eventKey: `lesson_cancelled:${session.id}:c`, actor: 'coach', target: { conversationId: threadId },
    params, subject: { type: 'session', id: session.id }, recipients,
  }
  return guarded(t, input, recipients)
}

export async function postGroupCourtChanged(t: Db, session: GroupSession, court: string, place: string): Promise<GroupLine> {
  const threadId = await threadForSession(t, session.offeringId, session.id)
  if (!threadId) return { status: 'skipped', reason: 'no_thread' }
  await t.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`court_changed:${session.id}`])
  const recipients = (await t.query<{ id: string }>(
    `SELECT DISTINCT booked_by_user_id AS id FROM bookings WHERE session_id = $1 AND status = ANY($2)`, [session.id, OPEN_STATUSES])).map((r) => r.id)
  requireRecipients(recipients)
  const changes = (await maybeOne<{ n: number }>(t,
    `SELECT count(DISTINCT event_key)::int AS n FROM messages WHERE kind = 'update' AND update_kind = 'court_changed' AND subject_type = 'session' AND subject_id = $1`, [session.id]))?.n ?? 0
  const params = { coach: usable(first(session.providerName)), title: usable(session.title), day: usable(dayLabel(new Date(session.startsAt), session.timezone, 'long')), court: usable(court), place: usable(place) }
  if (Object.values(params).some((value) => !value)) return { status: 'skipped', reason: 'unusable_facts' }
  const input: PostUpdateInput = {
    kind: 'court_changed', eventKey: `court_changed:${session.id}:c${changes + 1}`, actor: 'coach', target: { conversationId: threadId },
    params, subject: { type: 'session', id: session.id }, recipients,
  }
  return guarded(t, input, recipients)
}

export async function postGroupCampDayPlan(t: Db, event: { id: string; kind: string; title: string; timezone: string; creatorName: string }, day: { id: string; startsAt: Date }, text: string): Promise<GroupLine> {
  if (event.kind !== 'camp') return { status: 'skipped', reason: 'unsupported_kind' }
  const threadId = await eventThreadId(t, event.id)
  if (!threadId) return { status: 'skipped', reason: 'no_thread' }
  const recipients = (await t.query<{ id: string }>(
    `SELECT DISTINCT r.booked_by_user_id AS id FROM event_registrations r JOIN event_options o ON o.id = r.option_id
     WHERE r.event_id = $1 AND $2 = ANY(${regDaysSql('r', 'o')}) AND r.status IN ('held','confirmed','offered')`, [event.id, day.id])).map((r) => r.id)
  requireRecipients(recipients)
  const params = { coach: usable(first(event.creatorName)), title: usable(event.title), day: usable(dayLabel(new Date(day.startsAt), event.timezone, 'long')), text: usable(text) }
  if (Object.values(params).some((value) => !value)) return { status: 'skipped', reason: 'unusable_facts' }
  const key = `camp_day_plan:${day.id}:plan`
  const rendered = renderUpdate('camp_day_plan', 'coach', params)
  const existing = await t.query<{ audience: string }>(
    `SELECT audience FROM messages WHERE conversation_id = $1 AND event_key = $2 AND kind = 'update'`, [threadId, key])
  if (!existing.length) {
    return guarded(t, {
      kind: 'camp_day_plan', eventKey: key, actor: 'coach', target: { conversationId: threadId },
      params, subject: { type: 'event_day', id: day.id }, recipients,
    }, recipients)
  }
  await t.query(
    `UPDATE messages SET body = CASE audience WHEN 'coach' THEN $3 ELSE $4 END, title = $5, created_at = now()
     WHERE conversation_id = $1 AND event_key = $2 AND kind = 'update'`, [threadId, key, rendered.coach, rendered.others, rendered.title])
  return { status: 'posted', audiences: ['coach', 'others'] }
}

export async function postGroupCampDayCancelled(t: Db, event: { id: string; kind: string; title: string; timezone: string; creatorName: string }, day: { id: string; startsAt: Date }, recipients: string[]): Promise<GroupLine> {
  requireRecipients(recipients)
  if (event.kind !== 'camp') return { status: 'skipped', reason: 'unsupported_kind' }
  const threadId = await eventThreadId(t, event.id)
  if (!threadId) return { status: 'skipped', reason: 'no_thread' }
  const params = { coach: usable(first(event.creatorName)), title: usable(event.title), day: usable(dayLabel(new Date(day.startsAt), event.timezone, 'long')) }
  if (Object.values(params).some((value) => !value)) return { status: 'skipped', reason: 'unusable_facts' }
  const input: PostUpdateInput = {
    kind: 'camp_day_cancelled', eventKey: `camp_day_cancelled:${day.id}:c`, actor: 'coach', target: { conversationId: threadId },
    params, subject: { type: 'event_day', id: day.id }, recipients,
  }
  return guarded(t, input, recipients)
}
