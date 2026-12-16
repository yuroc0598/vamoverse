import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { connectPayouts, inviteCode, makeProvider, makeSeries, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'

// Build 77 reverses c14c3: an invited booking/registration HOLDS a seat —
// taken moves at invite time, and a late accept re-checks capacity under the
// session lock (full → waitlist + auto-refund, never double-booked).

beforeEach(resetDb)

async function world() {
  const coach = await makeProvider('Alex Rivera', { coaching: true })
  await (await import('../helpers/factories')).verifySafety(coach)
  const { sessionIds: [sessionId] } = await makeSeries(coach, { capacity: 8, startTime: '09:00', audience: 'all' })
  const maya = await makeUser('Maya Chen')
  await as(maya)('clients.join', { code: await inviteCode(coach) })
  return { coach, maya, sessionId }
}

const taken = async (coach: Actor, sessionId: string) =>
  (await as(coach)('sessions.get', { sessionId }) as unknown as { seatsTaken: number; invitedCount: number })

describe('invite seat math', () => {
  it('bookings.invite takes a seat; accept keeps it at one, never double-counts', async () => {
    const w = await world()
    expect((await taken(w.coach, w.sessionId)).seatsTaken).toBe(0)
    const done = await as(w.coach)('bookings.invite', { sessionId: w.sessionId, playerId: w.maya.playerId }) as unknown as {
      bookingId: string; status: string
    }
    expect(done.status).toBe('invited')
    const during = await taken(w.coach, w.sessionId)
    expect(during.seatsTaken).toBe(1)
    expect(during.invitedCount).toBe(1)
    await as(w.maya)('bookings.acceptInvite', { bookingId: done.bookingId })
    const after = await taken(w.coach, w.sessionId)
    expect(after.seatsTaken).toBe(1)
    expect(after.invitedCount).toBe(0)
  })

  it('accepting the only invite fills the first seat, never double-counts', async () => {
    const w = await world()
    const done = await as(w.coach)('bookings.invite', { sessionId: w.sessionId, playerId: w.maya.playerId }) as unknown as {
      bookingId: string
    }
    await as(w.maya)('bookings.acceptInvite', { bookingId: done.bookingId })
    expect((await taken(w.coach, w.sessionId)).seatsTaken).toBe(1)
  })

  // Two outstanding invites, one seat: clone the second row by SQL (the product
  // refuses a second invite once the seat is held — that refusal is the fix).
  const cloneInvite = async (fromId: string, toId: string, player: { id: string; name: string }, bookedBy: string) => {
    const [row] = await db.query<Record<string, unknown>>(`SELECT * FROM bookings WHERE id = $1`, [fromId])
    const cols = Object.keys(row).filter((c) => !['id', 'player_id', 'player_name', 'booked_by_user_id'].includes(c))
    await db.query(
      `INSERT INTO bookings (id, player_id, player_name, booked_by_user_id, ${cols.map((c) => `"${c}"`).join(', ')})
       SELECT $1, $2, $3, $4, ${cols.map((c) => `"${c}"`).join(', ')} FROM bookings WHERE id = $5`,
      [toId, player.id, player.name, bookedBy, fromId])
  }

  it('concurrent accepts on one seat: exactly one confirms, the loser waitlists', async () => {
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    await (await import('../helpers/factories')).verifySafety(coach)
    const { sessionIds: [sessionId] } = await makeSeries(coach, { capacity: 1, startTime: '09:00', audience: 'all' })
    const maya = await makeUser('Maya Chen')
    const sam = await makeUser('Sam Okafor')
    await as(maya)('clients.join', { code: await inviteCode(coach) })
    await as(sam)('clients.join', { code: await inviteCode(coach) })
    const a = await as(coach)('bookings.invite', { sessionId, playerId: maya.playerId }) as unknown as { bookingId: string }
    await cloneInvite(a.bookingId, 'bkg_race_b', { id: sam.playerId, name: 'Sam Okafor' }, sam.userId)
    const [ra, rb] = await Promise.allSettled([
      as(maya)('bookings.acceptInvite', { bookingId: a.bookingId }),
      as(sam)('bookings.acceptInvite', { bookingId: 'bkg_race_b' }),
    ])
    const wins = [ra, rb].filter((r) => r.status === 'fulfilled')
    const lost = [ra, rb].filter((r) => r.status === 'rejected')
    expect(wins).toHaveLength(1)
    expect(lost).toHaveLength(1)
    const reason = (lost[0] as PromiseRejectedResult).reason as Error & { details?: unknown }
    expect(reason.message).toBe('This lesson just filled up')
    expect(reason.details).toMatchObject({ reason: 'session_full' })
    const states = await db.query<{ id: string; status: string }>(
      `SELECT id, status FROM bookings WHERE id = ANY($1) ORDER BY id`, [[a.bookingId, 'bkg_race_b']])
    expect(states.map((s) => s.status).sort()).toEqual(['confirmed', 'waitlisted'])
    expect((await taken(coach, sessionId)).seatsTaken).toBe(1)
  })

  it('accepting into a full session waitlists and refunds card money in full', async () => {
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    await connectPayouts(coach)
    await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
    await (await import('../helpers/factories')).verifySafety(coach)
    const { sessionIds: [sessionId] } = await makeSeries(coach,
      { capacity: 1, startTime: '09:00', audience: 'all', priceCents: 4000, methods: ['venmo', 'card'] })
    const maya = await makeUser('Maya Chen')
    const sam = await makeUser('Sam Okafor')
    await as(maya)('clients.join', { code: await inviteCode(coach) })
    await as(sam)('clients.join', { code: await inviteCode(coach) })
    const a = await as(coach)('bookings.invite', { sessionId, playerId: maya.playerId }) as unknown as { bookingId: string }
    await as(maya)('bookings.acceptInvite', { bookingId: a.bookingId, method: 'venmo' })
    // B was invited while the seat looked free; scaffold it post-hoc as invited.
    await cloneInvite(a.bookingId, 'bkg_full_b', { id: sam.playerId, name: 'Sam Okafor' }, sam.userId)
    await db.query(`UPDATE bookings SET status = 'invited', offer_expires_at = now() + interval '1 hour' WHERE id = 'bkg_full_b'`)
    await db.query(
      `INSERT INTO payments (id, provider_id, payer_user_id, purpose, booking_id, amount_cents, mode, status, processor, idempotency_key)
       VALUES ('pay_full_b', $1, $2, 'booking', 'bkg_full_b', 4000, 'off_session', 'succeeded', 'dev', 'pay_full_b')`,
      [coach.providerId, sam.userId])
    await db.query(`UPDATE bookings SET payment_status = 'paid' WHERE id = 'bkg_full_b'`)
    const err = await as(sam)('bookings.acceptInvite', { bookingId: 'bkg_full_b' })
      .then((): null => null, (e: unknown): Error => e as Error)
    expect(err?.message).toBe('This lesson just filled up')
    const [b] = await db.query<{ status: string; ps: string }>(
      `SELECT status, payment_status AS ps FROM bookings WHERE id = 'bkg_full_b'`)
    expect(b).toMatchObject({ status: 'waitlisted', ps: 'refunded' })
    const [pay] = await db.query<{ req: number }>(
      `SELECT refund_requested_cents AS req FROM payments WHERE id = 'pay_full_b'`)
    expect(pay.req).toBe(4000)
    expect((await taken(coach, sessionId)).seatsTaken).toBe(1)
  })
})
