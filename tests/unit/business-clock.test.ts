import { afterEach, describe, expect, it, vi } from 'vitest'
import { businessNow } from '@/server/business-clock'
import { todayIn } from '@/lib/time'

const OVERRIDE = '2026-12-01T00:25:00Z'

function fixture() {
  for (const key of ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'RESEND_API_KEY', 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM', 'ANTHROPIC_API_KEY', 'APNS_KEY_ID', 'APNS_PRIVATE_KEY']) vi.stubEnv(key, undefined)
  vi.stubEnv('NODE_ENV', 'test')
  vi.stubEnv('VAMO_FIXTURE_OPT_IN', 'self-play')
  vi.stubEnv('DATABASE_URL', 'postgres://localhost:54321/disposable')
  vi.stubEnv('VAMO_FIXTURE_DISPOSABLE_DB', 'localhost:54321')
  vi.stubEnv('VAMO_FIXTURE_EGRESS', 'allowlisted-policy')
  vi.stubEnv('PUSH_MODE', 'off')
  vi.stubEnv('LOG_SINK', 'off')
  vi.stubEnv('VAMO_FIXTURE_BUSINESS_NOW', OVERRIDE)
}

afterEach(() => vi.unstubAllEnvs())

describe('fixture business clock', () => {
  it('uses wall time when unset or running in production', () => {
    vi.stubEnv('VAMO_FIXTURE_BUSINESS_NOW', undefined)
    let before = Date.now()
    expect(businessNow().getTime()).toBeGreaterThanOrEqual(before)
    fixture()
    vi.stubEnv('NODE_ENV', 'production')
    before = Date.now()
    expect(businessNow().getTime()).toBeGreaterThanOrEqual(before)
  })

  it('pins business time without altering Date.now or leaking mutable Date instances', () => {
    fixture()
    const before = Date.now()
    const first = businessNow()
    expect(first.toISOString()).toBe('2026-12-01T00:25:00.000Z')
    expect(todayIn('America/Los_Angeles', first)).toBe('2026-11-30')
    expect(todayIn('UTC', first)).toBe('2026-12-01')
    first.setUTCFullYear(1999)
    expect(businessNow().toISOString()).toBe('2026-12-01T00:25:00.000Z')
    expect(Date.now()).toBeGreaterThanOrEqual(before)
  })

  it.each(['', '2026-02-31T00:25:00Z', '2026-12-01T00:25:00-08:00', '2026-12-01'])('rejects invalid fixture time %j', (value) => {
    fixture()
    vi.stubEnv('VAMO_FIXTURE_BUSINESS_NOW', value)
    expect(() => businessNow()).toThrow('must be an exact UTC ISO instant')
  })

  it.each([
    ['VAMO_FIXTURE_DISPOSABLE_DB', 'localhost:54322'],
    ['DATABASE_URL', 'postgres://remote.example.invalid:54321/disposable'],
    ['RESEND_API_KEY', 'not-a-real-key'],
    ['PUSH_MODE', 'apns'],
    ['NODE_ENV', undefined],
  ] as const)('refuses a misconfigured fixture (%s)', (key, value) => {
    fixture()
    vi.stubEnv(key, value)
    expect(() => businessNow()).toThrow('requires the isolated self-play fixture environment')
  })
})
