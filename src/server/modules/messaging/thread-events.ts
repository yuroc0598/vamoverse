import { type Db } from '../../db'
import { fail } from '../../errors'
import type { Actor } from '../users/accounts'
import { bookingRecapFor } from './booking-recap'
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

export async function threadEvents(db: Db, actor: Actor, threadId: string, at?: Date | null): Promise<ThreadEvents> {
  const [convo] = await db.query<{ providerId: string; kind: string; timezone: string }>(
    `SELECT c.provider_id AS "providerId", c.kind, pr.timezone FROM conversations c JOIN providers pr ON pr.id = c.provider_id WHERE c.id = $1`, [threadId])
  if (!convo || convo.kind !== 'direct') throw fail.notFound('Conversation')
  await requireMember(db, actor, threadId)
  const dayWhere = at === undefined
    ? `(m.created_at AT TIME ZONE pr.timezone)::date = (now() AT TIME ZONE pr.timezone)::date`
    : `(m.created_at AT TIME ZONE pr.timezone)::date = (COALESCE($3::timestamptz, now()) AT TIME ZONE pr.timezone)::date`
  const params = at === undefined ? [threadId, actor.userId] : [threadId, actor.userId, at]
  const rows = await db.query<{ id: string; updateKind: string }>(
    `SELECT m.id, m.update_kind AS "updateKind" FROM messages m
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
    const [subject] = await db.query<{ bookingId: string }>(`SELECT subject_id AS "bookingId" FROM messages WHERE id = $1`, [row.id])
    const parts = subject ? await bookingRecapFor(db, subject.bookingId, convo.timezone) : null
    if (!parts) continue
    recap.push({
      id: row.id,
      title: actor.userId === parts.coachUserId ? `${parts.family} booked ${parts.item}` : `I booked ${parts.item} with ${parts.coach}`,
      detail: parts.when,
      date: parts.date,
    })
  }
  return { todayCount: rows.length, labels, recap }
}
