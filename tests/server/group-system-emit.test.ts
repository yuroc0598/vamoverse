import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db, tx } from '@/server/db'
import { logger } from '@/lib/logger'
import { addDays, daysFromToday, zonedParts } from '@/lib/time'
import { cancelSession } from '@/server/modules/bookings/engine'
import { unreadCount } from '@/server/modules/messaging/messages'
import { postGroupCampDayCancelled, postGroupLessonCancelled, postGroupLessonMoved } from '@/server/modules/messaging/group-events'
import * as updates from '@/server/modules/messaging/updates'
import { UPDATE_VISIBLE_SQL } from '@/server/modules/messaging/visibility'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'

beforeEach(resetDb)

const RAW_REASON = 'Rain at 3pm, ask Dave about Leo and the Okafor family'

async function world() {
  const coach = await makeProvider('Alex Rivera')
  const { offering, sessionIds: [sessionId] } = await makeSeries(coach, { capacity: 4 })
  const [maya, sam, outsider] = await Promise.all([makeUser('Maya Chen'), makeUser('Sam Okafor'), makeUser('Olive Out')])
  await as(maya)('bookings.create', { sessionId })
  await as(sam)('bookings.create', { sessionId })
  const thread = (await as(coach)('messages.start', { offeringId: offering.id })).threadId
  await as(coach)('messages.send', { threadId: thread, body: 'Welcome all' })
  await as(maya)('messages.threads', {})
  await as(sam)('messages.threads', {})
  const tom = await makeUser('Tom Late')
  await db.query(`INSERT INTO conversation_members (conversation_id, user_id) VALUES ($1, $2)`, [thread, tom.userId])
  const tz = (await db.query<{ timezone: string }>(`SELECT timezone FROM providers WHERE id = $1`, [coach.providerId]))[0].timezone
  return { coach, maya, sam, tom, outsider, offering, sessionId, thread, tz }
}

const startOf = async (sessionId: string) => (await db.query<{ startsAt: Date }>(`SELECT starts_at AS "startsAt" FROM sessions WHERE id = $1`, [sessionId]))[0].startsAt
const weekday = (at: Date, tz: string, style: 'short' | 'long') => new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: style }).format(at)
const lines = (thread: string) => db.query<{ audience: string; recipient: string | null; body: string; title: string; key: string; kind: string; subjectType: string; subjectId: string }>(
  `SELECT audience, recipient_user_id AS recipient, body, title, event_key AS key, update_kind AS kind, subject_type AS "subjectType", subject_id AS "subjectId"
   FROM messages WHERE conversation_id = $1 AND kind = 'update' ORDER BY created_at, audience, recipient_user_id NULLS FIRST`, [thread])
const seenBy = async (who: Actor, threadId: string) => (await as(who)('messages.read', { threadId })).messages.filter((m) => m.update)
const noticeKinds = async () => (await db.query<{ kind: string }>(`SELECT kind FROM notifications ORDER BY kind, id`)).map((n) => n.kind)
const visibleTo = async (viewer: Actor, thread: string) => (await db.query<{ kind: string }>(
  `SELECT m.update_kind AS kind FROM messages m JOIN conversations c ON c.id = m.conversation_id LEFT JOIN providers pr ON pr.id = c.provider_id
   WHERE m.conversation_id = $1 AND m.kind = 'update' AND ${UPDATE_VISIBLE_SQL('m', '$2', 'c', 'pr')} ORDER BY m.created_at, m.id`, [thread, viewer.userId])).map((r) => r.kind)

