import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CHAT_UPDATE_ACTIONS, CHAT_UPDATE_KINDS } from '@/lib/format'
import { renderUpdate } from '@/server/modules/messaging/updates'
import { db, tx } from '@/server/db'
import { resetDb } from '../helpers/db'
import { inviteCode, makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import { CALENDAR_FIXTURE_NOW, seedJDThreadUpdates } from '../../scripts/calendar-fixture'
import { personSpans } from '@/server/modules/messaging/person-spans'
import { postSystemMessage } from '@/server/modules/messaging/system'
import { postPaymentRemindUpdate, postPaymentSentUpdate, postRefundUpdate } from '@/server/modules/bookings/booking-updates'

beforeEach(resetDb)

async function juniorWorld() {
  const coach = await makeProvider('Alex Rivera', { coaching: true })
  await verifySafety(coach)
  const dave = await makeUser('Dave Kim')
  const leo = (await as(dave)('family.addJunior', {
    displayName: 'Leo Kim', birthDate: `${new Date().getUTCFullYear() - 12}-03-01`, guardianConsent: true, level: { tier: 'green_ball' },
  })) as unknown as { id: string }
  return { coach, dave, leo }
}

async function threadOf(coach: { providerId: string }, dave: { userId: string }) {
  const [t] = await db.query<{ id: string }>(
    `SELECT id FROM conversations WHERE provider_id = $1 AND direct_user_id = $2 AND kind = 'direct'`, [coach.providerId, dave.userId])
  return t.id
}

function fixtureEnv() {
  vi.stubEnv('NODE_ENV', 'test')
  vi.stubEnv('PUSH_MODE', 'off')
  vi.stubEnv('LOG_SINK', 'off')
  vi.stubEnv('VAMO_FIXTURE_EGRESS', 'allowlisted-policy')
  vi.stubEnv('VAMO_FIXTURE_DISPOSABLE_DB', new URL(process.env.DATABASE_URL!).host)
  vi.stubEnv('VAMO_FIXTURE_OPT_IN', 'self-play')
  vi.stubEnv('VAMO_FIXTURE_BUSINESS_NOW', CALENDAR_FIXTURE_NOW)
}

describe('JD seed updates (lane clock)', () => {
  it('posts 4 move lines and backdates a pair for the date chip', async () => {
    fixtureEnv()
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    await verifySafety(coach)
    const dave = await makeUser('Dave Kim')
    await db.query(`UPDATE users SET email = 'dave@demo.vamoverse.app' WHERE id = $1`, [dave.userId])
    await as(dave)('family.addJunior', { displayName: 'Leo Kim', birthDate: `${new Date().getUTCFullYear() - 12}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } })
    await makeSeries(coach, { title: 'Junior Development (10–14)', kind: 'group', capacity: 8, audience: 'juniors' })
    const r = await seedJDThreadUpdates()
    expect(r.posted).toBe(8)
    const rows = await db.query<{ body: string; createdAt: Date }>(
      `SELECT body, created_at AS "createdAt" FROM messages WHERE conversation_id = $1 AND kind = 'update' AND update_kind = 'lesson_moved' ORDER BY created_at, id`, [r.threadId])
    expect(rows).toHaveLength(8)
    // First pair backdated a day (earlier-day run), second pair current.
    expect(rows[1].createdAt.getTime()).toBeLessThan(rows[2].createdAt.getTime() - 20 * 3_600_000)
    for (const row of rows) expect(row.body).toMatch(/moved .*’s .* from .* to .*\.?$/)
    // Each viewer sees one run of 4 (coach + others rows are separate).
    const seen = await as(coach)('messages.read', { threadId: r.threadId }) as unknown as { messages: Record<string, unknown>[] }
    expect(seen.messages.filter((m) => (m.update as { kind: string } | null)?.kind === 'lesson_moved')).toHaveLength(4)
    // Idempotent rerun.
    expect((await seedJDThreadUpdates()).posted).toBe(0)
  })
  it('skips cleanly without a JD offering (partial worlds)', async () => {
    fixtureEnv()
    expect(await seedJDThreadUpdates()).toMatchObject({ threadId: '', posted: 0 })
  })
  it('finds lane-clock-future sessions regardless of the real date', async () => {
    // Regression proof for the rc68-2 checker red: the seeder must gate on
    // the BUSINESS clock (2026-12-01), not SQL now(). This session sits Dec 5
    // (lane-future, wall-past): the old now() gate skips it, the fixed gate
    // posts. This only discriminates when the real date is past ~Dec 11.
    fixtureEnv()
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    await verifySafety(coach)
    const dave = await makeUser('Dave Kim')
    await db.query(`UPDATE users SET email = 'dave@demo.vamoverse.app' WHERE id = $1`, [dave.userId])
    await as(dave)('family.addJunior', { displayName: 'Leo Kim', birthDate: `${new Date().getUTCFullYear() - 12}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } })
    const { offering } = await makeSeries(coach, { title: 'Junior Development (10–14)', kind: 'group', capacity: 8, audience: 'juniors' })
    await db.query(`UPDATE sessions SET starts_at = '2026-12-05 16:00:00-08:00', ends_at = '2026-12-05 17:30:00-08:00' WHERE offering_id = $1`, [offering.id])
    const r = await seedJDThreadUpdates()
    expect(r.posted).toBe(8)
    const seen = await as(coach)('messages.read', { threadId: r.threadId }) as unknown as { messages: Record<string, unknown>[] }
    expect(seen.messages.filter((m) => (m.update as { kind: string } | null)?.kind === 'lesson_moved')).toHaveLength(4)
  })
})

