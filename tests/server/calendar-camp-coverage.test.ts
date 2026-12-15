import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { seed } from '../../scripts/seed-data'
import { campWindowDays, seedCalendarFixture, seedCampDayPlan, seedClinicAnnouncements, seedCoachMovedLesson, seedConnectionInvites, seedFreshAccounts, seedSamHitting90, seedJuniorCampInvite, seedMayaCardioDue, seedMayaPrivateOffer, seedSamPackAndPhoto, seedSamPastHitting, seedMayaSecondCardioDue, seedSamBooksAlexPrivate, seedLeoPrivateRescheduleSlots, seedRichStates, seedSummerCampThread, seedWinterJuniorCamp } from '../../scripts/calendar-fixture'
import { resetDb } from '../helpers/db'

function env() {
  vi.stubEnv('NODE_ENV', 'test')
  vi.stubEnv('PUSH_MODE', 'off')
  vi.stubEnv('LOG_SINK', 'off')
  vi.stubEnv('VAMO_FIXTURE_EGRESS', 'allowlisted-policy')
  vi.stubEnv('VAMO_FIXTURE_DISPOSABLE_DB', new URL(process.env.DATABASE_URL!).host)
  vi.stubEnv('VAMO_FIXTURE_OPT_IN', 'self-play')
  vi.stubEnv('VAMO_FIXTURE_BUSINESS_NOW', '2026-12-01T00:25:00Z')
}

async function snapshot() {
  const out: Record<string, string | null> = {}
  const tables = await db.query<{ t: string }>(`SELECT table_name AS t FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' AND table_name <> 'schema_migrations'`)
  for (const { t } of tables) out[t] = (await db.query<{ h: string | null }>(`SELECT md5(string_agg(x::text, '|' ORDER BY x::text)) AS h FROM "${t}" x`))[0].h
  return out
}

beforeEach(async () => {
  await resetDb()
  expect(await seed()).toBe(true)
}, 180_000)
afterEach(() => { vi.unstubAllEnvs() })

