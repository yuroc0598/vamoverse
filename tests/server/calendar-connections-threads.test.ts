import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { loadActor } from '@/server/modules/users/accounts'
import { unreadCount } from '@/server/modules/messaging/messages'
import { CALENDAR_FIXTURE_NOW, currentShape, seedCalendarFixture, seedCampEvent } from '../../scripts/calendar-fixture'
import { seedConnectionAndDirectThread, seedCampPaymentReminder, seedMayaAlexDirectThread, seedPendingConnectionRequest } from '../../scripts/seed-connections-threads'
import { seed } from '../../scripts/seed-data'
import { resetDb } from '../helpers/db'

const reminderIdFor = async (messageId: string) => {
  const [r] = await db.query<{ id: string }>(
    `SELECT pr.id FROM payment_reminders pr JOIN messages m ON m.subject_id = pr.registration_id
     WHERE m.id = $1 AND m.subject_type = 'registration' ORDER BY pr.sent_at DESC LIMIT 1`, [messageId])
  return r?.id ?? null
}
import { as } from '../helpers/run'

function fixtureEnv(options: { optIn?: boolean } = {}) {
  for (const key of ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'RESEND_API_KEY', 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM', 'ANTHROPIC_API_KEY', 'APNS_KEY_ID', 'APNS_PRIVATE_KEY']) delete process.env[key]
  vi.stubEnv('NODE_ENV', 'test')
  vi.stubEnv('PUSH_MODE', 'off')
  vi.stubEnv('LOG_SINK', 'off')
  vi.stubEnv('VAMO_FIXTURE_EGRESS', 'allowlisted-policy')
  vi.stubEnv('VAMO_FIXTURE_DISPOSABLE_DB', new URL(process.env.DATABASE_URL!).host)
  if (options.optIn !== false) vi.stubEnv('VAMO_FIXTURE_OPT_IN', 'self-play')
  vi.stubEnv('VAMO_FIXTURE_BUSINESS_NOW', CALENDAR_FIXTURE_NOW)
}

const count = async (sql: string, params: unknown[] = []) => (await db.query<{ n: number }>(sql, params))[0].n
const userIdOf = async (email: string) => (await db.query<{ id: string }>(`SELECT id FROM users WHERE lower(email) = $1`, [email]))[0].id

beforeEach(async () => {
  await resetDb()
  expect(await seed()).toBe(true)
}, 180_000)
afterEach(() => { vi.unstubAllEnvs() })

describe('connection request + Maya–Alex direct thread', () => {
  it('leaves Lee’s request to Alex pending, posts the both-direction thread with Maya last, and keeps the badge consistent, without changing the shape', async () => {
    fixtureEnv()
    expect(await seedCalendarFixture()).toBe(true)
    const [alex] = await db.query<{ id: string; userId: string }>(
      `SELECT pr.id AS id, u.id AS "userId" FROM providers pr JOIN users u ON u.id = pr.user_id WHERE lower(u.email) = 'alex@demo.vamoverse.app'`)
    const coachActor = (await loadActor(db, alex.userId))!
    const before = await currentShape(alex.id)

    const req = await seedPendingConnectionRequest()
    expect(req.posted).toBe(true)
    const [row] = await db.query<{ from: string; status: string }>(
      `SELECT u.email AS "from", r.status FROM connection_requests r JOIN users u ON u.id = r.from_user_id WHERE r.id = $1`, [req.requestId])
    expect(row).toMatchObject({ from: 'lee@demo.vamoverse.app', status: 'pending' })
    const alexActor = await loadActor(db, alex.userId)
    const requests = await as(alexActor)('connections.requests', {}) as { incoming: { requestId: string }[] }
    expect(requests.incoming.some((r) => r.requestId === req.requestId)).toBe(true)

    const direct = await seedMayaAlexDirectThread()
    expect(direct.posted).toBe(3)
    const [thread] = await db.query<{ kind: string; provider: string }>(
      `SELECT kind, provider_id AS provider FROM conversations WHERE id = $1`, [direct.threadId])
    expect(thread).toMatchObject({ kind: 'direct', provider: alex.id })
    const rows = await db.query<{ body: string; sender: string }>(
      `SELECT m.body, u.email AS sender FROM messages m JOIN users u ON u.id = m.sender_user_id WHERE m.conversation_id = $1 AND m.kind = 'text' ORDER BY m.created_at`, [direct.threadId])
    expect(rows.slice(-3).map((r) => [r.sender, r.body])).toEqual([
      ['maya@demo.vamoverse.app', expect.stringContaining('room for one more')],
      ['alex@demo.vamoverse.app', expect.stringContaining('one spot is left')],
      ['maya@demo.vamoverse.app', expect.stringContaining('see you then')],
    ])
    const senders = rows.map((r) => r.sender)
    expect(senders).toContain('maya@demo.vamoverse.app')
    expect(senders).toContain('alex@demo.vamoverse.app')
    expect(senders[senders.length - 1]).toBe('maya@demo.vamoverse.app')
    expect(direct.alexUnread).toBe(1)
    expect(await unreadCount(db, alex.userId)).toBeGreaterThanOrEqual(1)
    const accepted = await count(
      `SELECT count(*)::int AS n FROM connection_requests WHERE ((from_user_id = $1 AND to_user_id = $2) OR (from_user_id = $2 AND to_user_id = $1)) AND status = 'accepted'`,
      [await userIdOf('maya@demo.vamoverse.app'), alex.userId])
    expect(accepted).toBe(0)

    expect(await currentShape(alex.id)).toEqual(before)

    const req2 = await seedPendingConnectionRequest()
    expect(req2).toEqual({ requestId: req.requestId, posted: false })
    const direct2 = await seedMayaAlexDirectThread()
    expect(direct2.threadId).toBe(direct.threadId)
    expect(direct2.posted).toBe(0)
    expect(await count(`SELECT count(*)::int AS n FROM messages WHERE conversation_id = $1 AND kind = 'text'`, [direct.threadId])).toBe(rows.length)

    const remind = await seedCampEvent().then(() => seedCampPaymentReminder())
    expect(remind.reminded).toBe(true)
    const update = await db.query<{ created: Date }>(
      `SELECT created_at AS created FROM messages WHERE conversation_id = $1 AND kind = 'update' AND update_kind = 'payment_remind'`, [direct.threadId])
    expect(update.length).toBe(2)
    for (const row of update) expect(row.created.toISOString()).toBe(CALENDAR_FIXTURE_NOW)
    const events = await as(coachActor)('messages.threadEvents', { threadId: direct.threadId })
    expect(events.todayCount).toBe(1)
    expect(events.labels).toEqual(['payment reminder'])
    // 231/233: recap carries one child per today-visible update (all kinds),
    // matching todayCount/labels — 'payment reminder' is a recap label per the mock.
    // Same thread (rows scope by conversation_id); the 2 DB rows are the two
    // viewer sides of one remind event, the coach sees one.
    expect(events.recap).toEqual([{
      id: expect.any(String),
      kind: 'payment_remind',
      title: 'Payment',
      detail: 'You reminded Maya to pay $150 for Winter Break Camp.',
      date: 'Nov 30',
      action: { label: 'View payment', path: '/money' },
      secondAction: null,
      bookingId: null,
      // Build 70: registration focus id for Money (matches ledger ref).
      registrationId: remind.registrationId,
      // Build 72: invite card state (null except booking-subject invites).
      inviteState: null,
      inviteKind: null,
      // Leg-D(3): registration reminders resolve to their payment_reminders row.
      paymentId: await reminderIdFor(events.recap[0].id),
      personSpans: [
        { userId: expect.any(String), start: 0, length: 3, name: 'Alex' },
        { userId: expect.any(String), start: 13, length: 4, name: 'Maya' },
      ],
    }])

    const remind2 = await seedCampPaymentReminder()
    expect(remind2.registrationId).toBe(remind.registrationId)
    expect(remind2.reminded).toBe(false)
    expect(await count(`SELECT count(*)::int AS n FROM messages WHERE conversation_id = $1 AND kind = 'update' AND update_kind = 'payment_remind'`, [direct.threadId])).toBe(2)
    const events2 = await as(coachActor)('messages.threadEvents', { threadId: direct.threadId })
    expect(events2.todayCount).toBe(1)
  })

  it('refuses without the guard and writes no request or message', async () => {
    fixtureEnv()
    expect(await seedCalendarFixture()).toBe(true)
    const reqBefore = await count(`SELECT count(*)::int AS n FROM connection_requests`)
    const msgBefore = await count(`SELECT count(*)::int AS n FROM messages`)
    vi.unstubAllEnvs()
    fixtureEnv({ optIn: false })
    await expect(seedConnectionAndDirectThread()).rejects.toThrow(/refused, nothing written/)
    expect(await count(`SELECT count(*)::int AS n FROM connection_requests`)).toBe(reqBefore)
    expect(await count(`SELECT count(*)::int AS n FROM messages`)).toBe(msgBefore)
  })
})
