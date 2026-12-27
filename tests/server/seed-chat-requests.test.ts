import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { loadActor, type Actor } from '@/server/modules/users/accounts'
import {
  CHAT_REQUEST_PLAN, assertChatRequestsReport, chatRequestsPreflight, chatRequestsReport, seed, seedChatRequestsFixture,
} from '../../scripts/seed-data'
import { resetDb } from '../helpers/db'
import { as } from '../helpers/run'

const LEE = '+14155550106'
const MAYA = '+14155550103'
const ALEX = '+14155550101'
const DAVE = '+14155550105'

const idOf = async (phone: string) => (await db.query<{ id: string }>(`SELECT id FROM users WHERE phone = $1`, [phone]))[0].id
const actorOf = async (phone: string): Promise<Actor> => (await loadActor(db, await idOf(phone)))!
const one = async (text: string, params: unknown[] = []) => (await db.query<{ n: number }>(text, params))[0].n
const totals = async () => ({
  requests: await one(`SELECT count(*)::int AS n FROM connection_requests`),
  notifications: await one(`SELECT count(*)::int AS n FROM notifications`),
  limits: await one(`SELECT count(*)::int AS n FROM rate_limits`),
  connections: await one(`SELECT count(*)::int AS n FROM connections`),
  messages: await one(`SELECT count(*)::int AS n FROM messages`),
  devices: await one(`SELECT count(*)::int AS n FROM devices`),
  players: await one(`SELECT count(*)::int AS n FROM players`),
  users: await one(`SELECT count(*)::int AS n FROM users`),
  rated: await one(`SELECT count(*)::int AS n FROM players WHERE ntrp IS NOT NULL OR utr_singles IS NOT NULL OR utr_doubles IS NOT NULL OR wtn IS NOT NULL OR tier IS NOT NULL`),
  plays: await one(`SELECT count(*)::int AS n FROM users WHERE plays_tennis IS NOT NULL`),
})

const rails = () => {
  vi.stubEnv('CHAT_REQUESTS_FIXTURE_OPT_IN', 'disposable-owned-db')
  vi.stubEnv('PUSH_MODE', 'off')
  vi.stubEnv('LOG_SINK', 'off')
}

beforeEach(async () => {
  await resetDb()
  expect(await seed()).toBe(true)
}, 120_000)

afterEach(() => { vi.unstubAllEnvs() })

describe('chat requests audit fixture: preflight', () => {
  const ok = { PUSH_MODE: 'off', LOG_SINK: 'off', CHAT_REQUESTS_FIXTURE_OPT_IN: 'disposable-owned-db', DATABASE_URL: 'postgres://postgres@127.0.0.1:5432/postgres' }

  it('accepts exactly the owned fake-only rails and refuses each missing or unsafe one', () => {
    const env = (o: Record<string, string | undefined>) => o as NodeJS.ProcessEnv
    expect(chatRequestsPreflight(env(ok))).toEqual([])
    expect(chatRequestsPreflight(env({ ...ok, CHAT_REQUESTS_FIXTURE_OPT_IN: undefined }))).toEqual([expect.stringContaining('CHAT_REQUESTS_FIXTURE_OPT_IN')])
    expect(chatRequestsPreflight(env({ ...ok, PUSH_MODE: undefined }))).toEqual([expect.stringContaining('PUSH_MODE=off')])
    expect(chatRequestsPreflight(env({ ...ok, PUSH_MODE: 'log' }))).toEqual([expect.stringContaining('PUSH_MODE=off')])
    expect(chatRequestsPreflight(env({ ...ok, LOG_SINK: undefined }))).toEqual([expect.stringContaining('LOG_SINK=off')])
    expect(chatRequestsPreflight(env({ ...ok, DATABASE_URL: 'postgres://u@db.example.com/x' }))).toEqual([expect.stringContaining('loopback')])
    expect(chatRequestsPreflight(env({ ...ok, DATABASE_URL: undefined }))).toEqual([expect.stringContaining('loopback')])
    expect(chatRequestsPreflight(env({ ...ok, NODE_ENV: 'production' }))).toEqual([expect.stringContaining('dev payments')])
    for (const name of ['RESEND_API_KEY', 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM', 'APNS_KEY_ID', 'APNS_PRIVATE_KEY', 'APPLE_TEAM_ID', 'STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'STRIPE_PRO_PRICE_ID']) {
      expect(chatRequestsPreflight(env({ ...ok, [name]: 'x' })).some((f) => f.includes(name))).toBe(true)
    }
  })

  it('refuses with no write when an effective rail is wrong', async () => {
    const before = await totals()
    await expect(seedChatRequestsFixture()).rejects.toThrow(/CHAT_REQUESTS_FIXTURE_OPT_IN/)
    rails()
    vi.stubEnv('RESEND_API_KEY', 'x')
    await expect(seedChatRequestsFixture()).rejects.toThrow(/RESEND_API_KEY must not be set/)
    expect(await totals()).toEqual(before)
  })
})

