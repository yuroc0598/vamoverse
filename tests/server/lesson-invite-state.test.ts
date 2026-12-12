import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { as } from '../helpers/run'
import { makeProvider, makeUser, verifySafety } from '../helpers/factories'
import { daysFromToday } from '@/lib/time'

beforeEach(resetDb)

describe('coach lesson-invite state (257e)', () => {
  it('sessions.get exposes adult invitee fields', async () => {
    const coach = await makeProvider('Alex Rivera')
    const maya = await makeUser('Maya Chen')
    const { requestId: r1 } = await as(maya)('connections.request', { userId: coach.userId, note: 'Hi' })
    await as(coach)('connections.accept', { requestId: r1 })
    const created = await as(coach)('offerings.create', {
      kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['cash'],
      startDate: daysFromToday(10), startTime: '19:00', durationMinutes: 60, forPlayerId: maya.playerId,
    } as never)
    const sessionId = (created as { sessionId: string }).sessionId
    const got = await as(coach)('sessions.get', { sessionId }) as unknown as {
      isInvite: boolean; invitees: { bookingId: string | null; name: string; kid: string | null; phone: string | null }[] }
    expect(got.isInvite).toBe(true)
    expect(got.invitees).toHaveLength(1)
    expect(got.invitees[0]).toMatchObject({ name: 'Maya', kid: null, phone: null })
    expect(got.invitees[0].bookingId).toBeTruthy()
    // The invitee booking id cancels via the existing bookings.cancel path.
    const cancelled = await as(coach)('bookings.cancel', { bookingId: got.invitees[0].bookingId! })
    expect(cancelled).toBeTruthy()
    const gone = await as(coach)('sessions.get', { sessionId }) as unknown as { isInvite: boolean; invitees: unknown[] }
    expect(gone.isInvite).toBe(false)
    expect(gone.invitees).toEqual([])
  })

  it('sessions.get exposes kid invitee fields for juniors', async () => {
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    const dave = await makeUser('Dave Kim')
    const leo = await as(dave)('family.addJunior', {
      displayName: 'Leo Kim', birthDate: `${new Date().getUTCFullYear() - 10}-04-01`,
      guardianConsent: true, level: { tier: 'green_ball' },
    })
    const { requestId: r2 } = await as(dave)('connections.request', { userId: coach.userId, note: 'Hi' })
    await as(coach)('connections.accept', { requestId: r2 })
    const created = await as(coach)('offerings.create', {
      kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['cash'], audience: 'juniors',
      startDate: daysFromToday(10), startTime: '16:00', durationMinutes: 60, forPlayerId: leo!.id,
    } as never)
    const got = await as(coach)('sessions.get', { sessionId: (created as { sessionId: string }).sessionId }) as unknown as {
      isInvite: boolean; invitees: { name: string; kid: string | null; phone: string | null }[] }
    expect(got.isInvite).toBe(true)
    expect(got.invitees[0]).toMatchObject({ name: 'Dave', kid: 'Leo', phone: null })
  })

  it('sessions.get exposes a pending phone invite and the calendar row carries it', async () => {
    const coach = await makeProvider('Alex Rivera')
    const created = await as(coach)('offerings.create', {
      kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['cash'],
      startDate: daysFromToday(10), startTime: '19:00', durationMinutes: 60, forPhone: '+14155550188', forName: 'Jo Park',
    } as never)
    const sessionId = (created as { sessionId: string }).sessionId
    const got = await as(coach)('sessions.get', { sessionId }) as unknown as {
      isInvite: boolean; invitees: { bookingId: string | null; inviteId: string | null; name: string; phone: string | null }[] }
    expect(got.isInvite).toBe(true)
    expect(got.invitees).toHaveLength(1)
    expect(got.invitees[0]).toMatchObject({ bookingId: null, phone: '(415) 555-0188' })
    expect(got.invitees[0].inviteId).toBeTruthy()
    const start = daysFromToday(9)
    const end = daysFromToday(12)
    const list = await as(coach)('calendar.list', { from: start, to: end }) as unknown as {
      items: { link: { sessionId: string | null }; isInvite?: boolean; invitees?: { phone: string | null }[] }[] }
    const row = list.items.find((i) => i.link.sessionId === sessionId)
    expect(row?.isInvite).toBe(true)
    expect(row?.invitees?.[0]).toMatchObject({ phone: '(415) 555-0188' })
  })
})
