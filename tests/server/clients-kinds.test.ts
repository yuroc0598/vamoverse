import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, inviteCode } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

type Row = { playerName: string; kinds: string[] }

import type { ProviderActor } from '@/server/commands/define'

const kindsOf = async (coach: ProviderActor) =>
  ((await as(coach)('clients.list', {})) as unknown as Row[])
    .map((c) => [c.playerName, c.kinds] as const)

async function campReg(providerId: string, playerId: string, playerName: string, bookedBy: string, status: string) {
  await db.query(
    `INSERT INTO events (id, creator_provider_id, kind, title, timezone)
     VALUES ('ev_kinds', $1, 'camp', 'Winter Camp', 'America/Los_Angeles')
     ON CONFLICT (id) DO NOTHING`, [providerId])
  await db.query(
    `INSERT INTO event_options (id, event_id, label, price_cents, day_ids)
     VALUES ('eo_kinds', 'ev_kinds', 'All', 10000, '{}') ON CONFLICT (id) DO NOTHING`)
  const [r] = await db.query<{ id: string }>(
    `INSERT INTO event_registrations
       (id, event_id, option_id, provider_id, player_id, player_name, booked_by_user_id, status, price_cents, photo_consent)
     VALUES ('er_kinds_' || $4, 'ev_kinds', 'eo_kinds', $1, $2, $3, $4, $5, 10000, true)
     ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status RETURNING id`,
    [providerId, playerId, playerName, bookedBy, status])
  return r.id
}

describe('clients.list kinds (build 76)', () => {
  it('lists private, group, hitting and camp per student; semi_private reads as group', async () => {
    const coach = await makeProvider('Alex Rivera', { hitting: true })
    const maya = await makeUser('Maya Chen')
    await as(maya)('clients.join', { code: await inviteCode(coach) })
    const priv = await makeSeries(coach, { kind: 'private', title: 'Solo', capacity: 1, startTime: '07:00' })
    await as(maya)('bookings.create', { sessionId: priv.sessionIds[0] })
    const group = await makeSeries(coach, { title: 'Clinic', startTime: '18:00' })
    await as(maya)('bookings.create', { sessionId: group.sessionIds[0] })
    const semi = await makeSeries(coach, { kind: 'semi_private', title: 'Duo', capacity: 2, startTime: '19:00' })
    await as(maya)('bookings.create', { sessionId: semi.sessionIds[0] })
    const hit = await makeSeries(coach, { kind: 'hitting', title: 'Hit', capacity: 1, startTime: '20:00' })
    await as(maya)('bookings.create', { sessionId: hit.sessionIds[0] })
    await campReg(coach.providerId, maya.playerId, 'Maya Chen', maya.userId, 'confirmed')
    expect(await kindsOf(coach)).toEqual([['Maya Chen', ['private', 'group', 'camp', 'hitting']]])
  })

  it('excludes cancelled, declined and expired rows; empty for the never-booked', async () => {
    const coach = await makeProvider('Alex Rivera', { hitting: true })
    const other = await makeProvider('Sam Okafor', { hitting: true })
    const maya = await makeUser('Maya Chen')
    const leo = await makeUser('Leo Kim')
    await as(maya)('clients.join', { code: await inviteCode(coach) })
    await as(leo)('clients.join', { code: await inviteCode(coach) })
    const live = await makeSeries(coach, { kind: 'private', title: 'Solo', capacity: 1, startTime: '07:00' })
    await as(maya)('bookings.create', { sessionId: live.sessionIds[0] })
    for (const [title, status, at] of [
      ['Gone1', 'cancelled', '18:00'], ['Gone2', 'declined', '19:00'], ['Gone3', 'expired', '20:00'],
    ] as const) {
      const s = await makeSeries(coach, { kind: 'private', title, capacity: 1, startTime: at })
      const made = await as(maya)('bookings.create', { sessionId: s.sessionIds[0] }) as unknown as { booking: { id: string } }
      await db.query(`UPDATE bookings SET status = $2 WHERE id = $1`, [made.booking.id, status])
    }
    await campReg(coach.providerId, maya.playerId, 'Maya Chen', maya.userId, 'cancelled')
    // Another coach's live booking must not leak in.
    const theirs = await makeSeries(other, { kind: 'hitting', title: 'Theirs', capacity: 1, startTime: '07:00' })
    await as(maya)('clients.join', { code: await inviteCode(other) })
    await as(maya)('bookings.create', { sessionId: theirs.sessionIds[0] })
    const rows = await kindsOf(coach)
    expect(rows.find((r) => r[0] === 'Maya Chen')).toEqual(['Maya Chen', ['private']])
    expect(rows.find((r) => r[0] === 'Leo Kim')).toEqual(['Leo Kim', []])
  })
})
