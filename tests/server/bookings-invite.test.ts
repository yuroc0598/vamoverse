import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { inviteCode, makeProvider, makeSeries, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'

// B-lite: invite a client to a specific clinic session (name + phone).
// Name → pending 'Invited' booking row; phone (one-time only) → text hold.

beforeEach(resetDb)

async function clinicWorld() {
  const coach = await makeProvider('Alex Rivera', { coaching: true })
  await (await import('../helpers/factories')).verifySafety(coach)
  const { sessionIds: [sessionId] } = await makeSeries(coach, { capacity: 4, startTime: '09:00', audience: 'all' })
  const maya = await makeUser('Maya Chen')
  await as(maya)('clients.join', { code: await inviteCode(coach) })
  return { coach, maya, sessionId }
}

describe('bookings.invite (name)', () => {
  it('writes a pending Invited row the roster shows, accepted like a booking', async () => {
    const w = await clinicWorld()
    const done = await as(w.coach)('bookings.invite', { sessionId: w.sessionId, playerId: w.maya.playerId })
    expect(done).toMatchObject({ sessionId: w.sessionId, status: 'invited' })
    const roster = await as(w.coach)('sessions.roster', { sessionId: w.sessionId })
    expect(roster.map((r: { status: string }) => r.status)).toContain('invited')
    expect(await as(w.maya)('bookings.acceptInvite', { bookingId: (done as { bookingId: string }).bookingId }))
      .toMatchObject({ confirmed: 1 })
  })

  it('is idempotent on repeat and refuses the already-booked', async () => {
    const w = await clinicWorld()
    const first = await as(w.coach)('bookings.invite', { sessionId: w.sessionId, playerId: w.maya.playerId }) as { bookingId: string }
    const second = await as(w.coach)('bookings.invite', { sessionId: w.sessionId, playerId: w.maya.playerId }) as { bookingId: string }
    expect(second.bookingId).toBe(first.bookingId)
    await as(w.maya)('bookings.acceptInvite', { bookingId: first.bookingId })
    await expect(as(w.coach)('bookings.invite', { sessionId: w.sessionId, playerId: w.maya.playerId }))
      .rejects.toMatchObject({ details: { reason: 'already_booked' } })
  })

  it('refuses foreign sessions and strangers', async () => {
    const w = await clinicWorld()
    const other = await makeProvider('Sam Coach', { coaching: true })
    await expect(as(other)('bookings.invite', { sessionId: w.sessionId, playerId: w.maya.playerId }))
      .rejects.toMatchObject({ code: 'not_found' })
    const stranger = await makeUser('Stranger')
    await expect(as(w.coach)('bookings.invite', { sessionId: w.sessionId, playerId: stranger.playerId }))
      .rejects.toMatchObject({ code: 'not_found' })
  })
})

describe('bookings.invitePhone (one-time only)', () => {
  it('one-time clinic sessions expose oneTime:true and take phone invites', async () => {
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    // Same shape as the One-time Clinic seed (no repeatWeekdays, slotsPerDay 1).
    const { sessionIds: [sessionId] } = await makeSeries(coach, { capacity: 4 })
    const view = await as(coach)('sessions.view', { sessionId }) as unknown as { session: { oneTime: boolean } }
    expect(view.session.oneTime).toBe(true)
    const done = await as(coach)('bookings.invitePhone', { sessionId, phone: '(415) 555-0105', name: 'Sam' })
    expect(done).toMatchObject({ seriesScoped: false })
  })

  it('holds a phone invite with seriesScoped:false, cancellable', async () => {
    const w = await clinicWorld()
    const done = await as(w.coach)('bookings.invitePhone', { sessionId: w.sessionId, phone: '(415) 555-0105', name: 'Sam' })
    expect(done).toMatchObject({ seriesScoped: false })
    expect((done as { inviteId: string }).inviteId).toMatch(/^inv_/)
    await as(w.coach)('clients.removeInvite', { inviteId: (done as { inviteId: string }).inviteId })
    expect(await db.query(`SELECT 1 FROM client_invites WHERE status = 'pending'`)).toEqual([])
  })

  it('refuses series sessions and bad numbers', async () => {
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    const { sessionIds: [sessionId] } = await makeSeries(coach, { capacity: 4, repeatWeekdays: [2], slotsPerDay: 1 })
    await expect(as(coach)('bookings.invitePhone', { sessionId, phone: '+14155550105', name: 'Sam' }))
      .rejects.toMatchObject({ details: expect.objectContaining({ reason: 'series_not_supported', seriesScoped: false }) })
    const w = await clinicWorld()
    await expect(as(w.coach)('bookings.invitePhone', { sessionId: w.sessionId, phone: '1234567', name: 'Sam' }))
      .rejects.toMatchObject({ details: { reason: 'invalid_phone' } })
  })
  it('phone-only invite works (name falls back to the number); with name unchanged', async () => {
    const w = await clinicWorld()
    const done = await as(w.coach)('bookings.invitePhone', { sessionId: w.sessionId, phone: '+14155550105', name: null })
    expect(done).toMatchObject({ seriesScoped: false })
    expect((done as { inviteId: string }).inviteId).toMatch(/^inv_/)
    const [row] = await db.query<{ name: string }>(`SELECT name FROM client_invites WHERE id = $1`, [(done as { inviteId: string }).inviteId])
    expect(row.name).toBe('+14155550105')
    await as(w.coach)('clients.removeInvite', { inviteId: (done as { inviteId: string }).inviteId })
  })

  it('second distinct-number invite to one session is a neutral 409, nothing written', async () => {
    const w = await clinicWorld()
    const first = await as(w.coach)('bookings.invitePhone', { sessionId: w.sessionId, phone: '+14155550105', name: 'Sam' })
    await expect(as(w.coach)('bookings.invitePhone', { sessionId: w.sessionId, phone: '+14155550106', name: 'Pat' }))
      .rejects.toMatchObject({ code: 'conflict', details: { reason: 'phone_already_invited' } })
    const rows = await db.query<{ n: string }>(`SELECT COUNT(*)::int AS n FROM offering_phone_invites`)
    expect(rows[0].n).toBe(1)
    expect((first as { inviteId: string }).inviteId).toMatch(/^inv_/)
  })

  it('same-number re-invite is idempotent (200, one row, no duplicate lesson)', async () => {
    const w = await clinicWorld()
    const first = await as(w.coach)('bookings.invitePhone', { sessionId: w.sessionId, phone: '+14155550105', name: 'Sam' })
    const again = await as(w.coach)('bookings.invitePhone', { sessionId: w.sessionId, phone: '+14155550105', name: 'Sam' })
    expect((again as { inviteId: string }).inviteId).toBe((first as { inviteId: string }).inviteId)
    const rows = await db.query<{ n: string }>(`SELECT COUNT(*)::int AS n FROM offering_phone_invites`)
    expect(rows[0].n).toBe(1)
  })
})