describe('personSpans helper', () => {
  const dave = { userId: 'usr_dave', name: 'Dave Kim' }
  const alex = { userId: 'usr_alex', name: 'Alex Rivera' }
  it('marks names with UTF-16 offsets and You-words with the viewer', () => {
    const body = 'Dave booked a private lesson with Alex for Mon, Dec 14 at 6 PM.'
    expect(personSpans(body, [dave, alex], dave)).toMatchObject([
      { userId: 'usr_dave', start: 0, length: 4, name: 'Dave' },
      { userId: 'usr_alex', start: body.indexOf('Alex'), length: 4, name: 'Alex' },
    ])
    const you = 'You sent $35 · waiting for Alex.'
    expect(personSpans(you, [dave, alex], dave)).toMatchObject([
      { userId: 'usr_dave', start: 0, length: 3, name: 'Dave' },
      { userId: 'usr_alex', start: you.indexOf('Alex'), length: 4, name: 'Alex' },
    ])
  })
  it('marks the template-fixed they-link and omits ambiguous names', () => {
    const body = 'Dave says they sent $35 by Venmo.'
    expect(personSpans(body, [dave, alex], alex, [{ word: 'they', userId: 'usr_dave', name: 'Dave' }])).toMatchObject([
      { userId: 'usr_dave', start: 0, length: 4, name: 'Dave' },
      { userId: 'usr_dave', start: 10, length: 4, name: 'Dave' },
    ])
    const two = { userId: 'usr_dave2', name: 'Dave Stone' }
    const withAlex = 'Dave says they sent $35 by Venmo to Alex.'
    expect(personSpans(withAlex, [dave, two, alex], alex)).toMatchObject([
      { userId: 'usr_alex', start: withAlex.indexOf('Alex'), length: 4, name: 'Alex' },
    ])
  })
  it('keeps astral-plane names exact in UTF-16 units', () => {
    const leo = { userId: 'usr_leo', name: 'Leo🦁 Park' }
    const body = 'Leo🦁 booked a private lesson'
    const [span] = personSpans(body, [leo], dave)
    expect(span).toMatchObject({ userId: 'usr_leo', name: 'Leo🦁' })
    expect(body.slice(span.start, span.start + span.length)).toBe('Leo🦁')
  })
})

