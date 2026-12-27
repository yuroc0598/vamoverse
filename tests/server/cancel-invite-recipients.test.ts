import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { daysFromToday } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { inviteCode, makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

// Cancel-invite recipient pins: only the affected party is ever notified.
// (The c14c2 fan-out was seed backlog, not the cancel paths — seed scripts
// set VAMO_SEED_SILENT so lanes boot with an empty outbox.)

beforeEach(resetDb)
afterEach(() => { vi.unstubAllEnvs() })

const notes = (since: string) => db.query<{ kind: string; name: string }>(
  `SELECT n.kind, u.display_name AS name FROM notifications n JOIN users u ON u.id = n.user_id WHERE n.created_at > $1::timestamptz ORDER BY n.created_at`,
  [since])
const mark = async () => (await db.query<{ now: string }>(`SELECT now()::text AS now`))[0].now

async function campWorld() {
  const coach = await makeProvider('Alex Rivera', { coaching: true })
  await verifySafety(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
  const maya = await makeUser('Maya Chen')
  await as(maya)('clients.join', { code: await inviteCode(coach) })
  const made = await as(coach)('events.create', {
    title: 'Winter Junior Camp', audience: 'all', methods: ['venmo'], capacity: 10,
    schedule: { startDate: daysFromToday(10), endDate: daysFromToday(12), startTime: '09:00', endTime: '12:00' },
    refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'All three days', priceCents: 24000 }],
  } as never)
  await as(coach)('events.publish', { eventId: made.event.id })
  const optionId = ((await as(coach)('events.get', { eventId: made.event.id })) as unknown as { options: { id: string }[] }).options[0].id
  return { coach, maya, eventId: made.event.id as string, optionId }
}

describe('cancel-invite recipients', () => {
  it('camp invite cancel notifies only the booker', async () => {
    const w = await campWorld()
    const playerId = (await db.query<{ id: string }>(
      `SELECT p.id FROM players p JOIN users u ON u.id = p.user_id WHERE u.display_name = 'Maya Chen' AND p.removed_at IS NULL`))[0].id
    const inv = await as(w.coach)('events.inviteToOption', { eventId: w.eventId, optionId: w.optionId, playerId }) as { registrationId: string }
    const t0 = await mark()
    await as(w.coach)('events.cancelInvite', { registrationId: inv.registrationId })
    expect(await notes(t0)).toEqual([{ kind: 'event.invite_cancelled', name: 'Maya Chen' }])
  })

  it('B-lite name-invite decline notifies only the coach', async () => {
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    await (await import('../helpers/factories')).verifySafety(coach)
    const { sessionIds: [sessionId] } = await makeSeries(coach, { capacity: 4, startTime: '09:00', audience: 'all' })
    const maya = await makeUser('Maya Chen')
    await as(maya)('clients.join', { code: await inviteCode(coach) })
    const done = await as(coach)('bookings.invite', { sessionId, playerId: maya.playerId }) as { bookingId: string }
    const t0 = await mark()
    await as(maya)('bookings.declineInvite', { bookingId: done.bookingId })
    const rows = await notes(t0)
    expect(rows).toHaveLength(1)
    expect(rows[0].kind).toBe('booking.declined')
    expect(rows[0].name).toBe('Alex Rivera')
  })

  it('phone-hold cancel writes nothing', async () => {
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    const { sessionIds: [sessionId] } = await makeSeries(coach, { capacity: 4 })
    const done = await as(coach)('bookings.invitePhone', { sessionId, phone: '(415) 555-0105', name: 'Sam' }) as { inviteId: string }
    const t0 = await mark()
    await as(coach)('clients.removeInvite', { inviteId: done.inviteId })
    expect(await notes(t0)).toEqual([])
  })

  it('seed silence suppresses the outbox without changing behavior', async () => {
    vi.stubEnv('VAMO_SEED_SILENT', '1')
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    const { sessionIds: [sessionId] } = await makeSeries(coach, { capacity: 4 })
    const t0 = await mark()
    await as(coach)('bookings.invitePhone', { sessionId, phone: '(415) 555-0105', name: 'Sam' })
    expect(await notes(t0)).toEqual([])
  })
})
