import { beforeEach, describe, expect, it } from 'vitest'
import { db, tx } from '@/server/db'
import { resetDb } from '../helpers/db'
import { as } from '../helpers/run'
import { daysFromToday } from '@/lib/time'
import { inDays } from '../helpers/factories'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import {
  postBookingCancelledUpdate, postDisputeUpdate, postInviteUpdate, postPaymentReceivedUpdate,
  postPaymentRemindUpdate, postPaymentSentUpdate, postRefundUpdate, postWaitlistUpdate,
} from '@/server/modules/bookings/booking-updates'
import { postGroupCourtChanged, postGroupLessonCancelled } from '@/server/modules/messaging/group-events'
import type { ProviderActor } from '@/server/commands/define'
import type { Actor } from '@/server/modules/users/accounts'

beforeEach(resetDb)

type Btn = { label: string; path: string | null } | null
interface SeenUpdate { kind: string; title: string; bookingId: string | null; action: Btn; secondAction: Btn }

const inlineOf = async (who: Actor, threadId: string): Promise<SeenUpdate[]> =>
  ((await as(who)('messages.read', { threadId })) as unknown as { messages: { update: SeenUpdate | null }[] })
    .messages.map((m) => m.update).filter((u): u is SeenUpdate => Boolean(u))
const recapOf = async (who: Actor, threadId: string) =>
  (await as(who)('messages.threadEvents', { threadId })) as unknown as { todayCount: number; labels: string[]; recap: SeenUpdate[] }
const bodiesOf = (threadId: string) => db.query<{ audience: string; kind: string; body: string }>(
  `SELECT audience, update_kind AS kind, body FROM messages WHERE conversation_id = $1 AND kind = 'update' ORDER BY created_at`, [threadId])

