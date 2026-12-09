import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, inviteCode } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

const sorted = (groups: { offeringId: string; title: string }[]) =>
  [...groups].sort((a, b) => (a.offeringId < b.offeringId ? -1 : 1))

describe('clients groups membership (upcoming confirmed groups only)', () => {
  it('lists current group enrollments on get, omits private rows', async () => {
    const coach = await makeProvider('Alex Rivera')
    const maya = await makeUser('Maya Chen')
    await as(maya)('clients.join', { code: await inviteCode(coach) })
    const group = await makeSeries(coach, { title: 'Wednesday Clinic', startTime: '18:00' })
    const privates = await makeSeries(coach, { kind: 'private', title: 'Solo', capacity: 1, startTime: '07:00' })
    await as(maya)('bookings.create', { sessionId: group.sessionIds[0] })
    await as(maya)('bookings.create', { sessionId: privates.sessionIds[0] })
    const page = (await as(coach)('clients.get', { playerId: maya.playerId })) as unknown as {
      groups: { offeringId: string; title: string }[]
    }
    expect(sorted(page.groups)).toEqual([{ offeringId: group.offering.id, title: 'Wednesday Clinic' }])
    const list = (await as(coach)('clients.list', {})) as unknown as {
      playerId: string; groups: { offeringId: string; title: string }[]
    }[]
    expect(list).toHaveLength(1)
    expect(sorted(list[0].groups)).toEqual([{ offeringId: group.offering.id, title: 'Wednesday Clinic' }])
  })

  it('uses the fixture-guarded instant under the fixture clock: wall-past fixture-future rows count', async () => {
    for (const key of ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'RESEND_API_KEY', 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM', 'ANTHROPIC_API_KEY', 'APNS_KEY_ID', 'APNS_PRIVATE_KEY']) vi.stubEnv(key, '')
    vi.stubEnv('NODE_ENV', 'test')
    vi.stubEnv('PUSH_MODE', 'off')
    vi.stubEnv('LOG_SINK', 'off')
    vi.stubEnv('VAMO_FIXTURE_EGRESS', 'allowlisted-policy')
    vi.stubEnv('VAMO_FIXTURE_DISPOSABLE_DB', new URL(process.env.DATABASE_URL!).host)
    vi.stubEnv('VAMO_FIXTURE_OPT_IN', 'self-play')
    vi.stubEnv('VAMO_FIXTURE_BUSINESS_NOW', '2026-12-01T00:25:00.000Z')
    try {
      const coach = await makeProvider('Alex Rivera')
      const maya = await makeUser('Maya Chen')
      await as(maya)('clients.join', { code: await inviteCode(coach) })
      const group = await makeSeries(coach, { title: 'December Clinic', startTime: '18:00' })
      await as(maya)('bookings.create', { sessionId: group.sessionIds[0] })
      await db.query(`UPDATE sessions SET starts_at = starts_at - interval '4 days', ends_at = ends_at - interval '4 days' WHERE id = $1`, [group.sessionIds[0]])
      const page = (await as(coach)('clients.get', { playerId: maya.playerId })) as unknown as {
        groups: { offeringId: string; title: string }[]
      }
      expect(sorted(page.groups)).toEqual([{ offeringId: group.offering.id, title: 'December Clinic' }])
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('excludes ended, cancelled and invited enrollments and other coaches’ rows', async () => {
    const coach = await makeProvider('Alex Rivera')
    const other = await makeProvider('Sam Okafor')
    const maya = await makeUser('Maya Chen')
    await as(maya)('clients.join', { code: await inviteCode(coach) })
    const ended = await makeSeries(coach, { title: 'Old Group', startTime: '18:00' })
    await as(maya)('bookings.create', { sessionId: ended.sessionIds[0] })
    await as(coach)('sessions.cancel', { sessionId: ended.sessionIds[0] })
    const invited = await makeSeries(coach, { title: 'Invite Group', startTime: '19:00' })
    await as(coach)('bookings.addPlayer', { sessionId: invited.sessionIds[0], playerId: maya.playerId })
    const theirs = await makeSeries(other, { title: 'Their Group', startTime: '18:00' })
    await as(maya)('clients.join', { code: await inviteCode(other) })
    await as(maya)('bookings.create', { sessionId: theirs.sessionIds[0] })
    const page = (await as(coach)('clients.get', { playerId: maya.playerId })) as unknown as {
      groups: { offeringId: string; title: string }[]
    }
    expect(page.groups).toEqual([])
    const list = (await as(coach)('clients.list', {})) as unknown as { groups: unknown[] }[]
    expect(list[0].groups).toEqual([])
    const otherPage = (await as(other)('clients.get', { playerId: maya.playerId })) as unknown as {
      groups: { offeringId: string; title: string }[]
    }
    expect(sorted(otherPage.groups)).toEqual([{ offeringId: theirs.offering.id, title: 'Their Group' }])
  })
})
