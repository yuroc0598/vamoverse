import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { daysFromToday, zonedToUtc } from '@/lib/time'
import type { ProviderActor } from '@/server/commands/define'
import { expireHolds } from '@/server/modules/bookings/engine'
import { signSlot } from '@/server/modules/availability/slot-token'
import { openAvailability } from '@/server/modules/availability/open'
import { nextFallBack, nextSpringForward } from '../helpers/clock-changes'
import { resetDb } from '../helpers/db'
import { connectPayouts, inviteCode, makeProvider, makeSeries, makeUser, payCheckout, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { bookTime } from '@/server/modules/bookings/book-time'

type Read = Awaited<ReturnType<typeof openAvailability>>
type Booked = Awaited<ReturnType<typeof bookTime>>
type Slot = Read['days'][number]['slots'][number]
type Day = Read['days'][number]

beforeEach(resetDb)
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs() })

const LA = 'America/Los_Angeles'
const D = daysFromToday(3)
const D2 = daysFromToday(4)
const at = (date: string, time: string, zone = LA) => zonedToUtc(date, time, zone).toISOString()

async function coach(opts: { zone?: string; from?: string; to?: string; hours?: boolean } = {}) {
  const c = await makeProvider('Coach Alex', { coaching: true, hitting: true })
  await connectPayouts(c)
  await verifySafety(c)
  await as(c)('payHow.update', { venmoHandle: 'alex-tennis' })
  await db.query(`UPDATE providers SET private_minutes = 60, rate_private_cents = 9000, hitting_minutes = 60, rate_hitting_cents = 5000, timezone = $2, gap_minutes = 0 WHERE id = $1`, [c.providerId, opts.zone ?? LA])
  await as(c)('courts.save', { name: 'Acorn Park' })
  if (opts.hours !== false) await open(c, D, opts.from ?? '09:00', opts.to ?? '13:00', opts.zone ?? LA)
  const slug = (await db.query<{ slug: string }>(`SELECT slug FROM providers WHERE id = $1`, [c.providerId]))[0].slug
  return { c, slug }
}

async function open(c: ProviderActor, date: string, from: string, to: string, zone = LA) {
  const r = await as(c)('availability.days', { from: date, to: date, role: 'private' })
  return as(c)('availability.add', { role: 'private', date, startsAt: at(date, from, zone), endsAt: at(date, to, zone), recurrence: 'once', court: { mode: 'default' }, revision: r.revision } as never)
}

const read = (slug: string, extra: Record<string, unknown> = {}, who: Parameters<typeof as>[0] = null) => as(who)('availability.open', { slug, from: D, days: 1, role: 'private', ...extra } as never) as Promise<Read>
const book = (who: Parameters<typeof as>[0], token: string, extra: Record<string, unknown> = {}) => as(who)('bookings.bookTime', { slotToken: token, method: 'venmo', ...extra } as never) as Promise<Booked>
const slotAt = (r: Read, time: string, date = D) => r.days.find((d: Day) => d.date === date)!.slots.find((s: Slot) => s.startsAt === at(date, time))!
const count = async (sql: string, params: unknown[] = []) => (await db.query<{ n: number }>(sql, params))[0].n
const reason = (p: Promise<unknown>) => p.then(() => 'ok', (e) => `${e.status}:${e.details?.reason ?? e.message}`)

