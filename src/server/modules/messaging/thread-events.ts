import { formatDateTime } from '@/lib/time'
import { type Db } from '../../db'
import { fail } from '../../errors'
import type { Actor } from '../users/accounts'
import { requireMember } from './messages'
import { UPDATE_VISIBLE_SQL } from './visibility'

export interface ThreadEventRecap {
  id: string
  title: string
  detail: string
  date: string
}

export interface ThreadEvents {
  todayCount: number
  labels: string[]
  recap: ThreadEventRecap[]
}

const KIND_NOUNS: Record<string, string> = { private: 'a private lesson', semi_private: 'a group lesson', group: 'a group lesson', hitting: 'a paid hitting lesson' }

const whenText = (startsAt: Date, timeZone: string): string =>
  formatDateTime(startsAt, timeZone, { minute: undefined })

const shortDate = (startsAt: Date, timeZone: string): string =>
  formatDateTime(startsAt, timeZone, { weekday: undefined, hour: undefined, minute: undefined })

export async function threadEvents(db: Db, actor: Actor, threadId: string, at?: Date | null): Promise<ThreadEvents> {
  const [convo] = await db.query<{ providerId: string; kind: string; timezone: string; directUserId: string | null }>(
    `SELECT c.provider_id AS "providerId", c.kind, pr.timezone, c.direct_user_id AS "directUserId" FROM conversations c JOIN providers pr ON pr.id = c.provider_id WHERE c.id = $1`, [threadId])
  if (!convo || convo.kind !== 'direct') throw fail.notFound('Conversation')
  await requireMember(db, actor, threadId)
  const dayWhere = at === undefined
    ? `(m.created_at AT TIME ZONE pr.timezone)::date = (now() AT TIME ZONE pr.timezone)::date`
    : `(m.created_at AT TIME ZONE pr.timezone)::date = (COALESCE($3::timestamptz, now()) AT TIME ZONE pr.timezone)::date`
  const params = at === undefined ? [threadId, actor.userId] : [threadId, actor.userId, at]
  const rows = await db.query<{ id: string; updateKind: string; subjectId: string | null }>(
    `SELECT m.id, m.update_kind AS "updateKind", m.subject_id AS "subjectId" FROM messages m
     JOIN conversations c ON c.id = m.conversation_id JOIN providers pr ON pr.id = c.provider_id
     WHERE m.conversation_id = $1 AND m.kind = 'update' AND ${UPDATE_VISIBLE_SQL('m', '$2', 'c', 'pr')} AND ${dayWhere}
     ORDER BY m.created_at`, params)
  const labels: string[] = []
  if (rows.some((r) => r.updateKind === 'booking_confirmed')) labels.push('lesson booked')
  if (rows.some((r) => r.updateKind === 'booking_cancelled' || r.updateKind === 'lesson_cancelled')) labels.push('lesson cancelled')
  const reminders = rows.filter((r) => r.updateKind === 'payment_remind').length
  if (reminders === 1) labels.push('payment reminder')
  else if (reminders > 1) labels.push(`payment reminder +${reminders}`)
  const recap: ThreadEventRecap[] = []
  for (const row of rows.filter((r) => r.updateKind === 'booking_confirmed')) {
    const [b] = await db.query<{ item: string; kind: string; startsAt: Date; coach: string; family: string; coachUserId: string }>(
      `SELECT o.title AS item, o.kind, s.starts_at AS "startsAt", cu.display_name AS coach, bu.display_name AS family, pr.user_id AS "coachUserId"
       FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id
       JOIN providers pr ON pr.id = b.provider_id JOIN users cu ON cu.id = pr.user_id JOIN users bu ON bu.id = b.booked_by_user_id
       WHERE b.id = (SELECT subject_id FROM messages WHERE id = $1)`, [row.id])
    if (!b) continue
    const noun = KIND_NOUNS[b.kind] ?? 'lesson'
    const when = whenText(new Date(b.startsAt), convo.timezone)
    recap.push({
      id: row.id,
      title: actor.userId === b.coachUserId ? `${b.family} booked ${noun}` : `I booked ${noun} with ${b.coach}`,
      detail: when,
      date: shortDate(new Date(b.startsAt), convo.timezone),
    })
  }
  return { todayCount: rows.length, labels, recap: [...recap, ...await derivedRecap(db, actor, threadId, convo, rows, at)] }
}

async function derivedRecap(db: Db, actor: Actor, threadId: string,
  convo: { providerId: string; timezone: string; directUserId: string | null },
  rows: { id: string; updateKind: string; subjectId: string | null }[], at?: Date | null): Promise<ThreadEventRecap[]> {
  if (!convo.directUserId) return []
  const covered = new Set(rows.filter((r) => r.updateKind === 'booking_confirmed' && r.subjectId).map((r) => r.subjectId as string))
  const bizDay = (col: string, tz: string, clock: string) => `(${col} AT TIME ZONE ${tz})::date = (${clock} AT TIME ZONE ${tz})::date`
  const clock = at === undefined ? 'now()' : 'COALESCE($6::timestamptz, now())'
  const params = at === undefined
    ? [convo.providerId, convo.directUserId, threadId, actor.userId, convo.timezone]
    : [convo.providerId, convo.directUserId, threadId, actor.userId, convo.timezone, at]
  const found = await db.query<{ bookingId: string; kind: string; startsAt: Date; coach: string; family: string; coachUserId: string }>(
    `SELECT b.id AS "bookingId", o.kind, s.starts_at AS "startsAt", cu.display_name AS coach, bu.display_name AS family, pr.user_id AS "coachUserId"
     FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id
     JOIN providers pr ON pr.id = b.provider_id JOIN users cu ON cu.id = pr.user_id JOIN users bu ON bu.id = b.booked_by_user_id
     WHERE b.provider_id = $1 AND b.booked_by_user_id = $2 AND b.status = 'confirmed'
     AND ${bizDay('s.starts_at', '$5', clock)}
     AND NOT EXISTS (SELECT 1 FROM messages m JOIN conversations c ON c.id = m.conversation_id JOIN providers pr2 ON pr2.id = c.provider_id
       WHERE m.conversation_id = $3 AND m.kind = 'update' AND m.update_kind = 'booking_confirmed' AND m.subject_id = b.id
       AND ${UPDATE_VISIBLE_SQL('m', '$4', 'c', 'pr2')} AND ${bizDay('m.created_at', '$5', clock)})
     ORDER BY s.starts_at, b.updated_at`, params)
  const out: ThreadEventRecap[] = []
  for (const b of found) {
    if (covered.has(b.bookingId)) continue
    const noun = KIND_NOUNS[b.kind] ?? 'lesson'
    out.push({
      id: `recap:${b.bookingId}`,
      title: actor.userId === b.coachUserId ? `${b.family} booked ${noun}` : `I booked ${noun} with ${b.coach}`,
      detail: whenText(new Date(b.startsAt), convo.timezone),
      date: shortDate(new Date(b.startsAt), convo.timezone),
    })
  }
  return out
}