describe('chat requests audit fixture: one exact invocation', () => {
  it('Lee answers the level step once, then Lee asks Alex and Maya asks Dave through the real command, with exact scoped deltas', async () => {
    rails()
    const before = await totals()
    const leeBefore = await db.query<Record<string, unknown>>(`SELECT plays_tennis, (SELECT ntrp FROM players WHERE user_id = u.id AND guardian_user_id IS NULL) AS ntrp FROM users u WHERE id = $1`, [await idOf(LEE)])
    expect(leeBefore[0]).toEqual({ plays_tennis: null, ntrp: null })
    expect((await actorOf(LEE)).needsRatingOrTier).toBe(true)
    await expect(as(await actorOf(LEE))('connections.request', { userId: await idOf(ALEX) })).rejects.toMatchObject({ details: { reason: 'level_required' } })
    expect(await totals()).toEqual(before)

    expect(await seedChatRequestsFixture()).toBe(true)

    const after = await totals()
    expect(after).toEqual({ ...before, requests: before.requests + 2, notifications: before.notifications + 2, limits: before.limits + 2, rated: before.rated + 1, plays: before.plays + 1 })
    const report = await chatRequestsReport()
    assertChatRequestsReport(report)
    expect(report.alex.incoming).toEqual([expect.objectContaining({ name: 'Lee Park', username: 'leepark', roleLabel: 'Player', city: 'Oakland', photoUrl: null, note: CHAT_REQUEST_PLAN[0].note })])
    expect(report.dave.incoming).toEqual([expect.objectContaining({ name: 'Maya Chen', username: 'mayachen', roleLabel: 'Player', city: 'Fremont', photoUrl: null, note: CHAT_REQUEST_PLAN[1].note })])
    expect(report.alex.outgoing).toEqual([])
    expect(report.dave.outgoing).toEqual([])
    expect(report.lee.outgoing).toHaveLength(1)
    expect(report.maya.outgoing).toHaveLength(1)
    expect(report.notifications.map((n) => [n.email, n.sms, n.push])).toEqual([['pending', 'pending', 'pending'], ['pending', 'pending', 'pending']])
    expect(report.notifications.map((n) => n.userId).sort()).toEqual([await idOf(ALEX), await idOf(DAVE)].sort())
    expect((await actorOf(LEE)).needsRatingOrTier).toBe(false)
    expect(await one(`SELECT count(*)::int AS n FROM players WHERE ntrp = 3 AND user_id = $1`, [await idOf(LEE)])).toBe(1)
  }, 60_000)

  it('changes only Lee’s own level, no other user, level or connection', async () => {
    rails()
    const snapshot = () => db.query(`SELECT u.id, u.plays_tennis, u.find_visibility, u.city, u.email, u.phone, p.id AS pid, p.utr_singles, p.utr_doubles, p.ntrp, p.wtn, p.tier FROM users u LEFT JOIN players p ON p.user_id = u.id ORDER BY u.id, p.id`)
    const before = (await snapshot()) as Record<string, unknown>[]
    const connectionsBefore = await db.query(`SELECT * FROM connections ORDER BY user_a, user_b`)
    await seedChatRequestsFixture()
    const after = (await snapshot()) as Record<string, unknown>[]
    const leeId = await idOf(LEE)
    expect(after).toHaveLength(before.length)
    before.forEach((row, i) => {
      if (row.id === leeId && row.pid) expect(after[i]).toEqual({ ...row, plays_tennis: true, ntrp: 3 })
      else if (row.id === leeId) expect(after[i]).toEqual({ ...row, plays_tennis: true })
      else expect(after[i]).toEqual(row)
    })
    expect(await db.query(`SELECT * FROM connections ORDER BY user_a, user_b`)).toEqual(connectionsBefore)
  }, 60_000)

  it('a second invocation is a no-op only on an exact read-back and writes nothing', async () => {
    rails()
    expect(await seedChatRequestsFixture()).toBe(true)
    const done = await totals()
    expect(await seedChatRequestsFixture()).toBe(false)
    expect(await totals()).toEqual(done)
  }, 60_000)
})