const PROVIDER_ONLY = /^\/(crew|manage|provider|setup|admin)\b/
describe('per-audience update payload matrix (#13)', () => {
  it('every direct kind resolves viewer-correct buttons, labels and copy; no provider-only path reaches a non-provider', async () => {
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    const dave = await makeUser('Dave Kim')
    const kidId = (await as(dave)('family.addJunior', { displayName: 'Noah Kim', birthDate: '2016-03-01', guardianConsent: true, level: { tier: 'green_ball' } }) as unknown as { id: string }).id
    const { sessionIds: [juniorSession] } = await makeSeries(coach, { kind: 'private', capacity: 1, title: 'Private lesson', audience: 'juniors' })
    const { requestId } = await as(dave)('connections.request', { userId: coach.userId, note: 'Hi' })
    await as(coach)('connections.accept', { requestId })
    const juniorThread = (await as(dave)('messages.start', { providerId: coach.providerId })).threadId
    const juniorBooked = await as(dave)('bookings.create', { sessionId: juniorSession, playerIds: [kidId], method: 'venmo' }) as unknown as { booking: { id: string } }
    const [juniorSess] = await db.query<{ startsAt: Date; timezone: string }>(
      `SELECT s.starts_at AS "startsAt", o.timezone FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $1`, [juniorSession])
    const lite = { id: juniorBooked.booking.id, providerId: coach.providerId, playerId: kidId, playerName: 'Noah Kim', bookedByUserId: dave.userId }
    const sess = { providerId: coach.providerId, providerName: 'Alex Rivera', kind: 'private' as const, title: 'Private lesson', startsAt: juniorSess.startsAt, timezone: juniorSess.timezone }

    await as(coach)('sessions.move', { sessionId: juniorSession, startTime: '15:00' })
    await postBookingCancelledUpdate(db, lite, sess)
    await postInviteUpdate(db, lite, sess)
    await postWaitlistUpdate(db, lite, { providerId: coach.providerId, title: 'Private lesson' }, 2)
    await postPaymentRemindUpdate(db, lite, sess, 9000, 't1', 'Dave Kim')
    await postPaymentSentUpdate(db, lite, sess, 9000, 'venmo')
    await postPaymentReceivedUpdate(db, lite, { providerId: coach.providerId, providerName: 'Alex Rivera', title: 'Private lesson' }, 9000)
    await postDisputeUpdate(db, lite, sess, 9000, 't1', 'Dave Kim')
    await postRefundUpdate(db, lite, { providerId: coach.providerId, providerName: 'Alex Rivera', startsAt: juniorSess.startsAt, timezone: juniorSess.timezone }, 9000, 't1')

    for (const [who, side] of [[coach, 'coach'], [dave, 'others']] as const) {
      const seen = await inlineOf(who as Actor, juniorThread)
      const byKind = Object.fromEntries(seen.map((u) => [u.kind, u]))
      expect(byKind.booking_confirmed.action).toMatchObject({ label: 'View booking', path: expect.stringMatching(/^\/sessions\//) })
      if (side === 'others') {
        expect(byKind.booking_moved.action).toEqual({ label: 'OK', path: null })
        expect(byKind.booking_moved.secondAction).toEqual({ label: 'Can\u2019t make it', path: null })
        // be1-2: the subject booking is confirmed (not invited) → no invite
        // buttons. The invited-subject case is pinned in the test below.
        expect(byKind.invite.secondAction).toBeNull()
      } else {
        expect(byKind.booking_moved.action).toMatchObject({ label: 'View booking', path: expect.stringMatching(/^\/sessions\//) })
        expect(byKind.invite.secondAction).toBeNull()
      }
      expect(byKind.booking_cancelled.action).toMatchObject({ label: 'View booking', path: expect.stringMatching(/^\/sessions\//) })
      expect(byKind.invite.action).toMatchObject({ label: 'View booking', path: expect.stringMatching(/^\/sessions\//) })
      expect(byKind.waitlist.action).toMatchObject({ label: 'View lesson', path: expect.stringMatching(/^\/s\//) })
      expect(byKind.payment_remind.action).toEqual({ label: 'View payment', path: '/money' })
      if (side === 'coach') {
        expect(byKind.payment_sent.action).toEqual({ label: 'Got it', path: null })
        expect(byKind.payment_sent.secondAction).toEqual({ label: 'Remind', path: null })
      } else {
        expect(byKind.payment_sent.action).toEqual({ label: 'View payment', path: '/money' })
      }
      if (side === 'coach') {
        expect(byKind.payment_received.action).toEqual({ label: 'View payment', path: '/money' })
      } else {
        expect(byKind.payment_received).toBeUndefined()
      }
      expect(byKind.refund.action).toEqual({ label: 'View refund', path: '/money' })
      // Pinned actual: dispute is coach-only and carries no action (no CHAT_UPDATE_ACTIONS entry) — reported as a gap, not fixed here.
      if (side === 'coach') {
        expect(byKind.dispute.action).toBeNull()
        expect(byKind.dispute.secondAction).toBeNull()
      } else {
        expect(byKind.dispute).toBeUndefined()
      }
      const recap = await recapOf(who as Actor, juniorThread)
      const rByKind = Object.fromEntries(recap.recap.map((u) => [u.kind, u]))
      if (side === 'others') {
        expect(rByKind.booking_moved.action).toEqual({ label: 'OK', path: null })
        expect(rByKind.invite.secondAction).toBeNull()
      }
      expect(rByKind.invite.action).toMatchObject({ label: 'View booking', path: expect.stringMatching(/^\/sessions\//) })
    }

    const coachSeen = await recapOf(coach, juniorThread)
    expect(coachSeen.labels).toEqual([
      'lesson booked', 'lesson moved', 'lesson cancelled', 'invite', 'waitlist update',
      'payment reminder', 'payment sent', 'payment sent', 'payment not received', 'refund sent',
    ])
    expect(coachSeen.labels).toHaveLength(coachSeen.todayCount)

    const bodies = await bodiesOf(juniorThread)
    const fam = (kind: string) => bodies.find((b) => b.kind === kind && b.audience === 'others')!.body
    expect(fam('booking_confirmed')).toMatch(/You booked Noah’s private lesson with Alex for .+ at .+\./)
    expect(fam('invite')).toMatch(/^Alex invited Noah to a private lesson \w{3} at /)
    expect(fam('waitlist')).toMatch(/waitlist/i)

    const paths: string[] = []
    for (const who of [coach, dave]) {
      for (const u of await inlineOf(who, juniorThread)) {
        for (const b of [u.action, u.secondAction]) if (b?.path) paths.push(b.path)
      }
      for (const u of (await recapOf(who, juniorThread)).recap) {
        for (const b of [u.action, u.secondAction]) if (b?.path) paths.push((b as Btn)?.path as string)
      }
    }
    const bad = paths.filter((p) => PROVIDER_ONLY.test(p))
    expect(bad).toEqual([])
  })

  it('an invited subject keeps View booking + Decline for family, no buttons for coach', async () => {
    // be1-2 companion: invite buttons exist only while the subject booking is `invited`.
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    const dave = await makeUser('Dave Kim')
    const kidId = (await as(dave)('family.addJunior', { displayName: 'Noah Kim', birthDate: '2016-03-01', guardianConsent: true, level: { tier: 'green_ball' } }) as unknown as { id: string }).id
    const { sessionIds: [juniorSession] } = await makeSeries(coach, { kind: 'private', capacity: 1, title: 'Private lesson', audience: 'juniors' })
    const { requestId } = await as(dave)('connections.request', { userId: coach.userId, note: 'Hi' })
    await as(coach)('connections.accept', { requestId })
    const thread = (await as(dave)('messages.start', { providerId: coach.providerId })).threadId
    const booked = await as(dave)('bookings.create', { sessionId: juniorSession, playerIds: [kidId], method: 'venmo' }) as unknown as { booking: { id: string } }
    const [juniorSess] = await db.query<{ startsAt: Date; timezone: string }>(
      `SELECT s.starts_at AS "startsAt", o.timezone FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $1`, [juniorSession])
    const lite = { id: booked.booking.id, providerId: coach.providerId, playerId: kidId, playerName: 'Noah Kim', bookedByUserId: dave.userId }
    const sess = { providerId: coach.providerId, providerName: 'Alex Rivera', kind: 'private' as const, title: 'Private lesson', startsAt: juniorSess.startsAt, timezone: juniorSess.timezone }
    await db.query(`UPDATE bookings SET status = 'invited' WHERE id = $1`, [booked.booking.id])
    await postInviteUpdate(db, lite, sess)
    const fam = Object.fromEntries((await inlineOf(dave, thread)).map((u) => [u.kind, u]))
    // be1-2: the card action stays View booking (Accept is client-rendered
    // from inviteState); the server keeps Decline while invited.
    expect(fam.invite.action).toMatchObject({ label: 'View booking', path: expect.stringMatching(/^\/sessions\//) })
    expect(fam.invite.secondAction).toMatchObject({ label: 'Decline', path: null })
    const coa = Object.fromEntries((await inlineOf(coach as Actor, thread)).map((u) => [u.kind, u]))
    expect(coa.invite.action).toMatchObject({ label: 'View booking', path: expect.stringMatching(/^\/sessions\//) })
    expect(coa.invite.secondAction).toBeNull()
  })

  it('self and hitting viewers get the same viewer-correct buttons', async () => {
    const coach = await makeProvider('Alex Rivera')
    const maya = await makeUser('Maya Chen')
    const { requestId } = await as(maya)('connections.request', { userId: coach.userId, note: 'Hi' })
    await as(coach)('connections.accept', { requestId })
    const thread = (await as(maya)('messages.start', { providerId: coach.providerId })).threadId
    const { sessionIds: [sid] } = await makeSeries(coach, { kind: 'private', capacity: 1, title: 'Private lesson' })
    const booked = await as(maya)('bookings.create', { sessionId: sid, method: 'venmo' }) as unknown as { booking: { id: string } }
    await as(coach)('sessions.move', { sessionId: sid, startTime: '15:00' })
    for (const [who, side] of [[coach, 'coach'], [maya, 'others']] as const) {
      const seen = await inlineOf(who as Actor, thread)
      const byKind = Object.fromEntries(seen.map((u) => [u.kind, u]))
      expect(byKind.booking_confirmed.action).toMatchObject({ label: 'View booking', path: expect.stringMatching(/^\/sessions\//) })
      if (side === 'others') {
        expect(byKind.booking_moved.action).toEqual({ label: 'OK', path: null })
      } else {
        expect(byKind.booking_moved.action).toMatchObject({ label: 'View booking' })
      }
      const recap = await recapOf(who as Actor, thread)
      expect(recap.labels).toEqual(['lesson booked', 'lesson moved'])
    }
    const bodies = await bodiesOf(thread)
    expect(bodies.find((b) => b.kind === 'booking_confirmed' && b.audience === 'others')!.body).toMatch(/You booked a private lesson with Alex for .+ at .+\./)

    const hitCoach = await makeProvider('Sam Hitter', { hitting: true })
    const hal = await makeUser('Hal Hitter')
    const { requestId: rid } = await as(hal)('connections.request', { userId: hitCoach.userId, note: 'Hi' })
    await as(hitCoach)('connections.accept', { requestId: rid })
    const hthread = (await as(hal)('messages.start', { providerId: hitCoach.providerId })).threadId
    const { sessionIds: [hsid] } = await makeSeries(hitCoach, { kind: 'hitting', capacity: 1, title: 'Paid hitting' })
    await as(hal)('bookings.create', { sessionId: hsid, method: 'venmo' })
    for (const who of [hitCoach, hal]) {
      const seen = await inlineOf(who, hthread)
      expect(seen.find((u) => u.kind === 'booking_confirmed')!.action).toMatchObject({ label: 'View booking', path: expect.stringMatching(/^\/sessions\//) })
      const recap = await recapOf(who, hthread)
      expect(recap.labels).toEqual(['lesson booked'])
    }
    expect((await bodiesOf(hthread)).find((b) => b.kind === 'booking_confirmed' && b.audience === 'others')!.body).toMatch(/paid hitting/)
  })

  it('camp day rows carry View day / Day plan and the camp invite resolves View invite', async () => {
    const coach = await makeProvider('Alex Rivera')
    await as(coach)('payHow.update', { venmoHandle: 'alex-rivera-tennis' })
    await verifySafety(coach)
    const detail = await as(coach)('events.create', {
      title: 'Junior Camp', audience: 'juniors', methods: ['venmo'], capacity: 4,
      schedule: { startDate: inDays(14), endDate: daysFromToday(16), startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Mon–Wed', priceCents: 27000 }],
    } as never)
    const eventId = detail.event.id as string
    await as(coach)('events.publish', { eventId })
    const optionId = (await as(coach)('events.get', { eventId })).options[0].id as string
    const [day] = await db.query<{ id: string; startsAt: Date }>(`SELECT id, starts_at AS "startsAt" FROM event_days WHERE event_id = $1 ORDER BY starts_at`, [eventId])
    const parent = await makeUser('Dave Rivera')
    const kid = await as(parent)('family.addJunior', { displayName: 'Leo Kim', birthDate: `${new Date().getUTCFullYear() - 11}-04-01`, guardianConsent: true, level: { tier: 'green_ball' } })
    const { requestId } = await as(parent)('connections.request', { userId: coach.userId, note: 'Hi' })
    await as(coach)('connections.accept', { requestId })
    const invite = await as(coach)('events.inviteToOption', { eventId, optionId, playerId: (kid as unknown as { id: string }).id })
    const thread = (await as(parent)('messages.start', { providerId: coach.providerId })).threadId
    const seen = await inlineOf(parent, thread)
    expect(seen.find((u) => u.kind === 'invite')!.action).toEqual({ label: 'View invite', path: `/events/${eventId}?option=${optionId}` })
    const campRecap = await recapOf(parent, thread)
    expect(campRecap.labels).toEqual(['camp invite'])
    await as(parent)('events.register', { eventId, optionId, playerId: (kid as unknown as { id: string }).id, photoConsent: true, method: 'venmo' } as never)
    const { eventThread } = await import('@/server/modules/messaging/messages')
    const ethread = await eventThread(db, eventId)
    const ev = { id: eventId, kind: 'camp', title: 'Junior Camp', timezone: 'America/Los_Angeles', creatorName: 'Alex Rivera' }
    const { postGroupCampDayCancelled, postGroupCampDayPlan } = await import('@/server/modules/messaging/group-events')
    await tx((t) => postGroupCampDayCancelled(t, ev, { id: day.id, startsAt: day.startsAt }, [parent.userId]))
    await tx((t) => postGroupCampDayPlan(t, ev, { id: day.id, startsAt: day.startsAt }, 'Serves and point play'))
    for (const who of [coach, parent]) {
      const es = await inlineOf(who, ethread)
      const byKind = Object.fromEntries(es.map((u) => [u.kind, u]))
      expect(byKind.camp_day_cancelled.action).toMatchObject({ label: 'View day', path: `/events/${eventId}/days/${day.id}` })
      expect(byKind.camp_day_plan.action).toMatchObject({ label: 'Day plan', path: `/events/${eventId}/days/${day.id}` })
      for (const u of es) {
        for (const b of [u.action, u.secondAction]) {
          if (b?.path) expect(b.path).not.toMatch(PROVIDER_ONLY)
        }
      }
    }
  })

  it('group rows carry View lesson / View day / Day plan for members and coach', async () => {
    const coach = await makeProvider('Alex Rivera')
    const clinic = await makeSeries(coach, { title: '3.5 Doubles Clinic', kind: 'group', capacity: 4, startTime: '18:00' })
    const maya = await makeUser('Maya Chen')
    await as(maya)('bookings.create', { sessionId: clinic.sessionIds[0] })
    const threadId = (await as(maya)('messages.start', { offeringId: clinic.offering.id })).threadId
    const [sess] = await db.query<{ startsAt: Date; timezone: string }>(
      `SELECT s.starts_at AS "startsAt", o.timezone FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $1`, [clinic.sessionIds[0]])
    const gsess = { id: clinic.sessionIds[0], offeringId: clinic.offering.id, title: '3.5 Doubles Clinic', providerName: 'Alex Rivera', timezone: sess.timezone, startsAt: sess.startsAt }
    await as(coach)('sessions.move', { sessionId: clinic.sessionIds[0], startTime: '19:00' })
    await tx((t) => postGroupLessonCancelled(t, gsess, [maya.userId]))
    await tx((t) => postGroupCourtChanged(t, gsess, 'Court 4', 'Fremont Tennis Center'))
    for (const who of [coach, maya]) {
      const seen = await inlineOf(who, threadId)
      const byKind = Object.fromEntries(seen.map((u) => [u.kind, u]))
      expect(byKind.lesson_moved.action).toMatchObject({ label: 'View lesson', path: `/s/${clinic.sessionIds[0]}` })
      expect(byKind.lesson_cancelled.action).toMatchObject({ label: 'View lesson', path: `/s/${clinic.sessionIds[0]}` })
      expect(byKind.court_changed.action).toMatchObject({ label: 'View lesson', path: `/s/${clinic.sessionIds[0]}` })
      for (const u of seen) {
        for (const b of [u.action, u.secondAction]) {
          if (b?.path) expect(b.path).not.toMatch(PROVIDER_ONLY)
        }
      }
    }
    const bodies = await bodiesOf(threadId)
    expect(bodies.find((b) => b.kind === 'court_changed' && b.audience === 'others')!.body).toMatch(/Court 4 at Fremont Tennis Center/)
  })
})
