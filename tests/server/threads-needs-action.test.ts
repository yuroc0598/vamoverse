import { beforeEach, describe, expect, it } from 'vitest'
import { resetDb } from '../helpers/db'
import { inviteCode, makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

// Build 72 (4): needsAction on thread rows — true while an action the viewer
// must answer is open (even after reading), false once answered.

beforeEach(resetDb)

type Thread = { id: string; needsAction: boolean }

const threadsOf = async (who: { userId: string }) =>
  (await as(who as never)('messages.threads', {})) as unknown as Thread[]

describe('threads needsAction', () => {
  it('true on a pending invite for the family, false after Accept', async () => {
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    await verifySafety(coach)
    const { sessionIds: [sessionId] } = await makeSeries(coach, { kind: 'group', capacity: 4, audience: 'all' })
    const maya = await makeUser('Maya Chen')
    await as(maya)('clients.join', { code: await inviteCode(coach) })
    const done = await as(coach)('bookings.invite', { sessionId, playerId: maya.playerId }) as unknown as { bookingId: string }
    const direct = await as(maya)('messages.start', { providerId: coach.providerId }) as unknown as { threadId: string }
    const before = await threadsOf(maya)
    expect(before.find((t) => t.id === direct.threadId)?.needsAction).toBe(true)
    await as(maya)('bookings.acceptInvite', { bookingId: done.bookingId })
    const after = await threadsOf(maya)
    expect(after.find((t) => t.id === direct.threadId)?.needsAction).toBe(false)
  })

  it('false on threads with no open action', async () => {
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    await verifySafety(coach)
    const maya = await makeUser('Maya Chen')
    await as(maya)('clients.join', { code: await inviteCode(coach) })
    const direct = await as(maya)('messages.start', { providerId: coach.providerId }) as unknown as { threadId: string }
    await as(maya)('messages.send', { threadId: direct.threadId, body: 'Hi coach' })
    const rows = await threadsOf(maya)
    expect(rows.find((t) => t.id === direct.threadId)?.needsAction).toBe(false)
  })
})

describe('threads needsAction: coach payment claim', () => {
  it('true for the coach on an open Venmo claim, false for the family, cleared after Got it', async () => {
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    await verifySafety(coach)
    await as(coach)('payHow.update', { venmoHandle: 'alex-rivera-tennis' })
    const dave = await makeUser('Dave Kim')
    await as(dave)('clients.join', { code: await inviteCode(coach) })
    const { sessionIds: [sid] } = await makeSeries(coach, { kind: 'private', title: 'Private lesson', capacity: 1, audience: 'all', priceCents: 3500, methods: ['venmo'], repeatWeekdays: null })
    const created = await as(dave)('bookings.create', { sessionId: sid, method: 'venmo' }) as unknown as { booking: { id: string } }
    await as(dave)('bookings.markSent', { bookingId: created.booking.id, method: 'venmo' })
    const direct = await as(dave)('messages.start', { providerId: coach.providerId }) as unknown as { threadId: string }
    expect((await threadsOf(coach)).find((t) => t.id === direct.threadId)?.needsAction).toBe(true)
    expect((await threadsOf(dave)).find((t) => t.id === direct.threadId)?.needsAction).toBe(false)
    await as(coach)('bookings.markPaid', { bookingId: created.booking.id })
    expect((await threadsOf(coach)).find((t) => t.id === direct.threadId)?.needsAction).toBe(false)
  })
})
