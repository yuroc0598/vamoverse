import { formatDateTime } from '@/lib/time'
import { CHAT_UPDATE_ACTIONS, type ChatUpdateKind } from '@/lib/format'
import { businessNow } from '../../business-clock'
import { type Db } from '../../db'
import { fail } from '../../errors'
import type { Actor } from '../users/accounts'
import { requireMember, resolveUpdateButtons } from './messages'
import { UPDATE_VISIBLE_SQL } from './visibility'

export interface ThreadEventAction {
  label: string
  path: string | null
}

export interface ThreadEventRecap {
  id: string
  kind: ChatUpdateKind
  title: string
  detail: string
  date: string
  action: ThreadEventAction | null
  secondAction: ThreadEventAction | null
  bookingId: string | null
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
  const [convo] = await db.query<{ providerId: string; kind: string; timezone: string }>(
    `SELECT c.provider_id AS "providerId", c.kind, pr.timezone FROM conversations c JOIN providers pr ON pr.id = c.provider_id WHERE c.id = $1`, [threadId])
  if (!convo || convo.kind !== 'direct') throw fail.notFound('Conversation')
  await requireMember(db, actor, threadId)
  const [viewer] = await db.query<{ timezone: string | null }>(`SELECT timezone FROM users WHERE id = $1`, [actor.userId])
  const viewerTz = viewer?.timezone ?? convo.timezone
  const ref = (at ?? businessNow()).toISOString()
  const rows = await db.query<{ id: string; updateKind: string; title: string; body: string; createdAt: Date; subjectType: string | null; subjectId: string | null }>(
    `SELECT m.id, m.update_kind AS "updateKind", m.title, m.body, m.created_at AS "createdAt",
       m.subject_type AS "subjectType", m.subject_id AS "subjectId" FROM messages m
     JOIN conversations c ON c.id = m.conversation_id JOIN providers pr ON pr.id = c.provider_id
     WHERE m.conversation_id = $1 AND m.kind = 'update' AND ${UPDATE_VISIBLE_SQL('m', '$2', 'c', 'pr')}
       AND (m.created_at AT TIME ZONE $4)::date = ($3::timestamptz AT TIME ZONE $4)::date
     ORDER BY m.created_at`, [threadId, actor.userId, ref, viewerTz])
  const labels: string[] = []
  const has = (kind: string): boolean => rows.some((r) => r.updateKind === kind)
  if (has('booking_confirmed')) labels.push('lesson booked')
  if (has('booking_moved') || has('lesson_moved')) labels.push('lesson moved')
  if (has('invite')) labels.push('camp invite')
  if (has('booking_cancelled') || has('lesson_cancelled')) labels.push('lesson cancelled')
  const reminders = rows.filter((r) => r.updateKind === 'payment_remind').length
  if (reminders === 1) labels.push('payment reminder')
  else if (reminders > 1) labels.push(`payment reminder +${reminders}`)
  if (has('payment_sent') || has('payment_received')) labels.push('payment sent')
  if (has('dispute')) labels.push('payment not received')
  if (has('refund')) labels.push('refund sent')
  if (has('waitlist')) labels.push('waitlist update')
  if (has('court_changed')) labels.push('court changed')
  if (has('camp_day_cancelled')) labels.push('camp day cancelled')
  if (has('camp_day_plan')) labels.push('day plan posted')
  const recap: ThreadEventRecap[] = []
  for (const row of rows) {
    if (row.updateKind === 'booking_confirmed') {
      const [b] = await db.query<{ item: string; kind: string; startsAt: Date; coach: string; family: string; coachUserId: string; sessionId: string; bookingId: string }>(
        `SELECT o.title AS item, o.kind, s.starts_at AS "startsAt", cu.display_name AS coach, bu.display_name AS family, pr.user_id AS "coachUserId",
          s.id AS "sessionId", b.id AS "bookingId"
         FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id
         JOIN providers pr ON pr.id = b.provider_id JOIN users cu ON cu.id = pr.user_id JOIN users bu ON bu.id = b.booked_by_user_id
         WHERE b.id = (SELECT subject_id FROM messages WHERE id = $1)`, [row.id])
      if (!b) continue
      const noun = KIND_NOUNS[b.kind] ?? 'lesson'
      const when = whenText(new Date(b.startsAt), viewerTz)
      const base = CHAT_UPDATE_ACTIONS['booking_confirmed' as ChatUpdateKind]
      recap.push({
        id: row.id,
        kind: 'booking_confirmed',
        title: actor.userId === b.coachUserId ? `${b.family} booked ${noun}` : `I booked ${noun} with ${b.coach}`,
        detail: when,
        date: shortDate(new Date(b.startsAt), viewerTz),
        action: base ? { label: base.label, path: `/sessions/${b.sessionId}` } : null,
        secondAction: null,
        bookingId: b.bookingId,
      })
      continue
    }
    const buttons = await resolveUpdateButtons(db, row.updateKind as ChatUpdateKind, row.subjectType, row.subjectId, row.id)
    recap.push({
      id: row.id,
      kind: row.updateKind as ChatUpdateKind,
      title: row.title,
      detail: row.body,
      date: shortDate(new Date(row.createdAt), viewerTz),
      action: buttons.action,
      secondAction: buttons.secondAction,
      bookingId: row.subjectType === 'booking' ? row.subjectId : null,
    })
  }
  return { todayCount: rows.length, labels, recap }
}