describe('sysline copy (v6 section 4)', () => {
  it('renders the final Venmo sentence with they + possessive session', () => {
    const out = renderUpdate('payment_sent', 'family', {
      family: 'Dave', item: 'Leo’s private lesson', amount: '$35', method: 'Venmo', coach: 'Alex',
    })
    expect(out.coach).toBe('Dave says they sent $35 by Venmo for Leo’s private lesson.')
  })
  it('posts guardian bookings possessive and self bookings bare, with the for-date', async () => {
    const { coach, dave, leo } = await juniorWorld()
    const { sessionIds: [sessionId] } = await makeSeries(coach, { kind: 'private', capacity: 1, audience: 'all' })
    const made = await as(dave)('bookings.create', { sessionId, playerIds: [leo.id], method: 'venmo' }) as unknown as { booking: { id: string } }
    await tx(async (t) => postSystemMessage(t, { kind: 'booked', bookingIds: [made.booking.id] }))
    const [row] = await db.query<{ body: string }>(
      `SELECT body FROM messages WHERE kind = 'system' AND system_kind = 'booked'`)
    expect(row.body).toMatch(/^Leo booked a private lesson with Alex for \w+, \w+ \d+ at .+$/)
    // Self-booked adult: bare noun.
    const maya = await makeUser('Maya Chen')
    const { sessionIds: [session2] } = await makeSeries(coach, { kind: 'private', capacity: 1, audience: 'all', startTime: '20:00' })
    const made2 = await as(maya)('bookings.create', { sessionId: session2, method: 'venmo' }) as unknown as { booking: { id: string } }
    await tx(async (t) => postSystemMessage(t, { kind: 'booked', bookingIds: [made2.booking.id] }))
    const rows = await db.query<{ body: string }>(
      `SELECT body FROM messages WHERE kind = 'system' AND system_kind = 'booked' ORDER BY created_at`)
    expect(rows[1].body).toMatch(/^Maya booked a private lesson with Alex for \w+, \w+ \d+ at .+$/)
  })
})

