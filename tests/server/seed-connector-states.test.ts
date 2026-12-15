import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { loadActor } from '@/server/modules/users/accounts'
import { CALENDAR_FIXTURE_NOW, campWindowDays, seedRichStates } from '../../scripts/calendar-fixture'
import { seedConnectorClients, seedConnectorStates } from '../../scripts/seed-connector'
import { seed } from '../../scripts/seed-data'
import { resetDb } from '../helpers/db'
import { as } from '../helpers/run'

function fixtureEnv() {
  for (const key of ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'RESEND_API_KEY', 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM']) delete process.env[key]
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

const grantsOf = (userId: string) => db.query<{ client: string; name: string; scopes: string[]; created: Date; used: Date | null }>(
  `SELECT client_id AS client, client_name AS name, scopes, created_at AS created, last_used_at AS used
   FROM assistant_grants WHERE user_id = $1 AND revoked_at IS NULL ORDER BY client_id`, [userId])

const userIdOf = async (email: string) =>
  (await db.query<{ id: string }>(`SELECT id FROM users WHERE lower(email) = $1`, [email]))[0].id

describe('seeded connector states', () => {
  it('Alex holds the mock Claude + ChatGPT grants, everyone else is empty, and a rerun writes nothing', async () => {
    fixtureEnv()
    await seedRichStates({ avoidDays: campWindowDays() })
    const out = await seedConnectorStates()
    expect(out.alex.sort()).toEqual(['chatgpt', 'claude'])

    const alex = userIdOf('alex@demo.vamoverse.app')
    const grants = await grantsOf(await alex)
    expect(grants.map((g) => [g.client, g.name, [...g.scopes].sort()])).toEqual([
      ['chatgpt', 'ChatGPT', ['read']],
      ['claude', 'Claude', ['read', 'write']],
    ])
    expect(grants[0].created.toISOString().slice(0, 10)).toBe('2026-11-28')
    expect(grants[0].used!.toISOString()).toBe('2026-12-09T03:40:00.000Z')
    expect(grants[1].created.toISOString().slice(0, 10)).toBe('2026-12-03')
    expect(new Date(grants[1].used!.toISOString()).toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' })).toBe(
      new Date().toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' }))

    for (const email of ['maya@demo.vamoverse.app', 'dave@demo.vamoverse.app', 'sam@demo.vamoverse.app']) {
      expect(await grantsOf(await userIdOf(email))).toEqual([])
    }

    // Maya→Alex agent-sent message.
    const maya = (await loadActor(db, await userIdOf('maya@demo.vamoverse.app')))!
    const [msg] = await db.query<{ via: string | null }>(
      `SELECT sent_via AS via FROM messages WHERE sender_user_id = $1 AND sent_via LIKE 'mcp:%' LIMIT 1`, [maya.userId])
    expect(msg?.via).toBe('mcp:Claude')
    expect(out.mayaMessageId).toBeTruthy()

    // connect.list serves the C3 page with the flag on.
    vi.stubEnv('VAMO_CONNECTOR', '1')
    const list = await as(await loadActor(db, await alex))('connect.list', {}) as unknown as {
      grants: { clientId: string; scopes: string[] }[]
    }
    expect(list.grants.map((g) => [g.clientId, [...g.scopes].sort()])).toEqual([
      ['chatgpt', ['read']],
      ['claude', ['read', 'write']],
    ])
    vi.unstubAllEnvs()
    fixtureEnv()

    // Rerun writes nothing.
    const snap = async () => {
      const [g] = await db.query<{ h: string | null }>(
        `SELECT md5(string_agg(t::text, '|' ORDER BY t::text)) AS h FROM assistant_grants t`)
      const [c] = await db.query<{ h: string | null }>(
        `SELECT md5(string_agg(t::text, '|' ORDER BY t::text)) AS h FROM "oauthClient" t`)
      const [m] = await db.query<{ h: string | null }>(
        `SELECT md5(string_agg(t::text, '|' ORDER BY t::text)) AS h FROM messages t`)
      return `${g.h}|${c.h}|${m.h}`
    }
    const before = await snap()
    await seedConnectorStates()
    expect(await snap()).toBe(before)
  }, 240_000)
})
