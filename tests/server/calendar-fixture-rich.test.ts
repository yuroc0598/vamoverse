import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { CALENDAR_FIXTURE_NOW, campWindowDays, seedClinicThreadBackAndForth, seedRichStates } from '../../scripts/calendar-fixture'
import { seed } from '../../scripts/seed-data'
import { resetDb } from '../helpers/db'

function fixtureEnv() {
  for (const key of ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'RESEND_API_KEY', 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM', 'ANTHROPIC_API_KEY', 'APNS_KEY_ID', 'APNS_PRIVATE_KEY']) vi.stubEnv(key, '')
  vi.stubEnv('NODE_ENV', 'test')
  vi.stubEnv('PUSH_MODE', 'off')
  vi.stubEnv('LOG_SINK', 'off')
  vi.stubEnv('VAMO_FIXTURE_EGRESS', 'allowlisted-policy')
  vi.stubEnv('VAMO_FIXTURE_DISPOSABLE_DB', new URL(process.env.DATABASE_URL!).host)
  vi.stubEnv('VAMO_FIXTURE_OPT_IN', 'self-play')
  vi.stubEnv('VAMO_FIXTURE_BUSINESS_NOW', CALENDAR_FIXTURE_NOW)
}

beforeEach(async () => {
  await resetDb()
  expect(await seed()).toBe(true)
}, 180_000)
afterEach(() => { vi.unstubAllEnvs() })

describe('seedRichStates composes the world and the clinic thread', () => {
  it('builds the world once, posts 3 thread messages, and is idempotent', async () => {
    fixtureEnv()
    const first = await seedRichStates({ avoidDays: campWindowDays() })
    expect(first.posted).toBe(3)
    const second = await seedRichStates({ avoidDays: campWindowDays() })
    expect(second.threadId).toBe(first.threadId)
    expect(second.posted).toBe(0)
    const bodies = (await db.query<{ body: string }>(`SELECT body FROM messages WHERE conversation_id = $1 ORDER BY created_at`, [first.threadId])).map((m) => m.body)
    expect(bodies.slice(-3)).toEqual([
      "Is Wednesday's clinic still on? Can we start with serves?",
      'Yes, see you Wednesday at 6. We will start with serves, then doubles patterns.',
      'I will be there too. Happy to start with serves.',
    ])
    expect(await seedClinicThreadBackAndForth().then((r) => r.posted)).toBe(0)
  })
})
