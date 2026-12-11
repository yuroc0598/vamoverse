import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { eventThread, listThreads, offeringThread, readThread } from '@/server/modules/messaging/messages'
import { resetDb } from '../helpers/db'
import { as } from '../helpers/run'
import { makeProvider, makeUser, verifySafety } from '../helpers/factories'
import { daysFromToday } from '@/lib/time'

beforeEach(resetDb)

describe('thread source ids (E2)', () => {
  it('offering thread view + list carry offeringId and the next upcoming session', async () => {
    const coach = await makeProvider('E2 Coach')
    const created = await as(coach)('offerings.create', { kind: 'group', title: 'Saturday Clinic', capacity: 8, priceCents: 2000,
      methods: ['cash'], audience: 'adults', startDate: daysFromToday(10), startTime: '10:00', durationMinutes: 60 } as never)
    const offeringId = (created.offering as { id: string }).id
    const threadId = await offeringThread(db, coach.providerId, offeringId)
    const next = (await db.query<{ id: string }>(
      `SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at LIMIT 1`, [offeringId]))[0]
    const view = await readThread(db, coach, threadId)
    expect(view.thread.offeringId).toBe(offeringId)
    expect(view.thread.eventId).toBeNull()
    expect(view.thread.optionId).toBeNull()
    expect(view.thread.nextOccurrenceSessionId).toBe(next.id)
    const listed = (await listThreads(db, coach)).find((t) => t.id === threadId)!
    expect(listed.offeringId).toBe(offeringId)
    expect(listed.nextOccurrenceSessionId).toBe(next.id)
  })

  it('event thread view carries eventId and the next camp day', async () => {
    const coach = await makeProvider('E2 Camp Coach')
    await verifySafety(coach)
    const detail = await as(coach)('events.create', {
      title: 'Junior Camp', audience: 'juniors', methods: ['cash'], capacity: 8,
      schedule: { startDate: daysFromToday(14), endDate: daysFromToday(16), startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Mon–Wed', priceCents: 10000 }],
    } as never)
    const eventId = detail.event.id as string
    const threadId = await eventThread(db, eventId)
    const [first] = await db.query<{ id: string }>(`SELECT id FROM event_days WHERE event_id = $1 AND status = 'scheduled' ORDER BY starts_at`, [eventId])
    const view = await readThread(db, coach, threadId)
    expect(view.thread.eventId).toBe(eventId)
    expect(view.thread.offeringId).toBeNull()
    expect(view.thread.optionId).toBeNull()
    expect(view.thread.nextOccurrenceSessionId).toBe(first.id)
    const listed = (await listThreads(db, coach)).find((t) => t.id === threadId)!
    expect(listed.eventId).toBe(eventId)
    expect(listed.nextOccurrenceSessionId).toBe(first.id)
    // Cancelling the first day advances the occurrence.
    await db.query(`UPDATE event_days SET status = 'cancelled' WHERE id = $1`, [first.id])
    const view2 = await readThread(db, coach, threadId)
    const [second] = await db.query<{ id: string }>(`SELECT id FROM event_days WHERE event_id = $1 AND status = 'scheduled' ORDER BY starts_at`, [eventId])
    expect(view2.thread.nextOccurrenceSessionId).toBe(second.id)
  })

  it('threads list carries block availability matching the read view', async () => {
    const coach = await makeProvider('E2 Coach 4')
    const family = await makeUser('E2 Fan 4')
    const { requestId } = await as(family)('connections.request', { userId: coach.userId, note: 'Hi' })
    await as(coach)('connections.accept', { requestId })
    const threadId = (await as(family)('messages.start', { providerId: coach.providerId })).threadId
    const listItem = async () =>
      ((await as(family)('messages.threads', {})) as unknown as { id: string; canBlock: boolean; iBlocked: boolean }[])
        .find((t) => t.id === threadId)!
    expect(await listItem()).toMatchObject({ canBlock: true, iBlocked: false })
    await as(family)('messages.block', { threadId })
    expect(await listItem()).toMatchObject({ canBlock: true, iBlocked: true })
    const coachItem = ((await as(coach)('messages.threads', {})) as unknown as { id: string; canBlock: boolean; iBlocked: boolean }[])
      .find((t) => t.id === threadId)!
    expect(coachItem).toMatchObject({ canBlock: true, iBlocked: false })
  })

  it('direct thread view carries nulls', async () => {
    const coach = await makeProvider('E2 Coach 3')
    const family = await makeUser('E2 Fan')
    const { requestId } = await as(family)('connections.request', { userId: coach.userId, note: 'Hi' })
    await as(coach)('connections.accept', { requestId })
    const threadId = (await as(family)('messages.start', { providerId: coach.providerId })).threadId
    const view = await readThread(db, family, threadId)
    expect(view.thread).toMatchObject({ offeringId: null, eventId: null, optionId: null, nextOccurrenceSessionId: null })
  })
})