describe('sysline read surfaces', () => {
  it('serves identical canonical bodies to both viewers with spans + paymentId', async () => {
    const { coach, dave, leo } = await juniorWorld()
    const { sessionIds: [sessionId] } = await makeSeries(coach, { kind: 'private', capacity: 1, audience: 'all' })
    const made = await as(dave)('bookings.create', { sessionId, playerIds: [leo.id], method: 'venmo' }) as unknown as { booking: { id: string } }
    const [bk] = await db.query<{ id: string; providerId: string; playerId: string; playerName: string; bookedByUserId: string }>(`SELECT b.id, b.provider_id AS "providerId", b.player_id AS "playerId", b.player_name AS "playerName", b.booked_by_user_id AS "bookedByUserId" FROM bookings b WHERE b.id = $1`, [made.booking.id])
    const [srow] = await db.query<{ startsAt: Date; timezone: string }>(
      `SELECT s.starts_at AS "startsAt", o.timezone FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $1`, [sessionId])
    const session = { providerId: coach.providerId, providerName: 'Alex Rivera', kind: 'private' as const, title: 'Private lesson', startsAt: srow.startsAt, timezone: srow.timezone }
    await tx(async (t) => postSystemMessage(t, { kind: 'booked', bookingIds: [made.booking.id] }))
    await db.query(`INSERT INTO claim_checks (id, provider_id, booking_id, claim_cents, method, claimed_at, reason) VALUES ('clm_1', $1, $2, 3500, 'venmo', now(), 'sent')`, [coach.providerId, made.booking.id])
    await tx(async (t) => postPaymentSentUpdate(t, bk, session, 3500, 'venmo'))
    await as(dave)('clients.join', { code: await inviteCode(coach), playerId: leo.id })
    const threadId = await threadOf(coach, dave)
    const alexView = await as(coach)('messages.read', { threadId }) as unknown as { messages: Record<string, unknown>[] }
    const daveView = await as(dave)('messages.read', { threadId }) as unknown as { messages: Record<string, unknown>[] }
    // System rows are stored once: canonical bytes identical for both viewers
    // (checker leg b). Update rows split per audience by design.
    const alexSys = alexView.messages.filter((m) => m.system)
    const daveSys = daveView.messages.filter((m) => m.system)
    expect(JSON.stringify(daveSys)).toBe(JSON.stringify(alexSys))
    const sys = alexSys
    const upd = alexView.messages.filter((m) => (m.update as { kind: string } | null)?.kind === 'payment_sent')
    const daveUpd = daveView.messages.filter((m) => (m.update as { kind: string } | null)?.kind === 'payment_sent')
    expect(sys.length).toBe(1)
    expect(upd.length).toBe(1)
    expect((upd[0] as { body: string }).body).toBe('Dave says they sent $35 by Venmo for Leo’s private lesson.')
    expect((daveUpd[0] as { body: string }).body).toMatch(/^You sent \$35 · waiting for Alex\.$/)
    expect((upd[0].update as { paymentId: string }).paymentId).toBe('clm_1')
    expect(sys[0].personSpans).toBeDefined()
    expect(upd[0].personSpans).toBeDefined()
  })
  it('leaves paymentId null without a backing row and pins the frozen contract', async () => {
    const { coach, dave, leo } = await juniorWorld()
    const { sessionIds: [sessionId] } = await makeSeries(coach, { kind: 'private', capacity: 1, audience: 'all' })
    const made = await as(dave)('bookings.create', { sessionId, playerIds: [leo.id], method: 'venmo' }) as unknown as { booking: { id: string } }
    const [bk] = await db.query<{ id: string; providerId: string; playerId: string; playerName: string; bookedByUserId: string }>(`SELECT b.id, b.provider_id AS "providerId", b.player_id AS "playerId", b.player_name AS "playerName", b.booked_by_user_id AS "bookedByUserId" FROM bookings b WHERE b.id = $1`, [made.booking.id])
    const [srow] = await db.query<{ startsAt: Date; timezone: string }>(
      `SELECT s.starts_at AS "startsAt", o.timezone FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $1`, [sessionId])
    const session = { providerId: coach.providerId, providerName: 'Alex Rivera', kind: 'private' as const, title: 'Private lesson', startsAt: srow.startsAt, timezone: srow.timezone }
    await tx(async (t) => postPaymentSentUpdate(t, bk, session, 3500, 'venmo'))
    await tx(async (t) => postPaymentRemindUpdate(t, bk, session, 3500, 'r1', 'Dave'))
    await tx(async (t) => postRefundUpdate(t, bk, { providerId: coach.providerId, providerName: 'Alex Rivera', startsAt: new Date(), timezone: 'America/Los_Angeles' }, 3500, 'x'))
    await as(dave)('clients.join', { code: await inviteCode(coach), playerId: leo.id })
    const read = await as(coach)('messages.read', { threadId: (await threadOf(coach, dave)) }) as unknown as { messages: Record<string, unknown>[] }
    const updates = read.messages.filter((x) => x.update)
    expect(updates.length).toBeGreaterThan(0)
    for (const m of updates) {
      expect((m.update as { paymentId: string | null }).paymentId).toBeNull()
    }
    // Frozen contract: 15 kinds, labels/paths, no removed keys.
    expect(CHAT_UPDATE_KINDS).toHaveLength(15)
    expect(CHAT_UPDATE_ACTIONS.payment_sent).toMatchObject({ label: 'View payment', path: '/money' })
    expect(CHAT_UPDATE_ACTIONS.refund).toMatchObject({ label: 'View refund', path: '/money' })
    expect(CHAT_UPDATE_ACTIONS.booking_confirmed).toMatchObject({ label: 'View booking' })
    // Checker leg b: new keys are strictly additive (old clients ignore them).
    const oldMessageKeys = new Set(['id', 'sentVia', 'mentionsMe', 'mentionSpans', 'isAnnouncement', 'kind', 'body', 'createdAt', 'mine', 'fromCoach', 'senderName', 'senderUsername', 'senderPhotoUrl', 'system', 'update', 'senderShownAs', 'senderProfile'])
    const oldUpdateKeys = new Set(['kind', 'title', 'bookingId', 'action', 'secondAction'])
    for (const m of read.messages) {
      for (const k of Object.keys(m)) expect(oldMessageKeys.has(k) || k === 'personSpans' || k === 'location' || k === 'contact').toBe(true)
      const u = m.update as unknown as Record<string, unknown> | null
      if (u) for (const k of Object.keys(u)) expect(oldUpdateKeys.has(k) || k === 'paymentId' || k === 'registrationId' || k === 'inviteState' || k === 'inviteKind').toBe(true)
    }
  })
})