describe('availability.open', () => {
  it('lists hourly slots in the provider zone with price, length and court, and the next open date', async () => {
    const { slug, c } = await coach()
    const r = await read(slug)
    expect(r).toMatchObject({ role: 'private', timezone: LA, lengthMinutes: 60, priceCents: 9000, priceText: '$90', canBook: { ok: true, reason: null }, nextAvailableDate: D })
    expect(r.provider).toMatchObject({ slug, name: 'Coach Alex' })
    expect(r.days).toHaveLength(1)
    expect(r.days[0].slots.map((s: Slot) => s.startsAt)).toEqual(['09:00', '10:00', '11:00', '12:00'].map((t) => at(D, t)))
    expect(r.days[0].slots[0]).toMatchObject({ endsAt: at(D, '10:00'), courtName: 'Acorn Park', priceCents: 9000, priceText: '$90' })
    const courtId = (await db.query<{ id: string }>(`SELECT id FROM courts WHERE name = 'Acorn Park'`))[0].id
    expect(r.days[0].slots.every((s: Slot) => s.courtId === null)).toBe(true)
    const own = await read(slug, {}, c)
    expect(own.days[0].slots.every((s: Slot) => s.courtId === courtId)).toBe(true)
    const maya = await makeUser('Maya')
    const dave = await makeUser('Dave Kim')
    for (const viewer of [null, maya, dave]) expect(JSON.stringify(await read(slug, {}, viewer))).not.toContain(courtId)
    expect(typeof r.days[0].slots[0].slotToken).toBe('string')
    const empty = await read(slug, { from: daysFromToday(1), days: 2 })
    expect(empty.days.every((d: Day) => d.slots.length === 0)).toBe(true)
    expect(empty.nextAvailableDate).toBeNull()
    expect((await read(slug, { from: daysFromToday(1), days: 5 })).nextAvailableDate).toBe(D)
  })

  it('a non-UTC zone and a 90-minute lesson still start on the hour in the provider zone', async () => {
    const { slug, c } = await coach({ zone: 'America/New_York', from: '09:30', to: '14:00' })
    await db.query(`UPDATE providers SET private_minutes = 90 WHERE id = $1`, [c.providerId])
    const r = await read(slug)
    expect(r.lengthMinutes).toBe(90)
    expect(r.days[0].slots.map((s: Slot) => [s.startsAt, s.endsAt])).toEqual([['10:00', '11:30'], ['11:00', '12:30'], ['12:00', '13:30']].map(([a, b]) => [at(D, a, 'America/New_York'), at(D, b, 'America/New_York')]))
  })

  it('handles the spring-forward and fall-back days: only real wall hours, each once, with true length', async () => {
    const { slug, c } = await coach({ hours: false })
    const spring = nextSpringForward()
    const fall = nextFallBack()
    for (const [date, from, to] of [[spring, '00:00', '06:00'], [fall, '00:00', '04:00']]) {
      const r = await as(c)('availability.days', { from: date, to: date, role: 'private' })
      await as(c)('availability.add', { role: 'private', date, startsAt: at(date, from), endsAt: at(date, to), recurrence: 'once', court: { mode: 'default' }, revision: r.revision } as never)
    }
    const springDay = (await as(null)('availability.open', { slug, from: spring, days: 1, role: 'private' } as never) as Read).days[0].slots
    const fallDay = (await as(null)('availability.open', { slug, from: fall, days: 1, role: 'private' } as never) as Read).days[0].slots
    expect(springDay.map((s: Slot) => s.startsAt)).toEqual(['00:00', '01:00', '03:00', '04:00', '05:00'].map((t) => at(spring, t)))
    expect(springDay.every((s: Slot) => Date.parse(s.endsAt) - Date.parse(s.startsAt) === 3_600_000)).toBe(true)
    expect(new Set(fallDay.map((s: Slot) => s.startsAt)).size).toBe(fallDay.length)
    expect(fallDay.length).toBeGreaterThanOrEqual(3)
  })

  it('caps a read at 42 days and honors an injected clock for what counts as past', async () => {
    const { slug } = await coach()
    expect(await reason(as(null)('availability.open', { slug, from: D, days: 43, role: 'private' } as never))).toMatch(/^400:/)
    const noon = new Date(at(D, '10:30'))
    const day = (await openAvailability(db, null, { slug, from: D, days: 1, role: 'private', forPlayerId: null }, noon)).days[0]
    expect(day.slots.map((s) => s.startsAt)).toEqual(['11:00', '12:00'].map((t) => at(D, t)))
  })

  it('removes booked, blocked and past times and respects the gap', async () => {
    const { slug, c } = await coach({ hours: false })
    await open(c, D, '09:00', '11:00')
    await open(c, D, '12:00', '13:00')
    await db.query(`UPDATE providers SET gap_minutes = 30 WHERE id = $1`, [c.providerId])
    const r0 = await as(c)('availability.days', { from: D, to: D, role: 'private' })
    await as(c)('availability.block', { role: 'private', date: D, startsAt: at(D, '11:00'), endsAt: at(D, '12:00'), recurrence: 'once', revision: r0.revision } as never)
    const r = await read(slug)
    expect(r.days[0].slots.map((s: Slot) => s.startsAt)).toEqual([at(D, '09:00')])
  })

  it('is a pure read: no rows change, whatever the answer', async () => {
    const { slug } = await coach()
    const maya = await makeUser('Maya')
    const before = await Promise.all(['offerings', 'sessions', 'bookings', 'rate_limits'].map((t) => count(`SELECT count(*)::int AS n FROM ${t}`)))
    await read(slug, {}, maya)
    await read(slug)
    expect(await Promise.all(['offerings', 'sessions', 'bookings', 'rate_limits'].map((t) => count(`SELECT count(*)::int AS n FROM ${t}`)))).toEqual(before)
  })

  it('answers neutrally and identically for a blocked viewer, an unset-up coach and unoffered paid hitting', async () => {
    const { slug, c } = await coach()
    const maya = await makeUser('Maya')
    await db.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)`, [c.providerId, maya.userId])
    const blocked = await read(slug, {}, maya)
    const other = await coach()
    await db.query(`UPDATE providers SET rate_private_cents = NULL WHERE id = $1`, [other.c.providerId])
    const unset = await read(other.slug)
    const shape = (r: Read) => ({ keys: Object.keys(r).sort(), canBook: r.canBook, price: r.priceCents, length: r.lengthMinutes, text: r.priceText, slots: r.days.map((d: Day) => d.slots.length), next: r.nextAvailableDate, providerKeys: Object.keys(r.provider).sort() })
    expect(shape(blocked)).toEqual(shape(unset))
    expect(blocked.canBook).toEqual({ ok: false, reason: 'unavailable' })
    expect(blocked.priceCents).toBeNull()
    expect(JSON.stringify(blocked)).not.toContain('slotToken')
  })

  it('a provider viewing their own page gets slots with own_profile; an unknown slug is a 404; both-role providers need a role', async () => {
    const { slug, c } = await coach()
    const own = await read(slug, {}, c)
    expect(own.canBook).toEqual({ ok: false, reason: 'own_profile' })
    expect(own.days[0].slots.length).toBe(4)
    expect(await reason(read('no-such-coach'))).toMatch(/^404:/)
    expect(await reason(as(null)('availability.open', { slug, from: D, days: 1 } as never))).toBe('400:role_required')
  })

  it('forPlayerId must be a player the viewer manages, and a junior needs a verified-safety coach', async () => {
    const { slug, c } = await coach()
    const dave = await makeUser('Dave Kim')
    const kid = await as(dave)('family.addJunior', { displayName: 'Mia Kim', birthDate: `${new Date().getUTCFullYear() - 9}-03-01`, guardianConsent: true, level: { tier: 'red_ball' } } as never) as { id: string }
    const stranger = await makeUser('Stranger')
    expect(await reason(read(slug, { forPlayerId: kid.id }, stranger))).toBe('403:You don\'t have access to that.')
    expect((await read(slug, { forPlayerId: kid.id }, dave)).canBook.ok).toBe(true)
    await db.query(`UPDATE providers SET safety_status = 'none' WHERE id = $1`, [c.providerId])
    expect((await read(slug, { forPlayerId: kid.id }, dave)).canBook).toEqual({ ok: false, reason: 'unavailable' })
  })
})

describe('bookings.bookTime', () => {
  it('creates the one-person lesson and the booking together and answers like bookings.create', async () => {
    const { slug, c } = await coach()
    const maya = await makeUser('Maya')
    const r = await read(slug)
    const done = await book(maya, slotAt(r, '10:00').slotToken)
    expect(Object.keys(done).sort()).toEqual(['booking', 'bookings', 'checkoutBookingIds', 'checkoutUrl', 'manageUrl', 'message', 'order', 'requested', 'waitlisted'])
    expect(done.booking).toMatchObject({ playerId: maya.playerId, status: 'confirmed' })
    expect(done.bookings).toHaveLength(1)
    const [session] = await db.query<{ starts_at: Date; ends_at: Date; capacity: number; status: string; visibility: string; kind: string; marked: boolean; price: number }>(
      `SELECT s.starts_at, s.ends_at, s.capacity, s.status, o.visibility, o.kind, o.booked_from_availability AS marked, s.price_cents AS price FROM sessions s JOIN offerings o ON o.id = s.offering_id`)
    expect(session).toMatchObject({ capacity: 1, status: 'scheduled', visibility: 'invite', kind: 'private', marked: true, price: 9000 })
    expect(session.starts_at.toISOString()).toBe(at(D, '10:00'))
    expect(session.ends_at.toISOString()).toBe(at(D, '11:00'))
    expect(await count(`SELECT count(*)::int AS n FROM bookings`)).toBe(1)
    const after = await read(slug)
    expect(after.days[0].slots.map((s: Slot) => s.startsAt)).toEqual(['09:00', '11:00', '12:00'].map((t) => at(D, t)))
    const pub = await as(null)('schedule.public', { slug })
    expect(pub.sessions).toEqual([])
    expect((await as(c)('calendar.days', { from: D, to: D })).days[0].items.length).toBeGreaterThan(0)
  })

  it('books paid hitting at the hitting rate, and a child through the guardian as juniors', async () => {
    const { slug } = await coach()
    const maya = await makeUser('Maya')
    const hit = await read(slug, { role: 'hitting' })
    expect(hit.priceCents).toBe(5000)
    const one = await book(maya, slotAt(hit, '09:00').slotToken)
    expect(one.booking).toMatchObject({ priceCents: 5000 })
    expect(await count(`SELECT count(*)::int AS n FROM offerings WHERE kind = 'hitting' AND booked_from_availability`)).toBe(1)
    const dave = await makeUser('Dave Kim')
    const kid = await as(dave)('family.addJunior', { displayName: 'Mia Kim', birthDate: `${new Date().getUTCFullYear() - 9}-03-01`, guardianConsent: true, level: { tier: 'red_ball' } } as never) as { id: string }
    const r = await read(slug, { forPlayerId: kid.id }, dave)
    const kidBooking = await book(dave, slotAt(r, '11:00').slotToken, { playerId: kid.id })
    expect(kidBooking.booking.playerId).toBe(kid.id)
    expect((await db.query<{ audience: string }>(`SELECT o.audience FROM offerings o JOIN sessions s ON s.offering_id = o.id WHERE s.starts_at = $1`, [at(D, '11:00')]))[0].audience).toBe('juniors')
  })

  it('two players claiming one slot: exactly one booking, the other gets 409 time_unavailable with a next date', async () => {
    const { slug, c } = await coach()
    await open(c, D2, '09:00', '10:00')
    const [maya, sam] = [await makeUser('Maya'), await makeUser('Sam')]
    const token = slotAt(await read(slug), '10:00').slotToken
    const results = await Promise.allSettled([book(maya, token), book(sam, token)])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    const lost = results.find((r) => r.status === 'rejected') as PromiseRejectedResult
    expect(lost.reason).toMatchObject({ status: 409, details: { reason: 'time_unavailable', nextAvailableDate: D } })
    expect(await count(`SELECT count(*)::int AS n FROM bookings`)).toBe(1)
    expect(await count(`SELECT count(*)::int AS n FROM offerings WHERE booked_from_availability`)).toBe(1)
  })

  it('a retry by the same player returns the same booking and creates nothing; another player still gets 409', async () => {
    const { slug } = await coach()
    const [maya, sam] = [await makeUser('Maya'), await makeUser('Sam')]
    const token = slotAt(await read(slug), '09:00').slotToken
    const first = await book(maya, token, { requestId: 'req-12345678' })
    const again = await book(maya, token, { requestId: 'req-12345678' })
    expect(again.booking.id).toBe(first.booking.id)
    const concurrent = await Promise.all([book(maya, token), book(maya, token)])
    expect(new Set(concurrent.map((x) => x.booking.id))).toEqual(new Set([first.booking.id]))
    expect(await reason(book(sam, token))).toBe('409:time_unavailable')
    expect(await count(`SELECT count(*)::int AS n FROM bookings`)).toBe(1)
    expect(await count(`SELECT count(*)::int AS n FROM offerings WHERE booked_from_availability`)).toBe(1)
  })

  it('rejects a changed price, a changed length, a removed time, a tampered or expired token and a taken court time', async () => {
    const { slug, c } = await coach()
    const maya = await makeUser('Maya')
    const r = await read(slug)
    const token = slotAt(r, '10:00').slotToken
    await db.query(`UPDATE providers SET rate_private_cents = 9500 WHERE id = $1`, [c.providerId])
    expect(await reason(book(maya, token))).toBe('409:time_unavailable')
    await db.query(`UPDATE providers SET rate_private_cents = 9000, private_minutes = 45 WHERE id = $1`, [c.providerId])
    expect(await reason(book(maya, token))).toBe('409:time_unavailable')
    await db.query(`UPDATE providers SET private_minutes = 60 WHERE id = $1`, [c.providerId])
    await db.query(`DELETE FROM provider_availability_once WHERE provider_id = $1`, [c.providerId])
    expect(await reason(book(maya, token))).toBe('409:time_unavailable')
    const [head, sig] = token.split('.')
    expect(await reason(book(maya, `${head}.${sig.slice(0, -2)}xx`))).toBe('409:time_unavailable')
    expect(await reason(book(maya, 'garbage-token-that-is-long-enough'))).toBe('409:time_unavailable')
    const stale = signSlot({ p: c.providerId, r: 'private', s: at(D, '09:00'), e: at(D, '10:00'), c: null, $: 9000, m: 60 }, Date.now() - 11 * 60_000)
    expect(await reason(book(maya, stale))).toBe('409:time_unavailable')
    expect(await count(`SELECT count(*)::int AS n FROM bookings`)).toBe(0)
    expect(await count(`SELECT count(*)::int AS n FROM offerings`)).toBe(0)
  })

  it('a coach-created session on the same time wins: bookTime then answers 409 and writes nothing', async () => {
    const { slug, c } = await coach()
    const maya = await makeUser('Maya')
    const token = slotAt(await read(slug), '11:00').slotToken
    await makeSeries(c, { kind: 'group', title: 'Clinic', startDate: D, startTime: '11:00', durationMinutes: 60, capacity: 4 })
    expect(await reason(book(maya, token))).toBe('409:time_unavailable')
    expect(await count(`SELECT count(*)::int AS n FROM offerings WHERE booked_from_availability`)).toBe(0)
  })

  it('a refusal after the lesson exists rolls the offering, session and booking all back', async () => {
    const { slug } = await coach()
    const maya = await makeUser('Maya')
    const token = slotAt(await read(slug), '12:00').slotToken
    expect(await reason(book(maya, token, { useCredit: true, method: null }))).toMatch(/^40[09]:/)
    expect(await count(`SELECT count(*)::int AS n FROM offerings`)).toBe(0)
    expect(await count(`SELECT count(*)::int AS n FROM sessions`)).toBe(0)
    expect(await count(`SELECT count(*)::int AS n FROM bookings`)).toBe(0)
  })

  it('spends one matching credit instead of charging, returns it on cancel, and refuses a credit plus a method', async () => {
    const { slug, c } = await coach()
    const maya = await makeUser('Maya')
    const pkg = await as(c)('packages.save', { name: '5 privates', credits: 5, priceCents: 40000, durationMinutes: 60, kinds: ['private'] })
    await payCheckout((await as(maya)('packages.buy', { packageId: pkg.id })).checkoutUrl)
    const token = slotAt(await read(slug), '09:00').slotToken
    expect(await reason(book(maya, token, { useCredit: true, method: 'venmo' }))).toBe('400:prepaid_with_method')
    const done = await book(maya, token, { useCredit: true, method: null })
    expect(done.booking).toMatchObject({ paymentStatus: 'credit' })
    expect((await as(maya)('credits.mine', {}))[0]).toMatchObject({ creditsUsed: 1 })
    await as(maya)('bookings.cancel', { bookingId: done.booking.id })
    expect((await as(maya)('credits.mine', {}))[0]).toMatchObject({ creditsUsed: 0 })
  })
})

describe('reopening a booked time', () => {
  const reopened = async (slug: string, time: string) => Boolean(slotAt(await read(slug), time))
  const sessionStatus = async () => (await db.query<{ status: string; ostatus: string }>(`SELECT s.status, o.status AS ostatus FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE o.booked_from_availability`))[0]

  it('a player cancel releases the empty marked lesson so the hour is open again', async () => {
    const { slug } = await coach()
    const maya = await makeUser('Maya')
    const done = await book(maya, slotAt(await read(slug), '10:00').slotToken)
    expect(await reopened(slug, '10:00')).toBe(false)
    await as(maya)('bookings.cancel', { bookingId: done.booking.id })
    expect(await sessionStatus()).toEqual({ status: 'cancelled', ostatus: 'archived' })
    expect(await reopened(slug, '10:00')).toBe(true)
    const again = await book(await makeUser('Sam'), slotAt(await read(slug), '10:00').slotToken)
    expect(again.booking.status).toBe('confirmed')
  })

  it('a coach cancel of the lesson and an expired card hold both reopen it', async () => {
    const { slug, c } = await coach()
    const [maya, sam] = [await makeUser('Maya'), await makeUser('Sam')]
    const a = await book(maya, slotAt(await read(slug), '09:00').slotToken)
    const sessionId = (await db.query<{ id: string }>(`SELECT session_id AS id FROM bookings WHERE id = $1`, [a.booking.id]))[0].id
    await as(c)('sessions.cancel', { sessionId, reason: 'Rain' } as never)
    expect(await reopened(slug, '09:00')).toBe(true)
    const held = await book(sam, slotAt(await read(slug), '11:00').slotToken, { method: 'card' })
    expect(held.booking.status).toBe('held')
    expect(await reopened(slug, '11:00')).toBe(false)
    await db.query(`UPDATE bookings SET hold_expires_at = now() - interval '1 minute' WHERE id = $1`, [held.booking.id])
    expect(await expireHolds(db)).toBeGreaterThan(0)
    expect(await reopened(slug, '11:00')).toBe(true)
    expect((await db.query<{ status: string }>(`SELECT s.status FROM sessions s WHERE s.starts_at = $1`, [at(D, '11:00')]))[0].status).toBe('cancelled')
  })

  it('a let-go held booking reopens the hour', async () => {
    const { slug } = await coach()
    const sam = await makeUser('Sam')
    const held = await book(sam, slotAt(await read(slug), '12:00').slotToken, { method: 'card' })
    await as(sam)('checkout.letGo', { bookingId: held.booking.id } as never)
    expect(await reopened(slug, '12:00')).toBe(true)
  })

  it('never touches an ordinary session, a live booking or an unmarked empty private session', async () => {
    const { slug, c } = await coach()
    const maya = await makeUser('Maya')
    const mine = await book(maya, slotAt(await read(slug), '09:00').slotToken)
    const { sessionIds: [plain] } = await makeSeries(c, { kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['venmo'], startDate: D, startTime: '12:00', durationMinutes: 60, visibility: 'invite' })
    const sam = await makeUser('Sam')
    const other = await book(sam, slotAt(await read(slug), '10:00').slotToken)
    await as(sam)('bookings.cancel', { bookingId: other.booking.id })
    expect((await db.query<{ status: string }>(`SELECT status FROM sessions WHERE id = $1`, [plain]))[0].status).toBe('scheduled')
    const stillMine = (await db.query<{ status: string; sstatus: string }>(`SELECT b.status, s.status AS sstatus FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.id = $1`, [mine.booking.id]))[0]
    expect(stillMine).toEqual({ status: 'confirmed', sstatus: 'scheduled' })
    expect(await reopened(slug, '12:00')).toBe(false)
    const sessionBefore = await db.query(`SELECT id, status FROM sessions ORDER BY id`)
    await read(slug)
    expect(await db.query(`SELECT id, status FROM sessions ORDER BY id`)).toEqual(sessionBefore)
  })

  it('the read projects a marked empty lesson as open without cancelling anything', async () => {
    const { slug } = await coach()
    const maya = await makeUser('Maya')
    const done = await book(maya, slotAt(await read(slug), '10:00').slotToken)
    await db.query(`UPDATE bookings SET status = 'cancelled' WHERE id = $1`, [done.booking.id])
    expect(await sessionStatus()).toMatchObject({ status: 'scheduled' })
    expect(await reopened(slug, '10:00')).toBe(true)
    expect(await sessionStatus()).toMatchObject({ status: 'scheduled' })
  })
})

describe('bookings.bookTime refusals', () => {
  it('the coach cannot book their own time, whatever their level, and nothing is written', async () => {
    const { slug, c } = await coach()
    const token = slotAt(await read(slug, {}, c), '10:00').slotToken
    expect(await reason(book(c, token))).toBe('403:own_session')
    expect(await count(`SELECT count(*)::int AS n FROM offerings WHERE booked_from_availability`)).toBe(0)
    expect(await count(`SELECT count(*)::int AS n FROM bookings`)).toBe(0)
  })

  it('a provider setting that changed after the read is the same neutral time_unavailable, with no provider instructions', async () => {
    const { slug, c } = await coach()
    const maya = await makeUser('Maya')
    const token = slotAt(await read(slug), '09:00').slotToken
    await db.query(`UPDATE providers SET offers_coaching = false WHERE id = $1`, [c.providerId])
    const turnedOff = await book(maya, token).catch((e) => e)
    expect(turnedOff).toMatchObject({ status: 409, details: { reason: 'time_unavailable' } })
    await db.query(`UPDATE providers SET offers_coaching = true, safety_status = 'none' WHERE id = $1`, [c.providerId])
    const dave = await makeUser('Dave Kim')
    const kid = await as(dave)('family.addJunior', { displayName: 'Mia Kim', birthDate: `${new Date().getUTCFullYear() - 9}-03-01`, guardianConsent: true, level: { tier: 'red_ball' } } as never) as { id: string }
    await db.query(`UPDATE providers SET safety_status = 'verified' WHERE id = $1`, [c.providerId])
    const kidToken = slotAt(await read(slug, { forPlayerId: kid.id }, dave), '10:00').slotToken
    await db.query(`UPDATE providers SET safety_status = 'none' WHERE id = $1`, [c.providerId])
    const junior = await book(dave, kidToken, { playerId: kid.id }).catch((e) => e)
    expect(junior).toMatchObject({ status: 409, details: { reason: 'time_unavailable' } })
    for (const e of [turnedOff, junior]) expect(JSON.stringify(e.message)).not.toMatch(/settings|safety|coaching/i)
    expect(await count(`SELECT count(*)::int AS n FROM offerings WHERE booked_from_availability`)).toBe(0)
    expect(await count(`SELECT count(*)::int AS n FROM bookings`)).toBe(0)
  })

  it('a refusal while placing the booking still comes back as its own answer (not time_unavailable)', async () => {
    const { slug, c } = await coach()
    const maya = await makeUser('Maya')
    const token = slotAt(await read(slug), '12:00').slotToken
    await db.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)`, [c.providerId, maya.userId])
    expect(await reason(book(maya, token))).toMatch(/^403:/)
  })
})

