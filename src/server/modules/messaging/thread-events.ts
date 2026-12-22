import { formatDateTime } from '@/lib/time'
import { CHAT_UPDATE_ACTIONS, type ChatUpdateKind } from '@/lib/format'
import { businessNow } from '../../business-clock'
import { type Db } from '../../db'
import { fail } from '../../errors'
import type { Actor } from '../users/accounts'
import { requireMember, resolvePaymentId, resolveUpdateButtons, inviteStateFor, inviteKindsFor, type InviteKind } from './messages'
import { personSpans } from './person-spans'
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
  registrationId: string | null
  // Build 72: inviteState is non-null ONLY on booking-subject invite updates
  // (waiting/accepted/declined/cancelled/expired from the booking status); action
  // buttons (Accept/Decline) are present iff waiting.
  inviteState?: 'waiting' | 'accepted' | 'declined' | 'cancelled' | 'expired' | null
  inviteKind?: InviteKind | null
  // 6.8 syslines: personSpans indexes `detail`, except booking_confirmed
  // where it indexes `title`; paymentId is the Money focus row (nullable).
  personSpans?: import('./person-spans').PersonSpan[]
  paymentId?: string | null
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

const SHORT_LABELS: Record<string, string> = {
  booking_confirmed: 'lesson booked',
  booking_moved: 'lesson moved', lesson_moved: 'lesson moved',
  invite: 'camp invite',
  booking_cancelled: 'lesson cancelled', lesson_cancelled: 'lesson cancelled',
  payment_remind: 'payment reminder',
  payment_sent: 'payment sent', payment_received: 'payment sent',
  dispute: 'payment not received',
  refund: 'refund sent',
  waitlist: 'waitlist update',
  court_changed: 'court changed',
  camp_day_cancelled: 'camp day cancelled',
  camp_day_plan: 'day plan posted',
}

export async function threadEvents(db: Db, actor: Actor, threadId: string, at?: Date | null): Promise<ThreadEvents> {
  const [convo] = await db.query<{ providerId: string; kind: string; timezone: string; directUserId: string | null }>(
    `SELECT c.provider_id AS "providerId", c.kind, pr.timezone, c.direct_user_id AS "directUserId" FROM conversations c JOIN providers pr ON pr.id = c.provider_id WHERE c.id = $1`, [threadId])
  if (!convo || convo.kind !== 'direct') throw fail.notFound('Conversation')
  await requireMember(db, actor, threadId)
  const [viewer] = await db.query<{ timezone: string | null }>(`SELECT timezone FROM users WHERE id = $1`, [actor.userId])
  const viewerTz = viewer?.timezone ?? convo.timezone
  const ref = (at ?? businessNow()).toISOString()
  const rows = await db.query<{ id: string; updateKind: string; title: string; body: string; audience: string | null; createdAt: Date; subjectType: string | null; subjectId: string | null }>(
    `SELECT m.id, m.update_kind AS "updateKind", m.title, m.body, m.audience, m.created_at AS "createdAt",
       m.subject_type AS "subjectType", m.subject_id AS "subjectId" FROM messages m
     JOIN conversations c ON c.id = m.conversation_id JOIN providers pr ON pr.id = c.provider_id
     WHERE m.conversation_id = $1 AND m.kind = 'update' AND ${UPDATE_VISIBLE_SQL('m', '$2', 'c', 'pr')}
       AND (m.created_at AT TIME ZONE $4)::date = ($3::timestamptz AT TIME ZONE $4)::date
     ORDER BY m.created_at, m.id`, [threadId, actor.userId, ref, viewerTz])
  const labels: string[] = rows.map((r) =>
    r.updateKind === 'invite' && r.subjectType !== 'registration' ? 'invite' : (SHORT_LABELS[r.updateKind] ?? r.updateKind))
  // 6.8 syslines: span candidates (coach + family) resolved once per call.
  const [pr] = await db.query<{ userId: string; coach: string }>(
    `SELECT pr.user_id AS "userId", u.display_name AS coach FROM providers pr JOIN users u ON u.id = pr.user_id WHERE pr.id = $1`, [convo.providerId])
  const [fam] = convo.directUserId
    ? await db.query<{ userId: string; family: string }>(`SELECT id AS "userId", display_name AS family FROM users WHERE id = $1`, [convo.directUserId])
    : []
  const people = [...(pr ? [{ userId: pr.userId, name: pr.coach }] : []), ...(fam ? [{ userId: fam.userId, name: fam.family }] : [])]
  const viewerPerson = { userId: actor.userId, name: actor.displayName }
  const inviteKinds = await inviteKindsFor(db, rows
    .filter((r) => r.updateKind === 'invite' && r.subjectId)
    .map((r) => ({ key: r.id, subjectType: r.subjectType, subjectId: r.subjectId! })))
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
      const title = actor.userId === b.coachUserId ? `${b.family} booked ${noun}` : `You booked ${noun} with ${b.coach}`
      recap.push({
        id: row.id,
        kind: 'booking_confirmed',
        title,
        detail: when,
        date: shortDate(new Date(b.startsAt), viewerTz),
        action: base ? { label: base.label, path: `/sessions/${b.sessionId}` } : null,
        secondAction: null,
        bookingId: b.bookingId,
        registrationId: null,
        inviteState: null,
        personSpans: personSpans(title, people, viewerPerson),
      })
      continue
    }
    const buttons = await resolveUpdateButtons(db, row.updateKind as ChatUpdateKind, row.subjectType, row.subjectId, row.id)
    const theyLink = row.updateKind === 'payment_sent' && row.audience === 'coach' && fam
      ? [{ word: 'they', userId: fam.userId, name: fam.family.trim().split(/\s+/)[0] ?? fam.family }]
      : undefined
    recap.push({
      id: row.id,
      kind: row.updateKind as ChatUpdateKind,
      title: row.title,
      detail: row.body,
      date: shortDate(new Date(row.createdAt), viewerTz),
      action: buttons.action,
      secondAction: buttons.secondAction,
      bookingId: row.subjectType === 'booking' ? row.subjectId : null,
      registrationId: row.subjectType === 'registration' ? row.subjectId : null,
      inviteState: await inviteStateFor(db, row.subjectType, row.subjectId, row.updateKind as string),
      inviteKind: row.updateKind === 'invite' ? inviteKinds.get(row.id) ?? null : null,
      personSpans: personSpans(row.body, people, viewerPerson, theyLink),
      paymentId: await resolvePaymentId(db, row.updateKind as ChatUpdateKind, row.subjectType, row.subjectId),
    })
  }
  return { todayCount: rows.length, labels, recap }
}
