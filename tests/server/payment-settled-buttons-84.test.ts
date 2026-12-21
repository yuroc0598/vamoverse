import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

type UpdateMsg = { update: { kind: string; action: { label: string; path: string | null } | null; secondAction: { label: string; path: string | null } | null } | null }

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await connectPayouts(coach)
  await verifySafety(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
  const sarah = await makeUser('Sarah Patel')
  const { sessionIds: [sid] } = await makeSeries(coach, { title: 'Saturday Match Play', audience: 'all', capacity: 4, methods: ['venmo'], priceCents: 3000 })
  return { coach, sarah, sid }
}

async function sentButtons(viewer: { userId: string }, threadId: string) {
  const r = await as(viewer as never)('messages.read', { threadId }) as unknown as { messages: UpdateMsg[] }
  const m = r.messages.filter((x) => x.update?.kind === 'payment_sent')
  expect(m.length).toBeGreaterThan(0)
  const last = m[m.length - 1]
  return { action: last.update!.action?.label ?? null, second: last.update!.secondAction?.label ?? null }
}

describe('CTO #12: Got it / Remind go stale after receipt', () => {
  it('shows Got it + Remind while the claim is open', async () => {
    const w = await world()
    const booked = await as(w.sarah)('bookings.create', { sessionId: w.sid, method: 'venmo' })
    const direct = (await as(w.sarah)('messages.start', { providerId: w.coach.providerId }) as unknown as { threadId: string }).threadId
    await as(w.sarah)('bookings.markSent', { bookingId: booked.bookings[0].id, method: 'venmo' })
    expect(await sentButtons(w.coach, direct)).toEqual({ action: 'Got it', second: 'Remind' })
  })

  it('drops to View payment after receipt (markPaid)', async () => {
    const w = await world()
    const booked = await as(w.sarah)('bookings.create', { sessionId: w.sid, method: 'venmo' })
    const direct = (await as(w.sarah)('messages.start', { providerId: w.coach.providerId }) as unknown as { threadId: string }).threadId
    await as(w.sarah)('bookings.markSent', { bookingId: booked.bookings[0].id, method: 'venmo' })
    await as(w.coach)('bookings.markPaid', { bookingId: booked.bookings[0].id, method: 'venmo' })
    expect(await sentButtons(w.coach, direct)).toEqual({ action: 'View payment', second: null })
  })
})
