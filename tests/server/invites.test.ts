import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { expireHolds, remindUnconfirmedInvites } from '@/server/modules/bookings/engine'
import { resetDb } from '../helpers/db'
import { inDays, makeProvider, makeSeries, makeUser, notificationsFor } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

const HOUR = 3_600_000

async function invite(startsInHours: number) {
  const coach = await makeProvider()
  const { sessionIds: [sessionId] } = await makeSeries(coach, { kind: 'private', capacity: 1, priceCents: 0, startDate: inDays(5) })
  await db.query(`UPDATE sessions SET starts_at = now() + make_interval(hours => $2), ends_at = now() + make_interval(hours => $2 + 1) WHERE id = $1`, [sessionId, startsInHours])
  const maya = await makeUser('Maya')
  await db.query(`INSERT INTO clients (provider_id, player_id, status, source) VALUES ($1, $2, 'active', 'booking') ON CONFLICT DO NOTHING`, [coach.providerId, maya.playerId])
  await as(coach)('bookings.addPlayer', { sessionId, playerId: maya.playerId! })
  const [booking] = await db.query<{ id: string; offer_expires_at: Date; starts_at: Date }>(
    `SELECT b.id, b.offer_expires_at, s.starts_at FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.session_id = $1`, [sessionId])
  return { coach, maya, sessionId, booking }
}

describe('coach-added students confirm in time (F4)', () => {
  it('must confirm 24 hours before the session', async () => {
    const { booking } = await invite(72)
    expect(new Date(booking.starts_at).getTime() - new Date(booking.offer_expires_at).getTime()).toBe(24 * HOUR)
  })

  it('keeps 2 hours before (at least 30 minutes from now) when added less than 24 hours ahead', async () => {
    const soon = await invite(10)
    expect(new Date(soon.booking.starts_at).getTime() - new Date(soon.booking.offer_expires_at).getTime()).toBe(2 * HOUR)
    const verySoon = await invite(2)
    expect(new Date(verySoon.booking.offer_expires_at).getTime() - Date.now()).toBeGreaterThan(29 * 60_000)
  })

  it('reminds the payer once, 48 hours before, when the invite came earlier than that', async () => {
    const { maya, booking } = await invite(72)
    expect(await remindUnconfirmedInvites(db)).toBe(0)
    await db.query(`UPDATE sessions s SET starts_at = now() + interval '47 hours', ends_at = now() + interval '48 hours' FROM bookings b WHERE b.id = $1 AND s.id = b.session_id`, [booking.id])
    await db.query(`UPDATE bookings SET offer_expires_at = now() + interval '23 hours', created_at = now() - interval '25 hours' WHERE id = $1`, [booking.id])
    expect(await remindUnconfirmedInvites(db)).toBe(1)
    expect(await remindUnconfirmedInvites(db)).toBe(0)
    const [n] = await db.query<{ title: string; body: string }>(`SELECT title, body FROM notifications WHERE user_id = $1 AND kind = 'booking.confirm_reminder'`, [maya.userId])
    expect(n.body).toMatch(/^Confirm Clinic on .+ or the spot will be released .+\.$/)
  })

  it('skips the reminder when the invite was made less than 48 hours before', async () => {
    const { booking } = await invite(30)
    await db.query(`UPDATE bookings SET created_at = now() WHERE id = $1`, [booking.id])
    expect(await remindUnconfirmedInvites(db)).toBe(0)
  })

  it('at the deadline the spot opens again and the coach is told', async () => {
    const { coach, booking } = await invite(72)
    await db.query(`UPDATE bookings SET offer_expires_at = now() - interval '1 minute' WHERE id = $1`, [booking.id])
    await expireHolds(db)
    expect((await db.query<{ status: string }>(`SELECT status FROM bookings WHERE id = $1`, [booking.id]))[0].status).toBe('expired')
    expect(await notificationsFor(coach.userId)).toContain('booking.unconfirmed')
    const [n] = await db.query<{ body: string }>(`SELECT body FROM notifications WHERE user_id = $1 AND kind = 'booking.unconfirmed'`, [coach.userId])
    expect(n.body).toMatch(/^Maya .*didn’t confirm Clinic on .+, so the spot is open again\.$/)
  })

  it('shows “Not confirmed yet” on the roster', async () => {
    const { coach, sessionId } = await invite(72)
    const [entry] = await as(coach)('sessions.roster', { sessionId })
    expect(entry.status).toBe('invited')
    const { ROSTER_STATUS_LABELS } = await import('@/lib/format')
    expect(ROSTER_STATUS_LABELS.invited.label).toBe('Invited · not confirmed yet')
  })
})
