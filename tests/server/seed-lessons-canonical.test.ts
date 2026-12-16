import { readFileSync } from 'fs'
import { beforeAll, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { loadActor, type Actor } from '@/server/modules/users/accounts'
import { PAYMENT_FIXTURE_TITLE, seed, seedPaidLessonFixture } from '../../scripts/seed-data'
import { resetDb } from '../helpers/db'
import { inDays } from '../helpers/factories'
import { as } from '../helpers/run'

const byPhone = async (phone: string): Promise<Actor> => {
  const [u] = await db.query<{ id: string }>(`SELECT id FROM users WHERE phone = $1`, [phone])
  return (await loadActor(db, u.id))!
}

interface Def { id: string; title: string; audience: string; acceptsCredits: boolean; recurring: boolean; methods: string; cardTiming: string | null; sessions: number; bookings: string; firstBooked: string | null; startTime: string }

const defs = () => db.query<Def>(
  `SELECT o.id, o.title, o.audience, o.accepts_credits AS "acceptsCredits", (o.repeat_weekdays IS NOT NULL AND cardinality(o.repeat_weekdays) > 0) AS recurring,
     array_to_string(o.pay_methods, ',') AS methods, o.card_timing AS "cardTiming", o.start_time::text AS "startTime",
     (SELECT count(*)::int FROM sessions s WHERE s.offering_id = o.id AND s.status = 'scheduled') AS sessions,
     COALESCE((SELECT string_agg(b.status || ':' || COALESCE(b.pay_method, '-') || ':' || b.price_cents, ',' ORDER BY b.status, b.pay_method) FROM bookings b WHERE b.offering_id = o.id), '') AS bookings,
     (SELECT b.player_name FROM bookings b WHERE b.offering_id = o.id ORDER BY b.created_at LIMIT 1) AS "firstBooked"
   FROM offerings o WHERE o.kind = 'private' ORDER BY o.created_at, o.start_date, o.start_time, o.audience`)

const signature = (d: Def) => `${d.title}|${d.audience}|${d.methods}|${d.cardTiming}|credits=${d.acceptsCredits}|recurring=${d.recurring}|sessions>1=${d.sessions > 1}|booked=${d.bookings}`

let alex: Actor, dave: Actor, maya: Actor
let stockDefs: Def[]

beforeAll(async () => {
  await resetDb()
  expect(await seed()).toBe(true)
  ;[alex, dave, maya] = await Promise.all(['+14155550101', '+14155550105', '+14155550103'].map(byPhone))
  stockDefs = await defs()
}, 120_000)

describe('the default dev seed has one canonical Private lesson for Alex', () => {
  it('Alex’s private definitions are the one canonical Private lesson, the assigned invitation, one junior definition with two dates, and the authored Leo and Olivia lessons', () => {
    expect(stockDefs.filter((d) => d.title === 'Private lesson').map(signature)).toEqual([
      'Private lesson|all|card,venmo,zelle|after_session|credits=true|recurring=true|sessions>1=true|booked=attended:card:9000,confirmed:venmo:9000',
    ])
    expect(stockDefs.filter((d) => d.title === 'Maya’s private lesson').map(signature)).toEqual([
      'Maya’s private lesson|adults|card,venmo,cash|at_booking|credits=false|recurring=false|sessions>1=false|booked=invited:-:9000',
    ])
    expect(stockDefs.filter((d) => d.title === 'Junior private lesson').map(signature)).toEqual([
      'Junior private lesson|juniors|card,venmo|at_booking|credits=false|recurring=false|sessions>1=true|booked=',
    ])
    expect(stockDefs.filter((d) => /^(Leo|Olivia)’s private lesson$/.test(d.title)).map((d) => d.title).sort()).toEqual(['Leo’s private lesson', 'Leo’s private lesson', 'Olivia’s private lesson'])
    expect(stockDefs).toHaveLength(6)
    expect(stockDefs.some((d) => d.title === PAYMENT_FIXTURE_TITLE)).toBe(false)
  })

  it('Maya’s private lesson is named with the exact curly apostrophe and is the same seeded assignment: one invite-only adult private offering, one invited booking for Maya’s own player, nothing else under the old name', async () => {
    const rows = await db.query<{ id: string; title: string; visibility: string; audience: string; priceCents: number; start: string; minutes: number }>(
      `SELECT o.id, o.title, o.visibility, o.audience, o.price_cents AS "priceCents", o.start_time::text AS start, o.duration_minutes AS minutes
       FROM offerings o WHERE o.kind = 'private' AND o.visibility = 'invite' AND o.audience = 'adults'`)
    expect(rows).toHaveLength(1)
    expect(rows[0].title).toBe('Maya’s private lesson')
    expect(rows[0].title).toContain('\u2019')
    expect(rows[0].title).not.toContain("'")
    expect(rows[0]).toMatchObject({ visibility: 'invite', audience: 'adults', priceCents: 9000, start: '13:00:00', minutes: 60 })
    const booked = await db.query<{ player: string; playerUserId: string | null; userId: string; status: string; method: string | null }>(
      `SELECT b.player_name AS player, p.user_id AS "playerUserId", b.booked_by_user_id AS "userId", b.status, b.pay_method AS method FROM bookings b JOIN players p ON p.id = b.player_id WHERE b.offering_id = $1`, [rows[0].id])
    expect(booked).toEqual([{ player: 'Maya Chen', playerUserId: maya.userId, userId: maya.userId, status: 'invited', method: null }])
    expect(await db.query(`SELECT 1 FROM offerings WHERE title = 'Assigned private lesson'`)).toHaveLength(0)
    expect(readFileSync('scripts/seed-data.ts', 'utf8')).not.toContain('Assigned private lesson')
  })

  it('the canonical definition keeps its actual rules: card after the session, credits, Venmo, Zelle, every audience', () => {
    const canon = stockDefs.filter((d) => d.title === 'Private lesson' && d.recurring)
    expect(canon).toHaveLength(1)
    expect(canon[0]).toMatchObject({ audience: 'all', acceptsCredits: true, cardTiming: 'after_session', methods: 'card,venmo,zelle' })
    expect(stockDefs.filter((d) => d.title === 'Private lesson' && d.acceptsCredits)).toHaveLength(1)
  })

  it('Maya’s failed after-session card booking and Mia’s Venmo booking are both on that one definition', async () => {
    const canon = stockDefs.find((d) => d.title === 'Private lesson' && d.recurring)!
    const rows = await db.query<{ player: string; status: string; method: string | null; payment: string; timing: string | null; local: string; offeringId: string }>(
      `SELECT b.player_name AS player, b.status, b.pay_method AS method, b.payment_status AS payment, b.card_timing AS timing, to_char(s.starts_at AT TIME ZONE o.timezone, 'HH24:MI') AS local, b.offering_id AS "offeringId"
       FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id WHERE o.id = $1 ORDER BY b.player_name`, [canon.id])
    expect(rows.map((r) => [r.player, r.status, r.method, r.payment, r.timing])).toEqual([
      ['Maya Chen', 'attended', 'card', 'failed', 'after_session'],
      ['Mia Kim', 'confirmed', 'venmo', 'due', null],
    ])
    expect(rows.find((r) => r.player === 'Mia Kim')!.local).toBe('18:00')
    const line = (await as(dave)('payments.toPay', {}))!.items.find((i) => i.playerName === 'Mia Kim' && i.title === 'Private lesson')!
    expect(line).toMatchObject({ method: 'venmo', amountCents: 9000 })
    expect(line.dueText).toMatch(/^Pay by [A-Z][a-z]{2}, [A-Z][a-z]{2} \d{1,2}$/)
  })

  it('Alex’s Lessons shows Private · 60 min · $90 exactly once: the client-facing displayTitle and factLines of the actual offerings.all', async () => {
    const all = await as(alex)('offerings.all', { kind: 'lessons' })
    const rows = [...all.current, ...all.past].filter((o) => o.type === 'offering') as unknown as { id: string; title: string; displayTitle: string; kind: string; factLines: string[] }[]
    const comparable = rows.filter((r) => r.displayTitle === 'Private' && r.factLines.includes('60 min · $90'))
    expect(comparable.map((r) => r.id)).toEqual([stockDefs.find((d) => d.title === 'Private lesson')!.id])
    expect(rows.filter((r) => r.kind === 'private').map((r) => r.displayTitle).sort()).toEqual(['Junior private lesson', 'Leo’s private lesson', 'Leo’s private lesson', 'Maya’s private lesson', 'Olivia’s private lesson', 'Private'])
    const list = readFileSync('src/app/(app)/lessons/offerings-list.tsx', 'utf8')
    expect(list).toContain('item.displayTitle')
    expect(list).toContain('factLines')
  })

  it('the junior openings are one definition with two real dates at its own clock, unbooked, more than a week out and clear of every other Alex lesson', async () => {
    const [def] = stockDefs.filter((d) => d.audience === 'juniors' && d.title === 'Junior private lesson')
    expect(def.sessions).toBe(2)
    const slots = await db.query<{ local: string; hours: number; seats: number; clash: number; price: number; minutes: number }>(
      `SELECT to_char(s.starts_at AT TIME ZONE o.timezone, 'HH24:MI') AS local, extract(epoch FROM (s.starts_at - now())) / 3600 AS hours, s.price_cents AS price, extract(epoch FROM (s.ends_at - s.starts_at)) / 60 AS minutes,
         (SELECT count(*)::int FROM bookings b WHERE b.session_id = s.id AND b.status IN ('confirmed','requested','held','invited','offered')) AS seats,
         (SELECT count(*)::int FROM sessions x WHERE x.provider_id = s.provider_id AND x.id <> s.id AND x.status = 'scheduled' AND x.starts_at < s.ends_at AND x.ends_at > s.starts_at) AS clash
       FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE o.id = $1 AND s.status = 'scheduled' ORDER BY s.starts_at`, [def.id])
    expect(slots[0].local).toBe(slots[1].local)
    expect(slots[0].local).toBe(def.startTime.slice(0, 5))
    for (const s of slots) expect(s).toMatchObject({ seats: 0, clash: 0, price: 9000, minutes: 60 })
    for (const s of slots) expect(s.hours).toBeGreaterThan(7 * 24)
  })

  it('keeps Maya’s prepaid coverage and the adults-only eligibility case without a duplicate private', async () => {
    const [pack] = await db.query<{ total: number; used: number }>(`SELECT credits_total AS total, credits_used AS used FROM package_purchases WHERE status = 'active' ORDER BY created_at LIMIT 1`)
    expect(pack).toEqual({ total: 10, used: 0 })
    // Build 79 (79-1): no pre-created spray — the open session is authored on demand.
    const solo = await as(alex)('offerings.create', { holidays: 'keep',
      kind: 'private', title: 'One-off private check', capacity: 1, priceCents: 9000, methods: ['card', 'venmo', 'zelle'], cardTiming: 'after_session', acceptsCredits: true, audience: 'all',
      startDate: inDays(8), startTime: '16:00', durationMinutes: 60, allowOverlap: true })
    const view = await as(maya)('sessions.view', { sessionId: solo.sessionId! })
    expect(view.credits).toBe(10)
    // On-demand check only: remove it so later definition counts are untouched.
    await db.query(`DELETE FROM sessions WHERE offering_id = $1`, [solo.offering.id])
    await db.query(`DELETE FROM offerings WHERE id = $1`, [solo.offering.id])
    expect(view.session).toMatchObject({ acceptsCredits: true, audience: 'all', priceCents: 9000 })
    const adultsOnly = await db.query(`SELECT 1 FROM offerings WHERE provider_id IS NOT NULL AND audience = 'adults' AND status = 'active' AND kind IN ('group','semi_private')`)
    expect(adultsOnly.length).toBeGreaterThan(0)
  })

  it('does not contain Noah’s paid-at-booking lesson, and still clears Noah’s tier', async () => {
    expect(await db.query(`SELECT 1 FROM bookings b JOIN offerings o ON o.id = b.offering_id WHERE b.player_name = 'Noah Kim' AND o.kind = 'private'`)).toEqual([])
    expect((await db.query<{ tier: string | null }>(`SELECT tier FROM players WHERE display_name = 'Noah Kim'`))[0].tier).toBeNull()
  })
})

describe('the separate payment fixture adds Noah’s paid-at-booking lesson with supported commands only', () => {
  it('adds it once, on its own definition, charged at booking, never as another default Private lesson', async () => {
    expect(await seedPaidLessonFixture()).toBe(true)
    expect(await seedPaidLessonFixture()).toBe(false)
    const after = await defs()
    expect(after.length).toBe(stockDefs.length + 1)
    const added = after.find((d) => d.title === PAYMENT_FIXTURE_TITLE)!
    expect(added).toMatchObject({ audience: 'all', methods: 'card,venmo', cardTiming: 'at_booking', recurring: false, sessions: 1, firstBooked: 'Noah Kim', bookings: 'confirmed:card:9000' })
    expect((await db.query<{ tier: string | null }>(`SELECT tier FROM players WHERE display_name = 'Noah Kim'`))[0].tier).toBeNull()
    expect(after.filter((d) => d.title === 'Private lesson').map(signature)).toEqual(stockDefs.filter((d) => d.title === 'Private lesson').map(signature))
  })

  it('Noah’s lesson is well inside the 24-hour cancel window, clear of Alex’s other lessons, and paid, so a late cancel is testable', async () => {
    const lesson = await db.query<{ startsAt: Date; status: string; paymentStatus: string }>(
      `SELECT s.starts_at AS "startsAt", b.status, b.payment_status AS "paymentStatus" FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.player_name = 'Noah Kim' AND b.status = 'confirmed'`)
    expect(lesson).toHaveLength(1)
    const hours = (new Date(lesson[0].startsAt).getTime() - Date.now()) / 3_600_000
    expect(hours).toBeGreaterThan(15.9)
    expect(hours).toBeLessThan(22.6)
    expect(lesson[0].paymentStatus).toBe('paid')
    expect(await db.query(
      `SELECT o.id FROM bookings b JOIN sessions n ON n.id = b.session_id JOIN sessions o ON o.provider_id = n.provider_id AND o.id <> n.id AND o.status = 'scheduled' AND o.starts_at < n.ends_at AND o.ends_at > n.starts_at
       WHERE b.player_name = 'Noah Kim' AND b.status = 'confirmed'`)).toEqual([])
  })

  it('a late cancel says how much comes back before you confirm', async () => {
    const [noah] = await db.query<{ id: string }>(`SELECT id FROM bookings WHERE player_name = 'Noah Kim' AND status = 'confirmed'`)
    const terms = (await as(dave)('bookings.get', { bookingId: noah.id })).cancelTerms!
    expect(terms.rule).toMatch(/^It’s less than 24 hours away\. Alex (charges \$\d+ for that|doesn’t charge for that)\. You get \$\d+ back of \$\d+(\.\d\d)?; the \$\d+(\.\d\d)? card fee is kept\.$|^It’s less than 24 hours away\. Alex charges \$90 for that\. Nothing comes back of the \$\d+(\.\d\d)? you paid\.$/)
  })

  it('refuses to run against an empty database', async () => {
    await resetDb()
    await expect(seedPaidLessonFixture()).rejects.toThrow('Run the seed first.')
  })
})