describe('camp coverage fixtures (build #10, frames 180/196/197/203-206)', () => {
  it('seeds Winter Junior Camp: 8 campers, Ava paid, Dave $450 due order Dec 14, Dec 22 Rain-cancelled', async () => {
    env()
    expect(await seedCalendarFixture()).toBe(true)
    const { eventId, orderId } = await seedWinterJuniorCamp()
    const [row] = await db.query<{ title: string; status: string; listed: boolean; kind: string; audience: string; capacity: number }>(
      `SELECT title, status, listed, kind, audience, capacity FROM events WHERE id = $1`, [eventId])
    expect(row).toMatchObject({ title: 'Winter Junior Camp', status: 'published', listed: true, kind: 'camp', audience: 'juniors', capacity: 20 })
    const days = await db.query<{ date: string; status: string; reason: string | null }>(
      `SELECT date::text AS date, status, cancel_reason AS reason FROM event_days WHERE event_id = $1 ORDER BY date`, [eventId])
    expect(days).toEqual([
      { date: '2026-12-21', status: 'scheduled', reason: null },
      { date: '2026-12-22', status: 'cancelled', reason: 'Rain' },
      { date: '2026-12-23', status: 'scheduled', reason: null },
    ])
    const regs = await db.query<{ name: string; ps: string }>(
      `SELECT p.display_name AS name, r.payment_status AS ps FROM event_registrations r JOIN players p ON p.id = r.player_id WHERE r.event_id = $1 AND r.status <> 'cancelled' ORDER BY name`, [eventId])
    expect(regs.map((r) => r.name)).toEqual(['Ava Patel', 'Ben Ito', 'Chloe Wu', 'Leo Kim', 'Max Cole', 'Mia Lopez', 'Noah Kim', 'Ryan Cole'])
    expect(regs.find((r) => r.name === 'Ava Patel')!.ps).toMatch(/paid/)
    for (const r of regs.filter((x) => x.name !== 'Ava Patel')) expect(r.ps).not.toMatch(/paid/)
    const [order] = await db.query<{ created: string; total: number }>(
      `SELECT o.created_at::text AS created, sum(op.price_cents)::int AS total FROM orders o JOIN event_registrations r ON r.order_id = o.id JOIN event_options op ON op.id = r.option_id WHERE o.id = $1 GROUP BY o.created_at`, [orderId])
    expect(order.created).toMatch(/^2026-12-14/)
    expect(order.total).toBe(45000)
    const settled = await snapshot()
    await seedWinterJuniorCamp()
    expect(await snapshot()).toEqual(settled)
  }, 300_000)

  it('seeds a pending held signup for Leo on Junior Camp Dec 28-30', async () => {
    env()
    expect(await seedCalendarFixture()).toBe(true)
    const { registrationId } = await seedJuniorCampInvite()
    const [reg] = await db.query<{ status: string; ps: string; title: string }>(
      `SELECT r.status, r.payment_status AS ps, e.title FROM event_registrations r JOIN events e ON e.id = r.event_id WHERE r.id = $1`, [registrationId])
    expect(reg).toMatchObject({ status: 'held', title: 'Junior Camp' })
    expect(reg.ps).not.toMatch(/paid/)
    // Renewal: expire the hold, rerun, and the invite comes back held with a far-out expiry.
    await db.query(`UPDATE event_registrations SET status = 'expired', hold_expires_at = NULL WHERE id = $1`, [registrationId])
    const renewed = await seedJuniorCampInvite()
    expect(renewed.registrationId).toBe(registrationId)
    const [back] = await db.query<{ status: string; far: boolean }>(
      `SELECT status, (hold_expires_at > now() + interval '7 days') AS far FROM event_registrations WHERE id = $1`, [registrationId])
    expect(back).toMatchObject({ status: 'held', far: true })
    const lines = await db.query<{ body: string; kind: string; updateKind: string | null; title: string | null }>(
      `SELECT m.body, m.kind, m.update_kind AS "updateKind", m.title FROM messages m JOIN conversations c ON c.id = m.conversation_id
       JOIN conversation_members m1 ON m1.conversation_id = c.id JOIN users u1 ON u1.id = m1.user_id
       JOIN conversation_members m2 ON m2.conversation_id = c.id JOIN users u2 ON u2.id = m2.user_id
       WHERE c.kind = 'direct' AND u1.email = 'dave@demo.vamoverse.app' AND u2.email = 'alex@demo.vamoverse.app'
         AND m.update_kind = 'invite' AND m.subject_type = 'registration' AND m.subject_id = $1`, [renewed.registrationId])
    expect(lines.map((x) => x.body).sort()).toEqual([
      'Alex invited you to Junior Camp for Leo.',
      'You invited Dave to Junior Camp for Leo.',
    ])
    const settled = await snapshot()
    await seedJuniorCampInvite()
    expect(await snapshot()).toEqual(settled)
  }, 300_000)

  it('gives Sam a 5-session $275 pack and a profile photo', async () => {
    env()
    expect(await seedCalendarFixture()).toBe(true)
    const { packageId, photoUrl } = await seedSamPackAndPhoto()
    expect(photoUrl).toMatch(/^\/api\/photos\//)
    const [pack] = await db.query<{ name: string; credits: number; price: number; valid: number | null; minutes: number | null }>(
      `SELECT name, credits, price_cents AS price, valid_days AS valid, duration_minutes AS minutes FROM packages WHERE id = $1`, [packageId])
    expect(pack).toMatchObject({ name: '5 hitting sessions', credits: 5, price: 27500, valid: null, minutes: 90 })
  }, 300_000)

  it('pins the two announcements on the live 3.5 Doubles Clinic group', async () => {
    env()
    expect(await seedCalendarFixture()).toBe(true)
    const { threadId } = await seedClinicAnnouncements()
    const anns = await db.query<{ body: string }>(
      `SELECT body FROM chat_group_announcements WHERE conversation_id = $1 ORDER BY created_at`, [threadId])
    expect(anns.map((a) => a.body)).toEqual([
      'Bring a water bottle. Courts 3–4 this week.',
      'Bring a racquet and arrive 10 minutes early.',
    ])
  }, 300_000)

  it('seeds a past Summer Camp 2026 thread with Dave as a member', async () => {
    env()
    expect(await seedCalendarFixture()).toBe(true)
    const { threadId } = await seedSummerCampThread()
    const [row] = await db.query<{ title: string; status: string; kind: string }>(
      `SELECT e.title, e.status, c.kind FROM conversations c JOIN events e ON e.id = c.event_id WHERE c.id = $1`, [threadId])
    expect(row).toMatchObject({ title: 'Summer Camp 2026', status: 'completed', kind: 'event' })
    const msgs = await db.query<{ body: string }>(`SELECT body FROM messages WHERE conversation_id = $1`, [threadId])
    expect(msgs.map((m) => m.body)).toContain('Thanks for a great week at Summer Camp!')
    const [mem] = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM event_registrations r JOIN users u ON u.id = r.booked_by_user_id WHERE r.event_id = (SELECT event_id FROM conversations WHERE id = $1) AND lower(u.email) = 'dave@demo.vamoverse.app'`, [threadId])
    expect(mem.n).toBe(1)
  }, 300_000)
  it('moves Noah\u2019s Dec 1 Junior Development to 4:30 PM as an unanswered coach move', async () => {
    env()
    expect(await seedCalendarFixture()).toBe(true)
    const { sessionId } = await seedCoachMovedLesson()
    const [session] = await db.query<{ starts: string }>(`SELECT (starts_at AT TIME ZONE 'America/Los_Angeles')::text AS starts FROM sessions WHERE id = $1`, [sessionId])
    expect(session.starts).toContain('16:30')
    const settled = await snapshot()
    await seedCoachMovedLesson()
    expect(await snapshot()).toEqual(settled)
  }, 300_000)

  it('posts the Dec 23 day plan: Volley, Strategy plus the mock note', async () => {
    env()
    expect(await seedCalendarFixture()).toBe(true)
    await seedWinterJuniorCamp()
    const { plan } = await seedCampDayPlan()
    expect(plan).toBe('volley, strategy. Serves and point play. Bring water.')
  }, 300_000)

  it('seeds fresh sign-in accounts: Priya the brand-new player, Nina the bare new coach', async () => {
    env()
    expect(await seedCalendarFixture()).toBe(true)
    const { playerId, coachProviderId } = await seedFreshAccounts()
    const [player] = await db.query<{ email: string }>(
      `SELECT u.email FROM players p JOIN users u ON u.id = p.user_id WHERE p.id = $1`, [playerId])
    expect(player.email).toBe('priya@demo.vamoverse.app')
    const [coach] = await db.query<{ email: string; courts: number; offerings: number }>(
      `SELECT u.email, (SELECT count(*)::int FROM courts WHERE provider_id = $1) AS courts,
        (SELECT count(*)::int FROM offerings WHERE provider_id = $1) AS offerings
       FROM providers pr JOIN users u ON u.id = pr.user_id WHERE pr.id = $1`, [coachProviderId])
    expect(coach.email).toBe('nina@demo.vamoverse.app')
    expect(coach.courts).toBe(0)
    expect(coach.offerings).toBe(0)
    const settled = await snapshot()
    await seedFreshAccounts()
    expect(await snapshot()).toEqual(settled)
  }, 300_000)

  it('books Maya into Dec 4 Cardio Tennis unpaid and reminds her: Pay $25 todo', async () => {
    env()
    expect(await seedCalendarFixture()).toBe(true)
    const { bookingId } = await seedMayaCardioDue()
    const [booking] = await db.query<{ price: number; ps: string }>(
      `SELECT price_cents AS price, payment_status AS ps FROM bookings WHERE id = $1`, [bookingId])
    expect(booking.price).toBe(2500)
    expect(booking.ps).not.toMatch(/paid/)
    const [m] = await db.query<{ id: string }>(`SELECT id FROM users WHERE lower(email) = 'maya@demo.vamoverse.app'`)
    const maya = await import('@/server/modules/users/accounts').then((mod) => mod.loadActor(db, m.id))
    const todos = await import('@/server/commands/run').then((mod) => mod.runAs(maya!)('todo.list', {})) as unknown as { cards: { kind: string; text: string }[] }
    expect(todos.cards.some((c) => c.kind === 'pay' && c.text.includes('$25'))).toBe(true)
  }, 300_000)

  it('seeds pending connection invites: Lena to Maya, Lee to Sam', async () => {
    env()
    expect(await seedCalendarFixture()).toBe(true)
    const { lenaRequestId, leeRequestId } = await seedConnectionInvites()
    const [m] = await db.query<{ id: string }>(`SELECT id FROM users WHERE lower(email) = 'maya@demo.vamoverse.app'`)
    const maya = await import('@/server/modules/users/accounts').then((mod) => mod.loadActor(db, m.id))
    const [sa] = await db.query<{ id: string }>(`SELECT id FROM users WHERE lower(email) = 'sam@demo.vamoverse.app'`)
    const sam = await import('@/server/modules/users/accounts').then((mod) => mod.loadActor(db, sa.id))
    const run = await import('@/server/commands/run').then((mod) => mod.runAs)
    const mayaReqs = await run(maya!)('connections.requests', {}) as unknown as { incoming: { requestId: string }[] }
    const samReqs = await run(sam!)('connections.requests', {}) as unknown as { incoming: { requestId: string }[] }
    expect(mayaReqs.incoming.map((r) => r.requestId)).toContain(lenaRequestId)
    expect(samReqs.incoming.map((r) => r.requestId)).toContain(leeRequestId)
    const settled = await snapshot()
    await seedConnectionInvites()
    expect(await snapshot()).toEqual(settled)
  }, 300_000)

  it('seeds Sam 90-min hitting: open Dec 3 blocks, Maya paid Dec 5, Ken Venmo-claim Dec 5', async () => {
    env()
    expect(await seedCalendarFixture()).toBe(true)
    const { morningId, eveningId } = await seedSamHitting90()
    const sessions = await db.query<{ date: string; mins: number }>(
      `SELECT to_char(s.starts_at AT TIME ZONE 'America/Los_Angeles', 'YYYY-MM-DD HH24:MI') AS date, (extract(epoch from (s.ends_at - s.starts_at)) / 60)::int AS mins
       FROM sessions s JOIN offerings o ON o.id = s.offering_id JOIN providers pr ON pr.id = o.provider_id JOIN users u ON u.id = pr.user_id
       WHERE lower(u.email) = 'sam@demo.vamoverse.app' AND o.duration_minutes IN (90, 180) AND s.status = 'scheduled' ORDER BY date`)
    expect(sessions.map((x) => x.date)).toContain('2026-12-03 18:00')
    expect(sessions.map((x) => x.date)).toContain('2026-12-05 09:00')
    expect(sessions.map((x) => x.date)).toContain('2026-12-05 19:00')
    expect(sessions.find((x) => x.date === '2026-12-03 18:00')?.mins).toBe(180)
    expect(sessions.filter((x) => x.date !== '2026-12-03 18:00').every((x) => x.mins === 90)).toBe(true)
    const [maya] = await db.query<{ ps: string }>(`SELECT payment_status AS ps FROM bookings WHERE session_id = $1 AND status <> 'cancelled'`, [morningId])
    expect(maya.ps).toMatch(/paid/)
    const [ken] = await db.query<{ ps: string; sent: string | null }>(
      `SELECT payment_status AS ps, sent_method AS sent FROM bookings WHERE session_id = $1 AND status <> 'cancelled'`, [eveningId])
    expect(ken.ps).not.toMatch(/paid/)
    expect(ken.sent).toBe('venmo')
  }, 300_000)

  it('offers Maya a $90 Dec 8 private, open with Pay due', async () => {
    env()
    expect(await seedCalendarFixture()).toBe(true)
    const { bookingId } = await seedMayaPrivateOffer()
    const [row] = await db.query<{ st: string; ps: string; price: number; offer: string }>(
      `SELECT status AS st, payment_status AS ps, price_cents AS price, offer_expires_at::text AS offer FROM bookings WHERE id = $1`, [bookingId])
    expect(row.price).toBe(9000)
    expect(row.ps).not.toMatch(/paid/)
    expect(new Date(row.offer).getTime()).toBeGreaterThan(Date.now())
  }, 300_000)

  it('seeds Sam past hitting: Ken Nov 21 confirmed paid-Venmo', async () => {
    env()
    expect(await seedCalendarFixture()).toBe(true)
    const { sessionId, bookingId } = await seedSamPastHitting()
    const [session] = await db.query<{ at: string }>(
      `SELECT to_char(starts_at AT TIME ZONE 'America/Los_Angeles', 'YYYY-MM-DD HH24:MI') AS at FROM sessions WHERE id = $1`, [sessionId])
    expect(session.at).toBe('2026-11-21 09:00')
    const [row] = await db.query<{ st: string; ps: string; pay: string | null; price: number }>(
      `SELECT status AS st, payment_status AS ps, pay_method AS pay, price_cents AS price FROM bookings WHERE id = $1`, [bookingId])
    expect(row).toMatchObject({ st: 'confirmed', ps: 'paid_external', pay: 'venmo', price: 6000 })
    const settled = await snapshot()
    await seedSamPastHitting()
    expect(await snapshot()).toEqual(settled)
  }, 300_000)

  it('seeds the Dec 3 block as an open 6-9 PM session', async () => {
    env()
    expect(await seedCalendarFixture()).toBe(true)
    await seedSamHitting90()
    const [block] = await db.query<{ at: string; until: string; booked: number }>(
      `SELECT to_char(s.starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS at,
         to_char(s.ends_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS until,
         (SELECT count(*) FROM bookings WHERE session_id = s.id AND status <> 'cancelled') AS booked
       FROM sessions s JOIN offerings o ON o.id = s.offering_id
       JOIN providers pr ON pr.id = o.provider_id JOIN users u ON u.id = pr.user_id
       WHERE lower(u.email) = 'sam@demo.vamoverse.app' AND o.kind = 'hitting'
         AND (s.starts_at AT TIME ZONE 'America/Los_Angeles')::date = '2026-12-03'`)
    expect(block).toMatchObject({ at: '18:00', until: '21:00', booked: 0 })
  }, 300_000)
  it('seeds a second unpaid Cardio for Maya on Dec 11', async () => {
    env()
    expect(await seedCalendarFixture()).toBe(true)
    const { bookingId } = await seedMayaSecondCardioDue()
    const [row] = await db.query<{ st: string; ps: string }>(
      `SELECT status AS st, payment_status AS ps FROM bookings WHERE id = $1`, [bookingId])
    expect(row.st).toBe('confirmed')
    expect(['due', 'awaiting_method']).toContain(row.ps)
    const settled = await snapshot()
    await seedMayaSecondCardioDue()
    expect(await snapshot()).toEqual(settled)
  }, 300_000)
  it('seeds Sam booked into an upcoming Alex private with other open slots', async () => {
    env()
    expect(await seedCalendarFixture()).toBe(true)
    const { sessionId, bookingId } = await seedSamBooksAlexPrivate()
    const [session] = await db.query<{ at: string }>(
      `SELECT to_char(starts_at AT TIME ZONE 'America/Los_Angeles', 'YYYY-MM-DD HH24:MI') AS at FROM sessions WHERE id = $1`, [sessionId])
    expect(session.at).toBe('2026-12-06 07:00')
    const [row] = await db.query<{ st: string; who: string }>(
      `SELECT b.status AS st, u.email AS who FROM bookings b JOIN players p ON p.id = b.player_id JOIN users u ON u.id = p.user_id WHERE b.id = $1`, [bookingId])
    expect(row.st).toBe('confirmed')
    expect(row.who).toBe('sam@demo.vamoverse.app')
    const slots = await db.query<{ at: string; booked: number }>(
      `SELECT to_char(s.starts_at AT TIME ZONE 'America/Los_Angeles', 'YYYY-MM-DD HH24:MI') AS at,
         (SELECT count(*) FROM bookings WHERE session_id = s.id AND status <> 'cancelled') AS booked
       FROM sessions s JOIN offerings o ON o.id = s.offering_id
       JOIN providers pr ON pr.id = o.provider_id JOIN users u ON u.id = pr.user_id
       WHERE lower(u.email) = 'alex@demo.vamoverse.app' AND o.kind = 'private' AND o.price_cents = 9000
         AND ((s.starts_at AT TIME ZONE 'America/Los_Angeles')::text LIKE '2026-12-09 17:00%' OR (s.starts_at AT TIME ZONE 'America/Los_Angeles')::text LIKE '2026-12-11 16:00%')`)
    expect(slots.map((x) => x.at).sort()).toEqual(['2026-12-09 17:00', '2026-12-11 16:00'])
    expect(slots.every((x) => Number(x.booked) === 0)).toBe(true)
    const settled = await snapshot()
    await seedSamBooksAlexPrivate()
    expect(await snapshot()).toEqual(settled)
  }, 300_000)

  it('keeps an open Dec 12 private single for Maya to book', async () => {
    env()
    expect(await seedCalendarFixture()).toBe(true)
    await seedMayaPrivateOffer()
    const [slot] = await db.query<{ at: string; booked: number }>(
      `SELECT to_char(s.starts_at AT TIME ZONE 'America/Los_Angeles', 'YYYY-MM-DD HH24:MI') AS at,
         (SELECT count(*) FROM bookings WHERE session_id = s.id AND status <> 'cancelled') AS booked
       FROM sessions s JOIN offerings o ON o.id = s.offering_id
       JOIN providers pr ON pr.id = o.provider_id JOIN users u ON u.id = pr.user_id
       WHERE lower(u.email) = 'alex@demo.vamoverse.app' AND o.kind = 'private' AND o.price_cents = 9000
         AND (s.starts_at AT TIME ZONE 'America/Los_Angeles')::text LIKE '2026-12-12 18:00%'`)
    expect(slot.at).toBe('2026-12-12 18:00')
    expect(Number(slot.booked)).toBe(0)
  }, 300_000)
  it('heals Noah Dec 1 booking when testers moved it away', async () => {
    env()
    expect(await seedCalendarFixture()).toBe(true)
    const first = await seedCoachMovedLesson()
    await db.query(`UPDATE bookings SET status = 'cancelled' WHERE id = $1`, [first.bookingId])
    const healed = await seedCoachMovedLesson()
    expect(healed.sessionId).toBe(first.sessionId)
    const [check] = await db.query<{ moved: boolean; answered: string | null }>(
      `SELECT moved_by_coach AS moved, move_answered_at::text AS answered FROM bookings WHERE id = $1`, [healed.bookingId])
    expect(check.moved).toBe(true)
    expect(check.answered).toBeNull()
    const [move] = await db.query<{ body: string }>(
      `SELECT m.body FROM messages m JOIN conversations c ON c.id = m.conversation_id
       JOIN conversation_members m1 ON m1.conversation_id = c.id JOIN users u1 ON u1.id = m1.user_id
       JOIN conversation_members m2 ON m2.conversation_id = c.id JOIN users u2 ON u2.id = m2.user_id
       WHERE c.kind = 'direct' AND u1.email = 'dave@demo.vamoverse.app' AND u2.email = 'alex@demo.vamoverse.app'
         AND m.update_kind = 'booking_moved' AND m.body LIKE '%4:30 PM%'`)
    expect(move?.body).toContain('4:30 PM')
    expect(move?.body).not.toMatch(/Can I make it\?/)
    const settled = await snapshot()
    await seedCoachMovedLesson()
    expect(await snapshot()).toEqual(settled)
  }, 300_000)

  it('adds open reschedule slots in Leo’s own $35 offerings', async () => {
    env()
    expect(await seedCalendarFixture()).toBe(true)
    const { sessionIds } = await seedLeoPrivateRescheduleSlots()
    expect(sessionIds.length).toBeGreaterThanOrEqual(2)
    const rows = await db.query<{ price: number; booked: number }>(
      `SELECT o.price_cents AS price, (SELECT count(*) FROM bookings WHERE session_id = s.id AND status <> 'cancelled') AS booked
       FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = ANY($1)`, [sessionIds])
    expect(rows.every((x) => x.price === 3500 && Number(x.booked) === 0)).toBe(true)
    const settled = await snapshot()
    await seedLeoPrivateRescheduleSlots()
    expect(await snapshot()).toEqual(settled)
  }, 300_000)

  it('reseeds a booking-less photo student with no client row', async () => {
    env()
    expect(await seedCalendarFixture()).toBe(true)
    await seedRichStates({ avoidDays: campWindowDays() })
    await db.query(`DELETE FROM clients WHERE player_id IN
      (SELECT id FROM players WHERE display_name = 'Mia Kim' AND removed_at IS NULL)`)
    await seedRichStates({ avoidDays: campWindowDays() })
    const [row] = await db.query<{ source: string; status: string }>(
      `SELECT source, status FROM clients WHERE player_id IN
       (SELECT id FROM players WHERE display_name = 'Mia Kim' AND removed_at IS NULL)`)
    expect(row).toMatchObject({ source: 'join', status: 'active' })
  }, 300_000)
})
