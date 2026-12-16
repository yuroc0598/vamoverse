import { beforeEach, describe, expect, it } from 'vitest'
import { eventThread, listThreads, offeringThread, readThread } from '@/server/modules/messaging/messages'
import { resetDb } from '../helpers/db'
import { as } from '../helpers/run'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { daysFromToday } from '@/lib/time'

beforeEach(resetDb)

const y = new Date().getUTCFullYear()

async function family() {
  const parent = await makeUser('Viewer Parent')
  const kid = (await as(parent)('family.addJunior', { displayName: 'Kid Viewer', birthDate: `${y - 10}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
  return { parent, kid }
}

describe('messages.read viewer booking/registration ids (build 77-18)', () => {
  it('offering thread carries the viewer booking id for the next session, null otherwise', async () => {
    const coach = await makeProvider('Viewer Coach')
    await verifySafety(coach)
    const created = await as(coach)('offerings.create', { kind: 'group', title: 'Saturday Clinic', capacity: 8, priceCents: 2000,
      methods: ['cash'], audience: 'juniors', startDate: daysFromToday(10), startTime: '10:00', durationMinutes: 60 } as never)
    const offeringId = (created.offering as { id: string }).id
    const [next] = await (await import('@/server/db')).db.query<{ id: string }>(
      `SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at`, [offeringId])
    const sessionId = next.id
    const threadId = await offeringThread((await import('@/server/db')).db, coach.providerId, offeringId)
    const { parent, kid } = await family()
    const booked = await as(parent)('bookings.create', { sessionId, playerIds: [kid], method: 'cash' })
    const bookingId = (booked.booking as { id: string }).id

    const view = await readThread((await import('@/server/db')).db, parent, threadId)
    expect(view.thread.nextOccurrenceSessionId).toBe(sessionId)
    expect(view.thread.viewerBookingId).toBe(bookingId)
    expect(view.thread.viewerRegistrationId).toBeNull()

    const listed = (await listThreads((await import('@/server/db')).db, parent)).find((t) => t.id === threadId)!
    expect(listed.viewerBookingId).toBe(bookingId)
    expect(listed.viewerRegistrationId).toBeNull()

    // Another family sees null, never this booking.
    const stranger = await makeUser('Stranger Parent')
    const strangerView = await readThread((await import('@/server/db')).db, stranger, threadId).catch(() => null)
    if (strangerView) expect(strangerView.thread.viewerBookingId).toBeNull()
  })

  it('event thread carries the viewer registration id covering the next day', async () => {
    const coach = await makeProvider('Viewer Camp Coach')
    await verifySafety(coach)
    const detail = await as(coach)('events.create', {
      title: 'Viewer Camp', audience: 'juniors', methods: ['cash'], capacity: 8,
      schedule: { startDate: daysFromToday(14), endDate: daysFromToday(16), startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'All days', priceCents: 10000 }],
    } as never)
    const eventId = detail.event.id as string
    await as(coach)('events.publish', { eventId })
    const threadId = await eventThread((await import('@/server/db')).db, eventId)
    const { parent, kid } = await family()
    const [option] = await (await import('@/server/db')).db.query<{ id: string }>(
      `SELECT id FROM event_options WHERE event_id = $1`, [eventId])
    const reg = await as(parent)('events.register', {
      eventId, entries: [{ playerId: kid, optionId: option.id, partnerCode: null, lookingForPartner: null }],
      photoConsent: true, method: 'cash',
    })
    const registrationId = (reg.registrations as { id: string }[])[0].id

    const view = await readThread((await import('@/server/db')).db, parent, threadId)
    expect(view.thread.viewerRegistrationId).toBe(registrationId)
    expect(view.thread.viewerBookingId).toBeNull()
    const listed = (await listThreads((await import('@/server/db')).db, parent)).find((t) => t.id === threadId)!
    expect(listed.viewerRegistrationId).toBe(registrationId)
  })
})
