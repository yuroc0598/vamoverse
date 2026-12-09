import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import type { ProviderActor } from '@/server/commands/define'
import type { Actor } from '@/server/modules/users/accounts'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

const FIXTURE_NOW = '2026-12-01T00:25:00.000Z'

function fixtureEnv() {
  for (const key of ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'RESEND_API_KEY', 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM', 'ANTHROPIC_API_KEY', 'APNS_KEY_ID', 'APNS_PRIVATE_KEY']) vi.stubEnv(key, '')
  vi.stubEnv('NODE_ENV', 'test')
  vi.stubEnv('PUSH_MODE', 'off')
  vi.stubEnv('LOG_SINK', 'off')
  vi.stubEnv('VAMO_FIXTURE_EGRESS', 'allowlisted-policy')
  vi.stubEnv('VAMO_FIXTURE_DISPOSABLE_DB', new URL(process.env.DATABASE_URL!).host)
  vi.stubEnv('VAMO_FIXTURE_OPT_IN', 'self-play')
  vi.stubEnv('VAMO_FIXTURE_BUSINESS_NOW', FIXTURE_NOW)
}

beforeEach(resetDb)
afterEach(() => { vi.unstubAllEnvs() })

async function nov30Session(coach: ProviderActor, maya: Actor) {
  const { sessionIds: [id] } = await makeSeries(coach, { kind: 'private', title: 'Nov 30 private', capacity: 1, startTime: '17:00' })
  await as(maya)('bookings.create', { sessionId: id, method: 'venmo' })
  await db.query(`UPDATE sessions SET starts_at = ('2026-11-30 17:00'::timestamp AT TIME ZONE 'America/Los_Angeles'),
    ends_at = ('2026-11-30 18:00'::timestamp AT TIME ZONE 'America/Los_Angeles') WHERE id = $1`, [id])
  return id
}

describe('business clock in read/status paths (#46 family)', () => {
  it('sessions.get reports a fixture-future session as upcoming, not ended', async () => {
    fixtureEnv()
    const coach = await makeProvider('Alex Rivera')
    const maya = await makeUser('Maya Chen')
    const id = await nov30Session(coach, maya)
    const read = (await as(coach)('sessions.get', { sessionId: id })) as unknown as {
      ended: boolean; started: boolean; actions: { cancel: boolean; change: boolean }
    }
    expect(read.ended).toBe(false)
    expect(read.started).toBe(false)
    expect(read.actions.cancel).toBe(true)
    expect(read.actions.change).toBe(true)
  })

  it('sessions.roster offers no attendance actions on a fixture-future session', async () => {
    fixtureEnv()
    const coach = await makeProvider('Alex Rivera')
    const maya = await makeUser('Maya Chen')
    const id = await nov30Session(coach, maya)
    const roster = (await as(coach)('sessions.roster', { sessionId: id })) as unknown as {
      status: string; actions: { attendance: boolean; remove: boolean; admit: boolean }
    }[]
    expect(roster.length).toBe(1)
    expect(roster[0].status).toBe('confirmed')
    expect(roster[0].actions.attendance).toBe(false)
    expect(roster[0].actions.remove).toBe(true)
  })

  it('sessions.roster carries the guardian name on junior rows', async () => {
    const coach = await makeProvider('Alex Rivera')
    await connectPayouts(coach)
    await verifySafety(coach)
    await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
    const dave = await makeUser('Dave Kim')
    const year = new Date().getUTCFullYear()
    const mia = (await as(dave)('family.addJunior', { displayName: 'Mia Kim', birthDate: `${year - 11}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
    const { sessionIds: [id] } = await makeSeries(coach, { title: 'Junior group', kind: 'group', audience: 'juniors', capacity: 4, methods: ['venmo'], priceCents: 2500, startTime: '17:00' })
    await as(dave)('bookings.create', { sessionId: id, playerIds: [mia], method: 'venmo' })
    const roster = (await as(coach)('sessions.roster', { sessionId: id })) as unknown as {
      playerName: string; junior: boolean; contactName: string; guardianName: string | null
    }[]
    expect(roster.length).toBe(1)
    expect(roster[0].playerName).toBe('Mia Kim')
    expect(roster[0].junior).toBe(true)
    expect(roster[0].guardianName).toBe('Dave Kim')
  })

  it('lessons.past carries offeringId and the guardian name', async () => {
    fixtureEnv()
    const coach = await makeProvider('Alex Rivera')
    const maya = await makeUser('Maya Chen')
    const futureId = await nov30Session(coach, maya)
    const past = (await as(coach)('lessons.past', { sessionId: futureId, playerId: maya.playerId })) as unknown as {
      mayEdit: boolean; note?: unknown; session: { offeringId: string }; participant: { guardianName: string | null }
    }
    expect(past.mayEdit).toBe(false)
    expect('note' in past).toBe(false)
    const [offering] = await db.query<{ id: string }>(`SELECT offering_id AS id FROM sessions WHERE id = $1`, [futureId])
    expect(past.session.offeringId).toBe(offering.id)
    expect(past.participant.guardianName).toBeNull()
  })

  it('bookings.mine splits upcoming/past at the fixture instant', async () => {
    fixtureEnv()
    const coach = await makeProvider('Alex Rivera')
    const maya = await makeUser('Maya Chen')
    const id = await nov30Session(coach, maya)
    const upcoming = (await as(maya)('bookings.mine', { scope: 'upcoming' })) as unknown as { sessionId: string }[]
    expect(upcoming.map((b) => b.sessionId)).toContain(id)
    const past = (await as(maya)('bookings.mine', { scope: 'past' })) as unknown as { sessionId: string }[]
    expect(past.map((b) => b.sessionId)).not.toContain(id)
  })

  it('sessions.list defaults its window at the fixture instant', async () => {
    fixtureEnv()
    const coach = await makeProvider('Alex Rivera')
    const { sessionIds: [id] } = await makeSeries(coach, { kind: 'private', title: 'Dec 2 private', capacity: 1, startTime: '10:00' })
    await db.query(`UPDATE sessions SET starts_at = ('2026-12-02 10:00'::timestamp AT TIME ZONE 'America/Los_Angeles'),
      ends_at = ('2026-12-02 11:00'::timestamp AT TIME ZONE 'America/Los_Angeles') WHERE id = $1`, [id])
    const read = (await as(coach)('sessions.list', {})) as unknown as { id: string }[]
    expect(read.map((r) => r.id)).toContain(id)
  })
})