describe('chat requests audit fixture: refusal without repair or replay', () => {
  const refuses = async (pattern: RegExp) => {
    rails()
    const before = await totals()
    await expect(seedChatRequestsFixture()).rejects.toThrow(pattern)
    expect(await totals()).toEqual(before)
  }

  it('refuses when any connection request already exists', async () => {
    rails()
    await as(await actorOf(MAYA))('connections.request', { userId: await idOf(DAVE), note: 'Hello' })
    await refuses(/connection requests or their notifications exist|connection requests already exist/)
  })

  it('refuses a partial state: only Maya→Dave exists with the exact note, no replay or repair', async () => {
    rails()
    await as(await actorOf(MAYA))('connections.request', { userId: await idOf(DAVE), note: CHAT_REQUEST_PLAN[1].note })
    await refuses(/not exactly this fixture/)
    expect(await one(`SELECT count(*)::int AS n FROM connection_requests`)).toBe(1)
  })

  it('refuses when Lee’s level step is already answered', async () => {
    rails()
    await as(await actorOf(LEE))('account.setLevel', { playsTennis: true, level: { ntrp: 3 } })
    await refuses(/original unanswered state/)
  })

  it('refuses when a block, a connection, a device, a limit counter or a stale notification exists', async () => {
    const lee = await idOf(LEE), alex = await idOf(ALEX), maya = await idOf(MAYA), dave = await idOf(DAVE)
    rails()
    await db.query(`INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)`, [alex, lee])
    await refuses(/a block involves these people/)
    await db.query(`DELETE FROM user_blocks`)
    await db.query(`INSERT INTO connections (user_a, user_b, source) VALUES ($1, $2, 'request')`, lee < alex ? [lee, alex] : [alex, lee])
    await refuses(/already connected/)
    await db.query(`DELETE FROM connections WHERE source = 'request'`)
    await db.query(`INSERT INTO devices (id, user_id, platform, token, environment) VALUES ('dev_fx', $1, 'ios', $2, 'sandbox')`, [dave, 'c'.repeat(64)])
    await refuses(/a registered device exists/)
    await db.query(`DELETE FROM devices`)
    await db.query(`INSERT INTO rate_limits (key, window_start, count) VALUES ($1, now(), 1)`, [`connections.request:${maya}`])
    await refuses(/limit counter already exists/)
    await db.query(`DELETE FROM rate_limits WHERE key LIKE 'connections.request:%'`)
    await db.query(`INSERT INTO notifications (id, user_id, kind, title, body, dedupe_key, email_status, sms_status, push_status) VALUES ('ntf_fx', $1, 'connection.request', 't', 'b', 'k', 'pending', 'pending', 'pending')`, [alex])
    await refuses(/notifications exist/)
  })

  it('refuses when a person cannot see the other or does not clear the generic gate', async () => {
    const alex = await idOf(ALEX), maya = await idOf(MAYA)
    await db.query(`UPDATE users SET find_visibility = 'none' WHERE id = $1`, [alex])
    await refuses(/cannot see Alex Rivera/)
    await db.query(`UPDATE users SET find_visibility = 'everyone' WHERE id = $1`, [alex])
    await db.query(`UPDATE users SET phone_verified_at = NULL WHERE id = $1`, [maya])
    await refuses(/not an onboarded adult with a verified phone/)
  })

  it('refuses when the level step changes anything beyond Lee’s own level', async () => {
    rails()
    const alex = await idOf(ALEX)
    await db.query(`CREATE FUNCTION touch_alex() RETURNS trigger AS $$ BEGIN UPDATE users SET city = 'Elsewhere' WHERE id = '${alex}'; RETURN NEW; END $$ LANGUAGE plpgsql`)
    await db.query(`CREATE TRIGGER touch_alex_t AFTER UPDATE ON players FOR EACH ROW EXECUTE FUNCTION touch_alex()`)
    await expect(seedChatRequestsFixture()).rejects.toThrow(/changed more than Lee’s own level/)
    expect(await one(`SELECT count(*)::int AS n FROM connection_requests`)).toBe(0)
    await db.query(`DROP TRIGGER IF EXISTS touch_alex_t ON players`)
    await db.query(`DROP FUNCTION IF EXISTS touch_alex()`)
  }, 60_000)

  it('refuses two requests that exist with a different note as not exactly this fixture', async () => {
    rails()
    await as(await actorOf(LEE))('account.setLevel', { playsTennis: true, level: { ntrp: 3 } })
    await as(await actorOf(LEE))('connections.request', { userId: await idOf(ALEX), note: CHAT_REQUEST_PLAN[0].note })
    await as(await actorOf(MAYA))('connections.request', { userId: await idOf(DAVE), note: 'A different note' })
    const before = await totals()
    await expect(seedChatRequestsFixture()).rejects.toThrow(/not exactly this fixture/)
    expect(await totals()).toEqual(before)
  }, 60_000)

  it('a complete state is only a no-op when it reads back exactly', async () => {
    rails()
    await seedChatRequestsFixture()
    await db.query(`UPDATE notifications SET push_status = 'skipped' WHERE kind = 'connection.request' AND user_id = $1`, [await idOf(ALEX)])
    await expect(seedChatRequestsFixture()).rejects.toThrow(/do not read back exactly/)
  }, 60_000)

  it('refuses when one of the requests was declined, as not exactly this fixture', async () => {
    rails()
    await as(await actorOf(LEE))('account.setLevel', { playsTennis: true, level: { ntrp: 3 } })
    const lee = await as(await actorOf(LEE))('connections.request', { userId: await idOf(ALEX), note: CHAT_REQUEST_PLAN[0].note })
    await as(await actorOf(MAYA))('connections.request', { userId: await idOf(DAVE), note: CHAT_REQUEST_PLAN[1].note })
    const maya = (await as(await actorOf(DAVE))('connections.requests', {})).incoming[0].requestId
    await as(await actorOf(DAVE))('connections.decline', { requestId: maya })
    expect(lee.state).toBe('sent')
    const before = await totals()
    await expect(seedChatRequestsFixture()).rejects.toThrow(/not exactly this fixture/)
    expect(await totals()).toEqual(before)
  }, 60_000)

  it('refuses when another person does not clear the generic command gate', async () => {
    rails()
    await db.query(`UPDATE players SET ntrp = NULL, utr_singles = NULL, utr_doubles = NULL, wtn = NULL, tier = NULL WHERE user_id = $1 AND guardian_user_id IS NULL`, [await idOf(MAYA)])
    await db.query(`UPDATE users SET plays_tennis = NULL WHERE id = $1`, [await idOf(MAYA)])
    await refuses(/Maya Chen does not clear the generic command gate/)
  })

  it('stops when a request does not read back exactly, even though the product accepted it', async () => {
    rails()
    await db.query(`CREATE FUNCTION skip_push() RETURNS trigger AS $$ BEGIN IF NEW.kind = 'connection.request' THEN NEW.push_status = 'skipped'; END IF; RETURN NEW; END $$ LANGUAGE plpgsql`)
    await db.query(`CREATE TRIGGER skip_push_t BEFORE INSERT ON notifications FOR EACH ROW EXECUTE FUNCTION skip_push()`)
    await expect(seedChatRequestsFixture()).rejects.toThrow(/do not read back exactly/)
    await db.query(`DROP TRIGGER skip_push_t ON notifications`)
    await db.query(`DROP FUNCTION IF EXISTS skip_push()`)
    const written = await totals()
    await expect(seedChatRequestsFixture()).rejects.toThrow(/not exactly this fixture|read back exactly/)
    expect(await totals()).toEqual(written)
  }, 60_000)

  it('stops when the second request fails after the first, and the next run refuses without repair', async () => {
    rails()
    const maya = await idOf(MAYA)
    await db.query(`CREATE FUNCTION block_maya() RETURNS trigger AS $$ BEGIN IF NEW.from_user_id = '${maya}' THEN RAISE EXCEPTION 'stop'; END IF; RETURN NEW; END $$ LANGUAGE plpgsql`)
    await db.query(`CREATE TRIGGER block_maya_t BEFORE INSERT ON connection_requests FOR EACH ROW EXECUTE FUNCTION block_maya()`)
    await expect(seedChatRequestsFixture()).rejects.toThrow()
    expect(await one(`SELECT count(*)::int AS n FROM connection_requests`)).toBe(1)
    await db.query(`DROP TRIGGER block_maya_t ON connection_requests`)
    await db.query(`DROP FUNCTION IF EXISTS block_maya()`)
    const partial = await totals()
    await expect(seedChatRequestsFixture()).rejects.toThrow(/not exactly this fixture/)
    expect(await totals()).toEqual(partial)
  }, 60_000)

  it('the read-back refuses any extra or different projected row', async () => {
    rails()
    await seedChatRequestsFixture()
    const report = await chatRequestsReport()
    const tamper = (f: (r: typeof report) => void) => { const copy = structuredClone(report); f(copy); return () => assertChatRequestsReport(copy) }
    expect(tamper((r) => { r.alex.incoming[0].note = 'other' })).toThrow(/Nothing is repaired or replayed/)
    expect(tamper((r) => { r.dave.incoming.push(r.dave.incoming[0]) })).toThrow(/inbox counts/)
    expect(tamper((r) => { r.maya.outgoing = [] })).toThrow(/outgoing row/)
    expect(tamper((r) => { r.notifications[0].push = 'skipped' })).toThrow(/notification/)
    expect(tamper((r) => { r.limits[0].count = 2 })).toThrow(/rate limit/)
    expect(tamper((r) => { r.devices = 1 })).toThrow(/devices/)
    expect(tamper((r) => { r.alex.incoming[0].photoUrl = '/api/photos/x' })).toThrow(/projected row/)
    expect(tamper((r) => { r.requests[0].status = 'accepted' })).toThrow(/request /)
    expect(tamper((r) => { r.levels[r.people.lee.userId].ntrp = 4 })).toThrow(/level/)
  }, 60_000)
})
