import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetDb } from '../helpers/db'
import { makeProvider, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'
import { fixtureCaps } from '@/server/fixture-caps'

beforeEach(resetDb)

afterEach(() => {
  vi.unstubAllEnvs()
  delete process.env.VAMO_CONNECTOR
  delete process.env.VAMO_EVENT_DETAILS
  delete process.env.VAMO_PRIVACY
  delete process.env.VAMO_REPORT_V3
  delete process.env.VAMO_FIXTURE_CAPS_OVERRIDE
})

describe('app.capabilities', () => {
  it('defaults all ON, exact shape', async () => {
    const coach = await makeProvider('Alex Rivera')
    const res = await as(coach)('app.capabilities', {}) as unknown as Record<string, unknown>
    expect(res).toEqual({ connector: true, eventDetails: true, privacy: true, reportV3: true })
  })

  it('privacy kill switch with VAMO_PRIVACY=0', async () => {
    process.env.VAMO_PRIVACY = '0'
    const coach = await makeProvider('Alex Rivera')
    const res = await as(coach)('app.capabilities', {}) as unknown as Record<string, unknown>
    expect(res).toEqual({ connector: true, eventDetails: true, privacy: false, reportV3: true })
  })

  it('kills each flag with =0', async () => {
    process.env.VAMO_CONNECTOR = '0'
    process.env.VAMO_EVENT_DETAILS = '0'
    process.env.VAMO_PRIVACY = '0'
    process.env.VAMO_REPORT_V3 = '0'
    const coach = await makeProvider('Alex Rivera')
    expect(await as(coach)('app.capabilities', {})).toEqual({ connector: false, eventDetails: false, privacy: false, reportV3: false })
  })

  it('reflects env flags ON', async () => {
    process.env.VAMO_CONNECTOR = '1'
    process.env.VAMO_EVENT_DETAILS = '1'
    process.env.VAMO_PRIVACY = '1'
    const coach = await makeProvider('Alex Rivera')
    expect(await as(coach)('app.capabilities', {})).toEqual({ connector: true, eventDetails: true, privacy: true, reportV3: true })
  })

  it('serves every role (coach, family, player)', async () => {
    process.env.VAMO_EVENT_DETAILS = '1'
    const coach = await makeProvider('Alex Rivera')
    const dave = await makeUser('Dave Kim')
    const maya = await makeUser('Maya Chen')
    for (const u of [coach, dave, maya]) {
      expect(await as(u)('app.capabilities', {})).toEqual({ connector: true, eventDetails: true, privacy: true, reportV3: true })
    }
  })

  it('fixture override takes precedence over env', async () => {
    vi.stubEnv('PUSH_MODE', 'off')
    vi.stubEnv('LOG_SINK', 'off')
    vi.stubEnv('VAMO_FIXTURE_EGRESS', 'allowlisted-policy')
    vi.stubEnv('VAMO_FIXTURE_DISPOSABLE_DB', new URL(process.env.DATABASE_URL!).host)
    vi.stubEnv('VAMO_FIXTURE_OPT_IN', 'self-play')
    process.env.VAMO_CONNECTOR = '1'
    process.env.VAMO_EVENT_DETAILS = '1'
    process.env.VAMO_FIXTURE_CAPS_OVERRIDE = 'connector=0'
    expect(fixtureCaps()).toEqual({ connector: false })
    const coach = await makeProvider('Alex Rivera')
    expect(await as(coach)('app.capabilities', {})).toEqual({ connector: false, eventDetails: true, privacy: true, reportV3: true })
  })

  it('rejects a malformed fixture override', () => {
    vi.stubEnv('PUSH_MODE', 'off')
    vi.stubEnv('LOG_SINK', 'off')
    vi.stubEnv('VAMO_FIXTURE_EGRESS', 'allowlisted-policy')
    vi.stubEnv('VAMO_FIXTURE_DISPOSABLE_DB', new URL(process.env.DATABASE_URL!).host)
    vi.stubEnv('VAMO_FIXTURE_OPT_IN', 'self-play')
    process.env.VAMO_FIXTURE_CAPS_OVERRIDE = 'connector=yes'
    expect(() => fixtureCaps()).toThrow(/must be/)
  })
})