describe('the coach Invite path reuses availability.open slots with offerings.create', () => {
  it('a slot read on the coach\'s own page carries the court id, and its exact fields create the private time for a connected player as an invited booking', async () => {
    const { slug, c } = await coach()
    const maya = await makeUser('Maya')
    await as(maya)('clients.join', { code: await inviteCode(c) })
    const r = await read(slug, {}, c)
    const slot = slotAt(r, '11:00')
    expect(slot.courtId).toEqual(expect.any(String))
    const startsAt = new Date(slot.startsAt)
    const local = new Intl.DateTimeFormat('en-CA', { timeZone: r.timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(startsAt)
    const part = (t: string) => local.find((x) => x.type === t)!.value
    const made = await as(c)('offerings.create', {
      kind: 'private', title: 'Private lesson', capacity: 1, slotsPerDay: 1, priceCents: slot.priceCents, methods: ['venmo'],
      startDate: `${part('year')}-${part('month')}-${part('day')}`, startTime: `${part('hour')}:${part('minute')}`,
      durationMinutes: r.lengthMinutes!, courtId: slot.courtId, forPlayerId: maya.playerId,
    } as never) as { booking: { id: string; status: string } | null; sessionId: string | null }
    expect(made.booking).toMatchObject({ status: 'invited' })
    expect((await db.query<{ player_id: string }>(`SELECT player_id FROM bookings WHERE id = $1`, [made.booking!.id]))[0].player_id).toBe(maya.playerId)
    const [session] = await db.query<{ starts_at: Date; ends_at: Date }>(`SELECT starts_at, ends_at FROM sessions WHERE id = $1`, [made.sessionId])
    expect(session.starts_at.toISOString()).toBe(slot.startsAt)
    expect(session.ends_at.toISOString()).toBe(slot.endsAt)
    const again = slotAt(await read(slug, {}, c), '11:00')
    expect(again).toBeUndefined()
  })
})

describe('the slot token is opaque about the court', () => {
  it('its readable payload carries no court id, a deleted court is time_unavailable, and the booking uses the live court', async () => {
    const { slug } = await coach()
    const maya = await makeUser('Maya')
    const courtId = (await db.query<{ id: string }>(`SELECT id FROM courts WHERE name = 'Acorn Park'`))[0].id
    const r = await read(slug)
    const token = slotAt(r, '10:00').slotToken
    expect(Buffer.from(token.split('.')[0], 'base64url').toString('utf8')).not.toContain(courtId)
    expect(JSON.stringify(r)).not.toContain(courtId)
    const done = await book(maya, token)
    expect(done.booking.status).toBe('confirmed')
    expect((await db.query<{ court_id: string }>(`SELECT o.court_id FROM offerings o WHERE o.booked_from_availability`))[0].court_id).toBe(courtId)
    const other = slotAt(r, '12:00').slotToken
    await db.query(`DELETE FROM courts WHERE id = $1`, [courtId])
    expect(await reason(book(await makeUser('Sam'), other))).toBe('409:time_unavailable')
  })
})