describe('a real single-session move posts one generated line to the people it actually affects', () => {
  it('stores a coach row and one row per booker with a recipient, from event facts only, and projects the neutral system shape with the stored time', async () => {
    const w = await world()
    const before = await noticeKinds()
    const lastMessageBefore = (await db.query<{ at: Date | null }>(`SELECT last_message_at AS at FROM conversations WHERE id = $1`, [w.thread]))[0].at
    const clockBefore = Date.now()
    await as(w.coach)('sessions.move', { sessionId: w.sessionId, startTime: '19:30' })
    const clockAfter = Date.now()
    const day = weekday(await startOf(w.sessionId), w.tz, 'short')
    const stored = await lines(w.thread)
    expect(stored.map((r) => [r.audience, r.recipient])).toEqual([['coach', null], ['others', w.maya.userId], ['others', w.sam.userId]].sort((a, b) => (a[0] === 'coach' ? -1 : b[0] === 'coach' ? 1 : (a[1] as string).localeCompare(b[1] as string))))
    expect(stored.find((r) => r.audience === 'coach')!.body).toBe(`You moved ${day}’s Clinic from 6 to 7:30 PM.`)
    for (const row of stored.filter((r) => r.audience === 'others')) expect(row.body).toBe(`Alex moved ${day}’s Clinic from 6 to 7:30 PM.`)
    expect(new Set(stored.map((r) => [r.kind, r.title, r.key, r.subjectType, r.subjectId].join('|')))).toEqual(new Set([`lesson_moved|Lesson moved|lesson_moved:${w.sessionId}:m1|session|${w.sessionId}`]))
    const mayaSees = await seenBy(w.maya, w.thread)
    expect(mayaSees).toHaveLength(1)
    expect(mayaSees[0]).toMatchObject({ kind: 'system', mine: false, mentionsMe: false, senderName: '', senderUsername: null, senderPhotoUrl: null, senderShownAs: null, senderProfile: null, system: null,
      body: `Alex moved ${day}’s Clinic from 6 to 7:30 PM.`, update: { kind: 'lesson_moved', title: 'Lesson moved', action: { label: 'View lesson', path: expect.stringMatching(/^\/s\//) } } })
    expect(Object.keys(mayaSees[0].update!).sort()).toEqual(['action', 'bookingId', 'inviteState', 'kind', 'paymentId', 'registrationId', 'secondAction', 'title'])
    const at = new Date(mayaSees[0].createdAt).getTime()
    expect(at).toBeGreaterThanOrEqual(clockBefore - 5_000)
    expect(at).toBeLessThanOrEqual(clockAfter + 5_000)
    expect((await seenBy(w.sam, w.thread)).map((m) => m.body)).toEqual([`Alex moved ${day}’s Clinic from 6 to 7:30 PM.`])
    expect((await seenBy(w.coach, w.thread)).map((m) => [m.body, m.mine])).toEqual([[`You moved ${day}’s Clinic from 6 to 7:30 PM.`, false]])
    expect(await visibleTo(w.tom, w.thread)).toEqual([])
    expect(await visibleTo(w.outsider, w.thread)).toEqual([])
    await expect(as(w.outsider)('messages.read', { threadId: w.thread })).rejects.toMatchObject({ code: 'not_found' })
    const after = await noticeKinds()
    const added = [...after]
    for (const kind of before) added.splice(added.indexOf(kind), 1)
    expect(added).toEqual(['session.moved', 'session.moved'])
    expect((await db.query<{ at: Date | null }>(`SELECT last_message_at AS at FROM conversations WHERE id = $1`, [w.thread]))[0].at).toEqual(lastMessageBefore)
  })

  it('posts a fresh line for every real move, including a move back to an earlier time, and nothing for a replay, a length-only change, or an unmoved edit', async () => {
    const w = await world()
    await as(w.coach)('sessions.move', { sessionId: w.sessionId, startTime: '19:30' })
    await as(w.coach)('sessions.move', { sessionId: w.sessionId, startTime: '19:30' })
    await as(w.coach)('sessions.move', { sessionId: w.sessionId, startTime: '18:00' })
    await as(w.coach)('sessions.move', { sessionId: w.sessionId, startTime: '19:30' })
    await as(w.coach)('sessions.update', { sessionId: w.sessionId, capacity: 3, note: 'Bring balls' })
    await as(w.coach)('sessions.move', { sessionId: w.sessionId, startTime: '19:30', durationMinutes: 90 })
    const day = weekday(await startOf(w.sessionId), w.tz, 'short')
    expect((await seenBy(w.maya, w.thread)).map((m) => m.body)).toEqual([
      `Alex moved ${day}’s Clinic from 6 to 7:30 PM.`, `Alex moved ${day}’s Clinic from 7:30 to 6 PM.`, `Alex moved ${day}’s Clinic from 6 to 7:30 PM.`])
    expect((await lines(w.thread)).filter((r) => r.audience === 'coach').map((r) => r.key)).toEqual([1, 2, 3].map((n) => `lesson_moved:${w.sessionId}:m${n}`))
    const again = await tx((t) => updates.postUpdate(t, { kind: 'lesson_moved', eventKey: `lesson_moved:${w.sessionId}:m3`, actor: 'coach', target: { conversationId: w.thread }, recipients: [w.maya.userId, w.sam.userId],
      params: { coach: 'Alex', title: 'Clinic', day, from: '6', to: '7:30 PM' }, subject: { type: 'session', id: w.sessionId } }))
    expect(again).toEqual({ posted: [], skipped: 'no_member' })
    expect((await lines(w.thread)).length).toBe(9)
  })

  it('words a move to another day with the original day and the new date, and a camp-style time without a doubled meridiem', async () => {
    const w = await world()
    const target = daysFromToday(5)
    await as(w.coach)('sessions.move', { sessionId: w.sessionId, date: target, startTime: '10:00' })
    const body = (await seenBy(w.maya, w.thread))[0].body
    expect(body).toMatch(/^Alex moved (Mon|Tue|Wed|Thu|Fri|Sat|Sun)’s Clinic from 6 PM to (Mon|Tue|Wed|Thu|Fri|Sat|Sun), [A-Z][a-z]{2} \d{1,2} at 10 AM\.$/)
  })

  it('sends nothing to a booker whose booking is closed, a waitlisted-out stranger or a member of the thread with no booking on that session', async () => {
    const w = await world()
    await as(w.sam)('bookings.cancel', { bookingId: (await db.query<{ id: string }>(`SELECT id FROM bookings WHERE booked_by_user_id = $1`, [w.sam.userId]))[0].id })
    await as(w.coach)('sessions.move', { sessionId: w.sessionId, startTime: '19:30' })
    expect((await seenBy(w.maya, w.thread)).length).toBe(1)
    expect(await visibleTo(w.sam, w.thread)).toEqual([])
    expect(await visibleTo(w.tom, w.thread)).toEqual([])
    expect((await lines(w.thread)).map((r) => r.recipient)).toEqual([null, w.maya.userId])
  })
})

describe('a real coach cancel posts one generated line and never the free-text reason', () => {
  it('sessions.cancel, sessions.cancelDay and day.cancel post for group sessions, to the same people who get the cancel notice, with the long weekday', async () => {
    for (const how of ['sessions.cancel', 'sessions.cancelDay', 'day.cancel'] as const) {
      await resetDb()
      const w = await world()
      const start = await startOf(w.sessionId)
      const date = zonedParts(start, w.tz).date
      try {
        if (how === 'sessions.cancel') await as(w.coach)('sessions.cancel', { sessionId: w.sessionId, reason: RAW_REASON })
        else if (how === 'sessions.cancelDay') await as(w.coach)('sessions.cancelDay', { date, reason: RAW_REASON })
        else await as(w.coach)('day.cancel', { date, reason: RAW_REASON })
      } catch (error) {
        throw new Error(`${how} ${date}: ${JSON.stringify((error as { details?: unknown }).details)} ${(error as Error).message}`)
      }
      const day = weekday(start, w.tz, 'long')
      const stored = await lines(w.thread)
      expect(stored.map((r) => [r.kind, r.audience, r.key, r.title])).toEqual([
        ['lesson_cancelled', 'coach', `lesson_cancelled:${w.sessionId}:c`, 'Lesson cancelled'],
        ['lesson_cancelled', 'others', `lesson_cancelled:${w.sessionId}:c`, 'Lesson cancelled'],
        ['lesson_cancelled', 'others', `lesson_cancelled:${w.sessionId}:c`, 'Lesson cancelled']])
      expect(stored.filter((r) => r.audience === 'others').map((r) => r.recipient).sort()).toEqual([w.maya.userId, w.sam.userId].sort())
      expect(stored.map((r) => r.body)).toEqual([`You cancelled ${day}’s Clinic.`, `Alex cancelled ${day}’s Clinic.`, `Alex cancelled ${day}’s Clinic.`])
      expect(JSON.stringify(await db.query(`SELECT * FROM messages WHERE kind = 'update'`))).not.toMatch(/Rain|Okafor|Dave|Leo|3pm/)
      const read = await seenBy(w.maya, w.thread)
      expect(JSON.stringify(read)).not.toMatch(/Rain|Okafor|Dave|Leo|3pm/)
      expect(read.map((m) => m.body)).toEqual([`Alex cancelled ${day}’s Clinic.`])
      expect(read[0]).toMatchObject({ kind: 'system', senderName: '', senderUsername: null, senderPhotoUrl: null, update: { kind: 'lesson_cancelled', title: 'Lesson cancelled', action: { label: 'View lesson', path: expect.stringMatching(/^\/s\//) } } })
      expect(await visibleTo(w.tom, w.thread)).toEqual([])
      expect((await noticeKinds()).filter((k) => k === 'session.cancelled')).toHaveLength(2)
    }
  })

  it('stays silent for cancellations that are not a coach cancelling a lesson: series changes, quiet removals and plain cancelSession calls', async () => {
    const w = await world()
    await tx((t) => cancelSession(t, w.coach.providerId, w.sessionId, null, { quiet: true, bySeries: true }))
    expect(await lines(w.thread)).toEqual([])
    const second = await makeSeries(w.coach, { capacity: 2, startTime: '10:00' })
    const thread2 = (await as(w.coach)('messages.start', { offeringId: second.offering.id })).threadId
    await tx((t) => cancelSession(t, w.coach.providerId, second.sessionIds[0], null))
    expect(await lines(thread2)).toEqual([])
  })

  it('posts the direct cancel update for a private lesson, creates no thread, and never changes the real cancel', async () => {
    const coach = await makeProvider('Alex Rivera')
    const { sessionIds: [sessionId] } = await makeSeries(coach, { kind: 'private', capacity: 1 })
    const maya = await makeUser('Maya Chen')
    await as(maya)('bookings.create', { sessionId })
    const threadsBefore = (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM conversations`))[0].n
    const done = await as(coach)('sessions.cancel', { sessionId })
    expect(done.cancelled).toBe(1)
    expect((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM conversations`))[0].n).toBe(threadsBefore)
    // No group line; the direct thread gets the typed cancel (coach + others audiences).
    expect((await db.query<{ kind: string }>(`SELECT update_kind AS kind FROM messages WHERE kind = 'update' ORDER BY audience`)).map((r) => r.kind))
      .toEqual(['booking_cancelled', 'booking_cancelled'])
  })
})

describe('a real camp-day cancel posts one generated line to the registered adults of that day', () => {
  it('goes to the event thread only, to adults with a held, confirmed or offered registration covering the day, with no child name or reason', async () => {
    const y = new Date().getUTCFullYear()
    const coach = await makeProvider('Alex Rivera')
    await connectPayouts(coach)
    await verifySafety(coach)
    await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
    const [dave, erin] = await Promise.all([makeUser('Dave Kim'), makeUser('Erin Park')])
    const kid = async (parent: Actor, name: string) => (await as(parent)('family.addJunior', { displayName: name, birthDate: `${y - 10}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
    const [noah, ivy] = [await kid(dave, 'Noah Kim'), await kid(erin, 'Ivy Park')]
    const startDate = daysFromToday(10)
    const made = await as(coach)('events.create', {
      title: 'Winter Camp', audience: 'juniors', methods: ['venmo'], capacity: 10, ageMin: 8, ageMax: 14,
      schedule: { startDate, endDate: addDays(startDate, 2), startTime: '09:00', endTime: '12:00' }, refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'All three days', priceCents: 24000 }],
    } as never)
    await as(coach)('events.publish', { eventId: made.event.id })
    const detail = await as(coach)('events.get', { eventId: made.event.id })
    const optionId = detail.options[0].id
    const dayIds = detail.days.map((d) => d.id)
    const signed = await as(dave)('events.register', { eventId: made.event.id, photoConsent: true, method: 'venmo', requestId: 'req-emit-1', entries: [{ playerId: noah, optionId }] })
    const ivyReg = (await as(erin)('events.register', { eventId: made.event.id, photoConsent: true, method: 'venmo', requestId: 'req-emit-2', entries: [{ playerId: ivy, optionId }] })).registrations[0].id
    await as(erin)('events.cancelRegistration', { registrationId: ivyReg })
    expect(signed.registrations).toHaveLength(1)
    const thread = (await as(coach)('messages.start', { eventId: made.event.id })).threadId
    await as(dave)('messages.threads', {})
    const tz = (await db.query<{ timezone: string }>(`SELECT timezone FROM events WHERE id = $1`, [made.event.id]))[0].timezone
    const dayStart = (await db.query<{ startsAt: Date }>(`SELECT starts_at AS "startsAt" FROM event_days WHERE id = $1`, [dayIds[1]]))[0].startsAt
    const host = await makeProvider('Hana Host')
    const hostEmail = (await db.query<{ email: string }>(`SELECT email FROM users WHERE id = $1`, [host.userId]))[0].email
    await as(coach)('events.inviteHost', { eventId: made.event.id, email: hostEmail })
    await as(host)('events.respondHost', { eventId: made.event.id, accept: true })
    await as(coach)('events.cancelDay', { eventId: made.event.id, dayId: dayIds[1], reason: RAW_REASON })
    const stored = await lines(thread)
    expect(stored.map((r) => [r.kind, r.audience, r.recipient, r.title, r.key, r.subjectType, r.subjectId])).toEqual([
      ['camp_day_cancelled', 'coach', null, 'Camp cancelled', `camp_day_cancelled:${dayIds[1]}:c`, 'event_day', dayIds[1]],
      ['camp_day_cancelled', 'others', dave.userId, 'Camp cancelled', `camp_day_cancelled:${dayIds[1]}:c`, 'event_day', dayIds[1]]])
    const day = weekday(dayStart, tz, 'long') === '' ? '' : new Intl.DateTimeFormat('en-US', { timeZone: tz, month: 'short', day: 'numeric', weekday: 'short' }).format(dayStart).replace(/\u202f/g, ' ')
    expect(stored.map((r) => r.body)).toEqual([`You cancelled ${day}’s Winter Camp. Refunds go out as shown.`, `Alex cancelled ${day}’s Winter Camp. Refunds go out as shown.`])
    expect(JSON.stringify(await db.query(`SELECT * FROM messages WHERE kind = 'update'`))).not.toMatch(/Rain|Okafor|Noah|Ivy|Leo|\$/)
    const seen = await seenBy(dave, thread)
    expect(seen).toHaveLength(1)
    expect(seen[0]).toMatchObject({ kind: 'system', senderName: '', update: { kind: 'camp_day_cancelled', title: 'Camp cancelled', action: { label: 'View day', path: expect.stringMatching(/^\/events\//) } } })
    expect(await visibleTo(erin, thread)).toEqual([])
    expect(await visibleTo(host, thread)).toEqual([])
    expect((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM messages WHERE kind = 'update' AND update_kind <> 'camp_day_cancelled'`))[0].n).toBe(0)
  })
})

describe('the read gate is enforced centrally for targeted Group lines', () => {
  async function moved() {
    const w = await world()
    await as(w.coach)('sessions.move', { sessionId: w.sessionId, startTime: '19:30' })
    return w
  }

  it('hides a targeted line from a viewer who left, was blocked either way, or is not the recipient, and shows it again only when every condition holds', async () => {
    const w = await moved()
    expect(await visibleTo(w.maya, w.thread)).toEqual(['lesson_moved'])
    expect(await visibleTo(w.coach, w.thread)).toEqual(['lesson_moved'])
    await db.query(`UPDATE conversation_members SET left_at = now() WHERE conversation_id = $1 AND user_id = $2`, [w.thread, w.maya.userId])
    expect(await visibleTo(w.maya, w.thread)).toEqual([])
    await db.query(`UPDATE conversation_members SET left_at = NULL WHERE conversation_id = $1 AND user_id = $2`, [w.thread, w.maya.userId])
    expect(await visibleTo(w.maya, w.thread)).toEqual(['lesson_moved'])
    await db.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)`, [w.coach.providerId, w.maya.userId])
    expect(await visibleTo(w.maya, w.thread)).toEqual([])
    await db.query(`DELETE FROM provider_blocks WHERE user_id = $1`, [w.maya.userId])
    await db.query(`INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)`, [w.coach.userId, w.maya.userId])
    expect(await visibleTo(w.maya, w.thread)).toEqual([])
    await db.query(`DELETE FROM user_blocks`)
    await db.query(`INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)`, [w.maya.userId, w.coach.userId])
    expect(await visibleTo(w.maya, w.thread)).toEqual([])
    await db.query(`DELETE FROM user_blocks`)
    expect(await visibleTo(w.maya, w.thread)).toEqual(['lesson_moved'])
    expect(await visibleTo(w.sam, w.thread)).toEqual(['lesson_moved'])
    expect(await visibleTo(w.tom, w.thread)).toEqual([])
    expect(await visibleTo(w.outsider, w.thread)).toEqual([])
    const mayaRow = (await db.query<{ id: string }>(`SELECT id FROM messages WHERE kind = 'update' AND recipient_user_id = $1`, [w.maya.userId]))[0].id
    await expect(db.query(`UPDATE messages SET audience = 'coach' WHERE id = $1`, [mayaRow])).rejects.toThrow()
    expect(await visibleTo(w.coach, w.thread)).toEqual(['lesson_moved'])
  })

  it('keeps preview, unread count and badge consistent with that gate, and a real late joiner never sees history', async () => {
    const w = await moved()
    const badge = await unreadCount(db, w.maya.userId)
    const seen = (await as(w.maya)('messages.threads', {})).find((t) => t.id === w.thread)
    expect(seen).toMatchObject({ lastMessage: 'Lesson moved', unread: 2 })
    await db.query(`UPDATE conversation_members SET last_read_at = now() WHERE conversation_id = $1 AND user_id = $2`, [w.thread, w.maya.userId])
    expect((await as(w.maya)('messages.threads', {})).find((t) => t.id === w.thread)).toMatchObject({ lastMessage: 'Lesson moved', unread: 0 })
    expect(await unreadCount(db, w.maya.userId)).toBe(badge - 2)
    const late = await makeUser('Lena Late')
    await as(late)('bookings.create', { sessionId: w.sessionId })
    const listed = (await as(late)('messages.threads', {})).find((t) => t.id === w.thread)
    expect(listed).toBeDefined()
    expect(listed!.lastMessage).not.toBe('Lesson moved')
    expect((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM conversation_members WHERE conversation_id = $1 AND user_id = $2 AND left_at IS NULL`, [w.thread, late.userId]))[0].n).toBe(1)
    expect(await visibleTo(late, w.thread)).toEqual([])
    expect((await as(late)('messages.read', { threadId: w.thread })).messages.filter((m) => m.update)).toEqual([])
    expect((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM messages WHERE kind = 'update' AND recipient_user_id = $1`, [late.userId]))[0].n).toBe(0)
  })

  it('applies to the search-jump, around and thread-search windows through the same expression and does not touch Direct or blanket rows', async () => {
    const w = await moved()
    const around = await as(w.maya)('messages.readAround', { threadId: w.thread, messageId: (await db.query<{ id: string }>(`SELECT id FROM messages WHERE kind = 'text' AND conversation_id = $1`, [w.thread]))[0].id })
    expect(JSON.stringify(around)).not.toMatch(/I moved/)
    expect(JSON.stringify(around)).toMatch(/Alex moved/)
    await db.query(`DELETE FROM conversation_members WHERE conversation_id = $1 AND user_id = $2`, [w.thread, w.maya.userId])
    const blanketId = 'msg_blanket_legacy'
    await db.query(`INSERT INTO messages (id, conversation_id, body, kind, update_kind, audience, recipient_user_id, event_key, title, subject_type, subject_id)
      VALUES ($1, $2, 'Alex moved legacy', 'update', 'lesson_moved', 'others', NULL, 'lesson_moved:ses_legacy:t1', 'Lesson moved', 'session', 'ses_legacy')`, [blanketId, w.thread])
    expect(await visibleTo(w.sam, w.thread)).toEqual(['lesson_moved', 'lesson_moved'])
    expect(await visibleTo(w.tom, w.thread)).toEqual(['lesson_moved'])
  })
})

describe('the live gates hold before any membership sync', () => {
  const alternate = (w: Awaited<ReturnType<typeof world>>, n: number) => as(w.coach)('sessions.move', { sessionId: w.sessionId, startTime: n % 2 ? '19:30' : '18:00' })

  it('drops a targeted line from the badge and every read the moment the provider blocks, and an unblock restores only what was legitimately posted', async () => {
    const w = await world()
    await alternate(w, 1)
    const badge = await unreadCount(db, w.sam.userId)
    await db.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)`, [w.coach.providerId, w.sam.userId])
    expect(await visibleTo(w.sam, w.thread)).toEqual([])
    expect(await unreadCount(db, w.sam.userId)).toBe(badge - 1)
    await db.query(`DELETE FROM provider_blocks WHERE user_id = $1`, [w.sam.userId])
    expect(await visibleTo(w.sam, w.thread)).toEqual(['lesson_moved'])
    expect(await unreadCount(db, w.sam.userId)).toBe(badge)
    await db.query(`INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)`, [w.sam.userId, w.coach.userId])
    expect(await visibleTo(w.sam, w.thread)).toEqual([])
    expect(await unreadCount(db, w.sam.userId)).toBe(badge - 1)
    await db.query(`DELETE FROM user_blocks`)
    expect(await visibleTo(w.maya, w.thread)).toEqual(['lesson_moved'])
  })

  it('writes nothing for a recipient who is blocked at post time even with a stale membership row, and an unblock exposes nothing posted during the block', async () => {
    const w = await world()
    await db.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)`, [w.coach.providerId, w.sam.userId])
    await alternate(w, 1)
    expect((await lines(w.thread)).map((r) => r.recipient)).toEqual([null, w.maya.userId])
    await db.query(`DELETE FROM provider_blocks`)
    expect(await visibleTo(w.sam, w.thread)).toEqual([])
    for (const [n, [blocker, blocked]] of ([[w.coach, w.sam], [w.sam, w.coach]] as const).entries()) {
      await db.query(`INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)`, [blocker.userId, blocked.userId])
      await alternate(w, n + 2)
      await db.query(`DELETE FROM user_blocks`)
    }
    expect((await lines(w.thread)).filter((r) => r.recipient === w.sam.userId)).toEqual([])
    expect((await lines(w.thread)).filter((r) => r.recipient === w.maya.userId)).toHaveLength(3)
    expect(await visibleTo(w.sam, w.thread)).toEqual([])
    await db.query(`INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)`, [w.sam.userId, w.maya.userId])
    await alternate(w, 4)
    expect((await lines(w.thread)).filter((r) => r.recipient === w.sam.userId)).toHaveLength(1)
    expect(await visibleTo(w.sam, w.thread)).toEqual(['lesson_moved'])
  })

  it('resurfaces a hidden past thread only for the recipient of the new targeted line', async () => {
    const w = await world()
    await as(w.sam)('bookings.cancel', { bookingId: (await db.query<{ id: string }>(`SELECT id FROM bookings WHERE booked_by_user_id = $1`, [w.sam.userId]))[0].id })
    await db.query(`UPDATE conversation_members SET hidden_at = clock_timestamp() WHERE conversation_id = $1 AND user_id = ANY($2)`, [w.thread, [w.maya.userId, w.sam.userId]])
    await db.query('SELECT pg_sleep(0.05)')
    await as(w.coach)('sessions.cancel', { sessionId: w.sessionId })
    expect((await as(w.maya)('messages.threads', {})).map((t) => t.id)).toContain(w.thread)
    expect((await as(w.sam)('messages.threads', {})).map((t) => t.id)).not.toContain(w.thread)
    expect(await visibleTo(w.sam, w.thread)).toEqual([])
  })
})

describe('membership is brought live before a line is targeted', () => {
  it('reaches a confirmed booker who never opened Chat and nobody who is only invited, waitlisted or lapsed', async () => {
    const w = await world()
    const [ned, lou, ivy] = await Promise.all([makeUser('Ned Never'), makeUser('Lou Lapsed'), makeUser('Ivy Invited')])
    await as(lou)('bookings.create', { sessionId: w.sessionId })
    await as(lou)('messages.threads', {})
    for (const who of [ned, ivy]) await as(who)('bookings.create', { sessionId: w.sessionId })
    await db.query(`UPDATE bookings SET status = 'waitlisted' WHERE booked_by_user_id = $1`, [lou.userId])
    await db.query(`UPDATE bookings SET status = 'invited' WHERE booked_by_user_id = $1`, [ivy.userId])
    expect((await db.query(`SELECT 1 FROM conversation_members WHERE conversation_id = $1 AND user_id = $2`, [w.thread, ned.userId])).length).toBe(0)
    expect((await db.query(`SELECT 1 FROM conversation_members WHERE conversation_id = $1 AND user_id = $2 AND left_at IS NULL`, [w.thread, lou.userId])).length).toBe(1)
    await as(w.coach)('sessions.move', { sessionId: w.sessionId, startTime: '19:30' })
    expect((await lines(w.thread)).filter((r) => r.audience === 'others').map((r) => r.recipient).sort()).toEqual([w.maya.userId, w.sam.userId, ned.userId].sort())
    expect(await visibleTo(ned, w.thread)).toEqual(['lesson_moved'])
    expect(await visibleTo(lou, w.thread)).toEqual([])
    expect(await visibleTo(ivy, w.thread)).toEqual([])
    expect((await db.query(`SELECT 1 FROM conversation_members WHERE conversation_id = $1 AND user_id = $2 AND left_at IS NOT NULL`, [w.thread, lou.userId])).length).toBe(1)
  })

  it('treats a recipient who is a provider and blocked the group’s provider as unreachable, at write and at read', async () => {
    const w = await world()
    const bea = await makeProvider('Bea Other')
    await db.query(`UPDATE players SET ntrp = 3.5 WHERE user_id = $1`, [bea.userId])
    await as(bea)('bookings.create', { sessionId: w.sessionId })
    await as(bea)('messages.threads', {})
    await db.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)`, [bea.providerId, w.coach.userId])
    await as(w.coach)('sessions.move', { sessionId: w.sessionId, startTime: '19:30' })
    expect((await lines(w.thread)).filter((r) => r.recipient === bea.userId)).toEqual([])
    await db.query(`DELETE FROM provider_blocks WHERE provider_id = $1`, [bea.providerId])
    await as(w.coach)('sessions.move', { sessionId: w.sessionId, startTime: '18:00' })
    expect(await visibleTo(bea, w.thread)).toEqual(['lesson_moved'])
    await db.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)`, [bea.providerId, w.coach.userId])
    expect(await visibleTo(bea, w.thread)).toEqual([])
  })
})

describe('previews and held cases leave no line', () => {
  it('writes nothing for a move preview, an update preview or a rain-out preview', async () => {
    const w = await world()
    await as(w.coach)('sessions.movePreview', { sessionId: w.sessionId, startTime: '19:30' })
    await as(w.coach)('sessions.updatePreview', { sessionId: w.sessionId, startTime: '19:30' })
    await as(w.coach)('day.cancelPreview', { date: zonedParts(await startOf(w.sessionId), w.tz).date })
    expect(await lines(w.thread)).toEqual([])
    expect((await startOf(w.sessionId)).toISOString()).toContain(':00.000Z')
    expect(await visibleTo(w.maya, w.thread)).toEqual([])
  })
})

describe('the producer is strict, observable and isolated', () => {
  it('refuses a missing recipient list instead of using the blanket audience, and posts nothing for an empty one', async () => {
    const w = await world()
    const session = { id: w.sessionId, offeringId: w.offering.id, title: 'Clinic', providerName: 'Alex Rivera', timezone: w.tz, startsAt: await startOf(w.sessionId) }
    await expect(tx((t) => postGroupLessonCancelled(t, session, undefined as never))).rejects.toThrow('explicit recipient list')
    await expect(tx((t) => postGroupCampDayCancelled(t, { id: 'evt_1', kind: 'camp', title: 'Camp', timezone: w.tz, creatorName: 'Alex' }, { id: 'day_1', startsAt: session.startsAt }, null as never))).rejects.toThrow('explicit recipient list')
    expect(await tx((t) => postGroupLessonCancelled(t, session, []))).toEqual({ status: 'skipped', reason: 'no_recipients' })
    expect(await tx((t) => postGroupLessonMoved(t, session, session.startsAt))).toEqual({ status: 'skipped', reason: 'unchanged' })
    expect(await lines(w.thread)).toEqual([])
    await expect(updates.postUpdate(db, { kind: 'booking_moved', eventKey: 'booking_moved:bkg_1:t1', actor: 'coach', target: { direct: { providerId: w.coach.providerId, familyUserId: w.maya.userId } }, recipients: [w.maya.userId],
      params: { item: 'x', coach: 'Alex', from: '5', to: '6', day: 'Thu' }, subject: { type: 'booking', id: 'bkg_1' } })).rejects.toThrow('cannot take recipients')
  })

  it('skips visibly for no thread or no member and never creates or reopens a thread', async () => {
    const w = await world()
    const other = await makeSeries(w.coach, { capacity: 2, startTime: '10:00' })
    await db.query(`DELETE FROM conversations WHERE offering_id = $1`, [other.offering.id])
    const threadsBefore = (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM conversations`))[0].n
    const session = { id: other.sessionIds[0], offeringId: other.offering.id, title: 'Clinic', providerName: 'Alex Rivera', timezone: w.tz, startsAt: await startOf(other.sessionIds[0]) }
    expect(await tx((t) => postGroupLessonCancelled(t, session, [w.maya.userId]))).toEqual({ status: 'skipped', reason: 'no_thread' })
    expect(await tx((t) => postGroupLessonCancelled(t, { ...session, id: w.sessionId, offeringId: w.offering.id }, [w.outsider.userId]))).toEqual({ status: 'posted', audiences: ['coach'] })
    expect(await tx((t) => postGroupLessonCancelled(t, { ...session, id: w.sessionId, offeringId: w.offering.id }, [w.outsider.userId]))).toEqual({ status: 'skipped', reason: 'no_new_rows' })
    expect((await lines(w.thread)).map((r) => r.recipient)).toEqual([null])
    expect((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM conversations`))[0].n).toBe(threadsBefore)
  })

  it('rolls a failed line back to its savepoint, reports it, logs it, and still completes the real change', async () => {
    const w = await world()
    const real = updates.postUpdate
    const spy = vi.spyOn(updates, 'postUpdate').mockImplementation(async (t, input) => {
      await real(t, input)
      throw new Error('simulated write failure')
    })
    const logged = vi.spyOn(logger, 'error').mockImplementation(() => undefined)
    try {
      const startBefore = await startOf(w.sessionId)
      await as(w.coach)('sessions.move', { sessionId: w.sessionId, startTime: '19:30' })
      expect((await startOf(w.sessionId)).getTime()).not.toBe(startBefore.getTime())
      expect(await lines(w.thread)).toEqual([])
      expect(logged).toHaveBeenCalledWith('group_system_line_failed', expect.objectContaining({ kind: 'lesson_moved', subject: w.sessionId }))
      const session = { id: w.sessionId, offeringId: w.offering.id, title: 'Clinic', providerName: 'Alex Rivera', timezone: w.tz, startsAt: await startOf(w.sessionId) }
      expect(await tx((t) => postGroupLessonCancelled(t, session, [w.maya.userId]))).toEqual({ status: 'failed', reason: 'write_failed' })
      expect(await lines(w.thread)).toEqual([])
    } finally {
      spy.mockRestore()
      logged.mockRestore()
    }
    const session = { id: w.sessionId, offeringId: w.offering.id, title: 'Clinic', providerName: 'Alex Rivera', timezone: w.tz, startsAt: await startOf(w.sessionId) }
    expect(await tx((t) => postGroupLessonCancelled(t, session, [w.maya.userId]))).toEqual({ status: 'posted', audiences: ['coach', 'others'] })
  })
})

describe('what stays held: announcements, joins and leaves, and unapproved schedule changes', () => {
  it('leaves an existing announcement exactly one announcement and posts no companion line for it, a join, a leave or a held schedule change', async () => {
    const w = await world()
    await as(w.coach)('messages.announce', { threadId: w.thread, body: 'Courts are closed Friday', chatBoundary: 'web-session' } as never).catch(() => null)
    const announcements = async () => (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM chat_group_announcements WHERE conversation_id = $1`, [w.thread]))[0].n
    const announced = await announcements()
    const texts = (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM messages WHERE conversation_id = $1 AND kind = 'text'`, [w.thread]))[0].n
    const late = await makeUser('Lena Late')
    await as(late)('bookings.create', { sessionId: w.sessionId }).catch(() => null)
    await as(late)('messages.threads', {})
    await as(w.sam)('bookings.cancel', { bookingId: (await db.query<{ id: string }>(`SELECT id FROM bookings WHERE booked_by_user_id = $1`, [w.sam.userId]))[0].id })
    await as(w.sam)('messages.threads', {})
    await as(w.coach)('offerings.update', { offeringId: w.offering.id, durationMinutes: 75 } as never).catch(() => null)
    await as(w.coach)('sessions.move', { sessionId: w.sessionId, durationMinutes: 90 })
    expect(await lines(w.thread)).toEqual([])
    expect(await announcements()).toBe(announced)
    expect((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM messages WHERE conversation_id = $1 AND kind = 'text'`, [w.thread]))[0].n).toBe(texts)
    await as(w.coach)('sessions.move', { sessionId: w.sessionId, startTime: '19:30' })
    expect(await announcements()).toBe(announced)
    expect((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM messages WHERE conversation_id = $1 AND kind = 'text'`, [w.thread]))[0].n).toBe(texts)
    expect((await lines(w.thread)).every((r) => r.kind === 'lesson_moved')).toBe(true)
  })
})

describe('migration 0068', () => {
  it('lets a group others row carry a recipient, keeps coach rows recipient-free, and leaves the direct rule alone', async () => {
    const w = await world()
    const insert = (kind: string, audience: string, recipient: string | null, key: string) => db.query(
      `INSERT INTO messages (id, conversation_id, body, kind, update_kind, audience, recipient_user_id, event_key, title, subject_type, subject_id)
       VALUES ($1, $2, 'x', 'update', $3, $4, $5, $6, 'T', 'session', 's1')`, [`msg_${key}`, w.thread, kind, audience, recipient, `${kind}:s1:${key}`])
    await insert('lesson_moved', 'others', w.maya.userId, 'a')
    await insert('lesson_moved', 'others', null, 'b')
    await insert('lesson_moved', 'coach', null, 'c')
    await expect(insert('lesson_moved', 'coach', w.coach.userId, 'd')).rejects.toThrow()
    await expect(insert('booking_moved', 'others', null, 'e')).rejects.toThrow()
    await insert('booking_moved', 'others', w.maya.userId, 'f')
    await insert('booking_moved', 'coach', w.coach.userId, 'g')
  })
})
