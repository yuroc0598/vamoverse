import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { as } from '../helpers/run'
import { makeProvider, makeUser } from '../helpers/factories'
import type { ProviderActor } from '@/server/commands/define'
import type { Actor } from '@/server/modules/users/accounts'

beforeEach(resetDb)
afterEach(() => { vi.unstubAllEnvs() })

function fixtureEnv(now: string) {
  vi.stubEnv('NODE_ENV', 'test')
  vi.stubEnv('PUSH_MODE', 'off')
  vi.stubEnv('LOG_SINK', 'off')
  vi.stubEnv('VAMO_FIXTURE_EGRESS', 'allowlisted-policy')
  vi.stubEnv('VAMO_FIXTURE_DISPOSABLE_DB', new URL(process.env.DATABASE_URL!).host)
  vi.stubEnv('VAMO_FIXTURE_OPT_IN', 'self-play')
  vi.stubEnv('VAMO_FIXTURE_BUSINESS_NOW', now)
}

async function pair() {
  const coach = await makeProvider('Alex Rivera')
  await db.query(`UPDATE providers SET timezone = 'America/Los_Angeles' WHERE id = $1`, [coach.providerId])
  const family = await makeUser('Maya Chen')
  const { requestId } = await as(family)('connections.request', { userId: coach.userId, note: 'Hi' })
  await as(coach)('connections.accept', { requestId })
  return { coach, family }
}

async function bookDecemberJuly(coach: ProviderActor, family: Actor, startDate: string, startTime: string, expectIso: string) {
  const created = await as(coach)('offerings.create', { kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000,
    methods: ['cash'], audience: 'adults', startDate, startTime, durationMinutes: 60, holidays: 'keep' } as never)
  const offeringId = (created.offering as { id: string }).id
  const [session] = await db.query<{ id: string; startsAt: Date }>(
    `SELECT id, starts_at AS "startsAt" FROM sessions WHERE offering_id = $1`, [offeringId])
  expect(new Date(session.startsAt).toISOString()).toBe(expectIso)
  const threadId = (await as(family)('messages.start', { providerId: coach.providerId })).threadId
  const made = await as(family)('bookings.create', { sessionId: session.id, method: 'cash' }) as unknown as { booking: { id: string } }
  await db.query(`UPDATE messages SET created_at = $2 WHERE subject_id = $1`, [made.booking.id, new Date(process.env.VAMO_FIXTURE_BUSINESS_NOW!)])
  const bodies = await db.query<{ audience: string; body: string }>(
    `SELECT audience, body FROM messages WHERE update_kind = 'booking_confirmed' AND subject_id = $1 ORDER BY audience`, [made.booking.id])
  expect(bodies).toHaveLength(2)
  for (const b of bodies) {
    expect(b.body).toMatch(/at 6 PM/)
    expect(b.body).not.toMatch(/at 5 PM/)
  }
  const events = await as(family)('messages.threadEvents', { threadId }) as unknown as {
    todayCount: number; labels: string[]; recap: { detail: string }[] }
  expect(events.todayCount).toBeGreaterThanOrEqual(1)
  expect(events.labels).toEqual(events.labels.map(() => 'lesson booked'))
  for (const r of events.recap) expect(r.detail).toMatch(/6 PM/)
  return bodies
}

describe('PST/PDT hour insurance (Dec + Jul bookings)', () => {
  it('a December (PST) 6 PM booking prints 6 PM in both stored bodies and recap rows', async () => {
    const { coach, family } = await pair()
    fixtureEnv('2026-12-01T00:25:00Z')
    const bodies = await bookDecemberJuly(coach, family, '2026-12-07', '18:00', '2026-12-08T02:00:00.000Z')
    expect(bodies.find((b) => b.audience === 'others')!.body).toMatch(/You booked a private lesson with Alex for \w+, Dec 7 at 6 PM\./)
  })

  it('a July (PDT) 6 PM booking prints 6 PM in both stored bodies and recap rows', async () => {
    const { coach, family } = await pair()
    fixtureEnv('2027-07-01T00:25:00Z')
    const bodies = await bookDecemberJuly(coach, family, '2027-07-07', '18:00', '2027-07-08T01:00:00.000Z')
    expect(bodies.find((b) => b.audience === 'others')!.body).toMatch(/You booked a private lesson with Alex for \w+, Jul 7 at 6 PM\./)
  })
})
