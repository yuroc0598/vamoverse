import { addDays, todayIn, weekdayOf } from '../src/lib/time'
import { runAs } from '../src/server/commands/run'
import type { ProviderActor } from '../src/server/commands/define'
import { paymentsMode } from '../src/server/config'
import { fixtureBusinessNow } from '../src/server/business-clock'
import { assertSelfPlayEnv } from './fixture-guard'
import { db, tx } from '../src/server/db'
import { newId } from '../src/server/ids'
import { addClient } from '../src/server/modules/clients/clients'
import { postUpdate } from '../src/server/modules/messaging/updates'
import { dayLabel } from '../src/server/modules/messaging/group-events'
import { postBookingMovedUpdate } from '../src/server/modules/bookings/booking-updates'
import { simulate } from '../src/server/modules/payments/simulator'
import sharp from 'sharp'
import { ensureActor, loadActor, type Actor } from '../src/server/modules/users/accounts'
import { devPrepare } from '../src/server/modules/users/auth'
import { seedConnectionAndDirectThread } from './seed-connections-threads'
import { setLevel } from '../src/server/modules/progress/progress'

export const CALENDAR_FIXTURE_NOW = '2026-12-01T00:25:00.000Z'
export const CALENDAR_FIXTURE_COACH = 'alex@demo.vamoverse.app'
const LAST_DAY = '2026-12-13'

async function account(email: string, name: string, phone: string): Promise<Actor> {
  const existing = await db.query<{ id: string }>(`SELECT id FROM users WHERE lower(email) = $1`, [email])
  const actor = await ensureActor(db, { id: existing[0]?.id ?? newId('usr'), email, name, phone })
  await devPrepare(db, actor.userId)
  return (await loadActor(db, actor.userId))!
}

const checkoutId = (url: string | null | undefined) => (url ? new URL(url).searchParams.get('id') : null)

export function assertCalendarFixtureEnv(env: NodeJS.ProcessEnv = process.env): void {
  assertSelfPlayEnv(env)
  if (paymentsMode() !== 'dev') throw new Error('Calendar fixture refused, nothing written: payments are not in dev mode.')
  if (fixtureBusinessNow()?.toISOString() !== CALENDAR_FIXTURE_NOW) {
    throw new Error(`Calendar fixture refused, nothing written: VAMO_FIXTURE_BUSINESS_NOW must be ${CALENDAR_FIXTURE_NOW}.`)
  }
}

export const STOCK_ALEX_OFFERINGS = [
  '3.5 Doubles Clinic', 'Cardio Tennis', 'Fall Junior Clinic', 'Junior Development (10–14)', 'Junior private lesson', 'Junior small group', 'Leo’s private lesson',
  'Maya’s private lesson', 'Olivia’s private lesson', 'Private lesson', 'Saturday Match Play', 'Small group lesson',
]
export const STOCK_ALEX_OFFERING_ROWS = 13
export const STOCK_ALEX_EVENTS = ['Fremont Open', 'Junior Camp', 'Summer Camp 2026', 'Winter Camp', 'Winter Junior Camp']
const MARKER_TITLE = 'Adult Advanced Group (UTR 6–8)'

const sameSet = (a: string[], b: string[]) => a.length === b.length && [...a].sort().every((v, i) => v === [...b].sort()[i])

async function stockAlex(): Promise<{ providerId: string; userId: string }> {
  const [row] = await db.query<{ providerId: string; userId: string }>(
    `SELECT pr.id AS "providerId", u.id AS "userId" FROM providers pr JOIN users u ON u.id = pr.user_id WHERE lower(u.email) = $1 AND u.phone = '+14155550101'`, [CALENDAR_FIXTURE_COACH])
  if (!row) throw new Error('Calendar fixture refused, nothing written: the stock coach alex@demo.vamoverse.app is missing; run the stock seed first.')
  return row
}

async function stockFootprint(providerId: string) {
  const offerings = await db.query<{ id: string; title: string }>(`SELECT id, title FROM offerings WHERE provider_id = $1`, [providerId])
  const events = await db.query<{ id: string; title: string }>(`SELECT id, title FROM events WHERE creator_provider_id = $1`, [providerId])
  return { offerings, events }
}

export async function removeStockAlexCalendar(providerId: string): Promise<{ offerings: number; sessions: number; bookings: number; events: number }> {
  const { offerings, events } = await stockFootprint(providerId)
  if (offerings.length !== STOCK_ALEX_OFFERING_ROWS || !sameSet([...new Set(offerings.map((o) => o.title))], STOCK_ALEX_OFFERINGS)) {
    throw new Error('Calendar fixture stopped, nothing written: Alex\'s offerings are not the stock seed\'s.')
  }
  if (!sameSet(events.map((e) => e.title), STOCK_ALEX_EVENTS)) throw new Error('Calendar fixture stopped, nothing written: Alex\'s events are not the stock seed\'s.')
  return tx(async (t) => {
    const sessions = (await t.query<{ n: number }>(`SELECT count(*)::int AS n FROM sessions WHERE provider_id = $1 AND offering_id = ANY($2)`, [providerId, offerings.map((o) => o.id)]))[0].n
    const bookings = (await t.query<{ n: number }>(`SELECT count(*)::int AS n FROM bookings WHERE provider_id = $1 AND offering_id = ANY($2)`, [providerId, offerings.map((o) => o.id)]))[0].n
    const total = (await t.query<{ n: number }>(`SELECT count(*)::int AS n FROM sessions WHERE provider_id = $1`, [providerId]))[0].n
    if (sessions !== total) throw new Error('Calendar fixture stopped, nothing written: Alex has sessions that belong to no stock offering.')
    await t.query(`DELETE FROM events WHERE id = ANY($1)`, [events.map((e) => e.id)])
    await t.query(`DELETE FROM offerings WHERE id = ANY($1)`, [offerings.map((o) => o.id)])
    return { offerings: offerings.length, sessions, bookings, events: events.length }
  })
}

export const CALENDAR_FIXTURE_SHAPE = {
  sessions: 34, bookings: 125, offerings: 20, events: 0,
  sessionsByTitle: {
    '3.5 Doubles Clinic': 2, 'Adult Advanced Group (UTR 6–8)': 2, 'Cardio Tennis': 2, 'Group lesson': 4, 'Junior Development': 1, 'Junior Development (10–14)': 4,
    'Junior Match Play (10–14)': 2, 'Little Aces (6–9)': 3, 'Olivia’s private lesson': 1, 'Private lesson': 11, 'Saturday Match Play': 2,
  } as Record<string, number>,
}

export type FixtureShape = { sessions: number; bookings: number; offerings: number; events: number; sessionsByTitle: Record<string, number> }

const shapeKey = (s: FixtureShape) =>
  JSON.stringify({ sessions: s.sessions, bookings: s.bookings, offerings: s.offerings, events: s.events,
    sessionsByTitle: Object.fromEntries(Object.entries(s.sessionsByTitle).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) })

export const sameShape = (a: FixtureShape, b: FixtureShape): boolean => shapeKey(a) === shapeKey(b)

// Rich-or-richer: the world is already composed when every RICH count is met or exceeded.
// Coverage fixtures (camp-adjacent singles, second cardio, reschedule slots) legitimately add
// sessions/bookings on top, so re-entry must not demand exact equality.
export const shapeCovers = (a: FixtureShape, b: FixtureShape): boolean =>
  a.sessions >= b.sessions && a.bookings >= b.bookings && a.offerings >= b.offerings && a.events >= b.events &&
  Object.entries(b.sessionsByTitle).every(([title, n]) => (a.sessionsByTitle[title] ?? 0) >= n)

export async function currentShape(providerId: string) {
  const one = async (sql: string) => (await db.query<{ n: number }>(sql, [providerId]))[0].n
  const byTitle = await db.query<{ title: string; n: number }>(
    `SELECT o.title, count(*)::int AS n FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.provider_id = $1 GROUP BY o.title ORDER BY o.title`, [providerId])
  return {
    sessions: await one(`SELECT count(*)::int AS n FROM sessions WHERE provider_id = $1`),
    bookings: await one(`SELECT count(*)::int AS n FROM bookings WHERE provider_id = $1`),
    offerings: await one(`SELECT count(*)::int AS n FROM offerings WHERE provider_id = $1`),
    events: await one(`SELECT count(*)::int AS n FROM events WHERE creator_provider_id = $1`),
    sessionsByTitle: Object.fromEntries(byTitle.map((r) => [r.title, r.n])),
  }
}

type Pay = 'venmo' | 'zelle'
interface Person { key: string; name: string; email: string; phone: string }
interface Kid { key: string; name: string; guardian: string; born: string; gender: 'male' | 'female' }

const ADULTS: Person[] = [
  { key: 'maya', name: 'Maya Chen', email: 'maya@demo.vamoverse.app', phone: '+14155550103' },
  { key: 'sarah', name: 'Sarah Patel', email: 'sarah.calendar@demo.vamoverse.app', phone: '+14155550391' },
  { key: 'ken', name: 'Ken Ito', email: 'ken.calendar@demo.vamoverse.app', phone: '+14155550392' },
  { key: 'dave', name: 'Dave Kim', email: 'dave@demo.vamoverse.app', phone: '+14155550393' },
  { key: 'sam', name: 'Sam Okafor', email: 'sam@demo.vamoverse.app', phone: '+14155550102' },
  ...[['tina', 'Tina Ruiz'], ['omar', 'Omar Haddad'], ['grace', 'Grace Ho'], ['jon', 'Jon Reyes'], ['ana', 'Ana Silva'], ['raj', 'Raj Mehta'], ['li', 'Li Na Wong'], ['eve', 'Eve Martin'],
    ['tim', 'Tim Brooks'], ['sue', 'Sue Kim'], ['kate', 'Kate Moss'], ['nina', 'Nina Shah'], ['dana', 'Dana Cole'], ['jin', 'Jin Park'], ['rosa', 'Rosa Lopez'], ['amy', 'Amy Wu'],
  ].map(([key, name], i) => ({ key, name, email: `${key}.calendar@demo.vamoverse.app`, phone: `+141555503${String(i + 1).padStart(2, '0')}` })),
]

const year = (age: number) => `${2026 - age}-03-15`
const KIDS: Kid[] = [
  { key: 'noah', name: 'Noah Kim', guardian: 'dave', born: year(13), gender: 'male' }, { key: 'leo', name: 'Leo Kim', guardian: 'dave', born: year(9), gender: 'male' },
  { key: 'ava', name: 'Ava Patel', guardian: 'sarah', born: year(11), gender: 'female' }, { key: 'ethan', name: 'Ethan Ito', guardian: 'ken', born: year(12), gender: 'male' },
  { key: 'ben', name: 'Ben Ito', guardian: 'ken', born: year(7), gender: 'male' }, { key: 'lily', name: 'Lily Shah', guardian: 'nina', born: year(11), gender: 'female' },
  { key: 'ryan', name: 'Ryan Cole', guardian: 'dana', born: year(12), gender: 'male' }, { key: 'max', name: 'Max Cole', guardian: 'dana', born: year(6), gender: 'male' },
  { key: 'zoe', name: 'Zoe Park', guardian: 'jin', born: year(11), gender: 'female' }, { key: 'mia', name: 'Mia Lopez', guardian: 'rosa', born: year(8), gender: 'female' },
  { key: 'chloe', name: 'Chloe Wu', guardian: 'amy', born: year(8), gender: 'female' },
]

const FIRST_DAY = '2026-11-30'
const firstOn = (weekdays: number[], from = FIRST_DAY) => {
  for (let i = 0; i < 7; i++) { const d = addDays(from, i); if (weekdays.includes(weekdayOf(d))) return d }
  throw new Error('no weekday')
}

interface Series {
  title: string; kind: 'group' | 'private'; capacity: number; priceCents: number; startTime: string; minutes: number; weekdays: number[]
  court: string; audience: 'adults' | 'juniors' | 'all'; roster: { who: string; pay?: Pay; unpaid?: boolean }[]; wait?: string[]
}

const adult = (who: string, pay: Pay = 'venmo', unpaid = false) => ({ who, pay, unpaid })
const FTC = 'Fremont Tennis Center'
const SERIES: Series[] = [
  { title: 'Junior Development (10–14)', kind: 'group', capacity: 8, priceCents: 3500, startTime: '16:00', minutes: 90, weekdays: [2, 4], court: FTC, audience: 'juniors',
    roster: [adult('noah'), adult('ava', 'venmo', true), adult('ethan'), adult('lily'), adult('ryan'), adult('zoe')] },
  { title: '3.5 Doubles Clinic', kind: 'group', capacity: 8, priceCents: 4000, startTime: '18:00', minutes: 90, weekdays: [3], court: FTC, audience: 'adults',
    roster: [adult('maya'), adult('sarah'), adult('ken'), adult('tina'), adult('omar', 'venmo', true), adult('grace')] },
  { title: 'Little Aces (6–9)', kind: 'group', capacity: 6, priceCents: 3000, startTime: '09:00', minutes: 60, weekdays: [0], court: 'Central Park Courts', audience: 'juniors',
    roster: [adult('leo'), adult('mia'), adult('ben'), adult('chloe'), adult('max')] },
  { title: 'Saturday Match Play', kind: 'group', capacity: 8, priceCents: 4000, startTime: '11:00', minutes: 90, weekdays: [6], court: FTC, audience: 'adults',
    roster: ['jon', 'ana', 'raj', 'li', 'eve', 'tim', 'sue', 'grace'].map((w) => adult(w, w === 'sue' ? 'zelle' : 'venmo')), wait: ['kate', 'maya'] },
  { title: 'Cardio Tennis', kind: 'group', capacity: 10, priceCents: 2500, startTime: '18:00', minutes: 60, weekdays: [5], court: FTC, audience: 'adults',
    roster: [adult('tina'), adult('omar', 'venmo', true), adult('grace'), adult('eve'), adult('tim'), adult('sue', 'zelle'), adult('kate')] },
  { title: 'Group lesson', kind: 'group', capacity: 2, priceCents: 5500, startTime: '18:00', minutes: 60, weekdays: [4], court: FTC, audience: 'adults', roster: [adult('maya'), adult('grace')] },
  { title: 'Group lesson', kind: 'group', capacity: 2, priceCents: 5500, startTime: '14:00', minutes: 60, weekdays: [6], court: FTC, audience: 'juniors', roster: [adult('noah'), adult('leo')] },
  { title: 'Junior Match Play (10–14)', kind: 'group', capacity: 8, priceCents: 3500, startTime: '09:00', minutes: 90, weekdays: [6], court: FTC, audience: 'juniors',
    roster: [adult('ava', 'venmo', true), adult('ethan'), adult('zoe'), adult('lily'), adult('ryan')] },
  { title: 'Private lesson', kind: 'private', capacity: 1, priceCents: 9000, startTime: '07:00', minutes: 60, weekdays: [5], court: FTC, audience: 'all', roster: [adult('sam')] },
]

async function ensureCourtActive(runner: ReturnType<typeof runAs>, courtId: string, name: string, active: boolean): Promise<void> {
  const [row] = await db.query<{ active: boolean }>(`SELECT active FROM courts WHERE id = $1`, [courtId])
  if (row && row.active !== active) await runner('courts.save', { id: courtId, name, active })
}

export async function seedCalendarFixture(): Promise<boolean> {
  assertCalendarFixtureEnv()
  const stock = await stockAlex()
  const marker = await db.query(`SELECT 1 FROM offerings WHERE provider_id = $1 AND title = $2`, [stock.providerId, MARKER_TITLE])
  if (marker.length) {
    const shape = await currentShape(stock.providerId)
    if (!sameShape(shape, CALENDAR_FIXTURE_SHAPE)) throw new Error('Calendar fixture stopped: Alex has the fixture marker but not the fixture calendar; reset to a fresh disposable database and rerun the composer.')
    return false
  }
  await removeStockAlexCalendar(stock.providerId)
  const alex = (await loadActor(db, stock.userId)) as ProviderActor
  const coach = runAs(alex)
  const courtId = async (name: string, address?: string) => {
    const [row] = await db.query<{ id: string }>(`SELECT id FROM courts WHERE provider_id = $1 AND name = $2 ORDER BY created_at LIMIT 1`, [alex.providerId, name])
    return row?.id ?? (await coach('courts.save', { name, ...(address ? { address } : {}) })).id
  }
  const courts = new Map<string, string>()
  for (const [name, address] of [[FTC, undefined], ['Central Park Courts', '1 Central Park Dr, Fremont, CA'], ['Court 4 · Fremont Tennis Center', undefined]] as const) courts.set(name, await courtId(name, address))
  for (const name of [FTC, 'Central Park Courts'] as const) await ensureCourtActive(coach, courts.get(name)!, name, true)
  const people = new Map<string, Actor>()
  for (const p of ADULTS) {
    const existing = await account(p.email, p.name, p.phone)
    people.set(p.key, existing.onboarded ? existing : (await runAs(existing)('onboarding.complete', {
      displayName: p.name, adult: true, offersCoaching: false, offersHitting: false, playsTennis: true, level: { ntrp: 3.5 }, booksForKids: false, kids: [],
    }))!.actor)
  }
  const kids = new Map<string, string>()
  await db.query(`UPDATE players SET ntrp = 3.0 WHERE user_id = (SELECT id FROM users WHERE email = 'omar.calendar@demo.vamoverse.app') AND guardian_user_id IS NULL`)
  await db.query(`UPDATE users SET city = 'Fremont' WHERE email = 'omar.calendar@demo.vamoverse.app'`)
  await db.query(`UPDATE users SET city = 'San Jose' WHERE email = 'ken.calendar@demo.vamoverse.app'`)
  await db.query(`UPDATE users SET city = 'Fremont' WHERE email = 'sarah.calendar@demo.vamoverse.app'`)
  for (const k of KIDS) {
    const guardian = people.get(k.guardian)!
    const [found] = await db.query<{ id: string }>(`SELECT id FROM players WHERE guardian_user_id = $1 AND display_name = $2 AND removed_at IS NULL`, [guardian.userId, k.name])
    kids.set(k.key, found?.id ?? (await runAs(guardian)('family.addJunior', { displayName: k.name, birthDate: k.born, gender: k.gender, guardianConsent: true, level: { tier: 'green_ball' } }))!.id)
    await db.query(`UPDATE players SET tier = 'green_ball' WHERE id = $1 AND tier IS NULL`, [kids.get(k.key)])
  }
  const book = async (sessionId: string, who: string, pay: Pay, unpaid = false) => {
    const kid = KIDS.find((k) => k.key === who)
    const actor = people.get(kid ? kid.guardian : who)!
    const done = await runAs(actor)('bookings.create', { sessionId, ...(kid ? { playerIds: [kids.get(kid.key)!] } : {}), method: pay })
    if (!unpaid && done.booking.status === 'confirmed') await coach('bookings.markPaid', { bookingId: done.booking.id, method: pay })
    return done.booking
  }
  const sessionsOf = async (offeringId: string) => (await db.query<{ id: string; date: string }>(
    `SELECT s.id, to_char(s.starts_at AT TIME ZONE 'America/Los_Angeles', 'YYYY-MM-DD') AS date FROM sessions s WHERE s.offering_id = $1 AND s.status = 'scheduled' ORDER BY s.starts_at`, [offeringId]))
  const base = { holidays: 'keep' as const, methods: ['card', 'venmo', 'zelle'] as ('card' | 'venmo' | 'zelle')[], allowOverlap: true }
  const ftc = courts.get(FTC)!
  const maya = people.get('maya')!

  const adv = await coach('offerings.create', { ...base, kind: 'group', title: MARKER_TITLE, capacity: 8, priceCents: 4500, audience: 'adults', courtId: ftc,
    startDate: FIRST_DAY, repeatWeekdays: [1], endDate: LAST_DAY, startTime: '19:00', durationMinutes: 90 })
  const mayaPrivate = await coach('offerings.create', { ...base, kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, cardTiming: 'after_session', acceptsCredits: true, audience: 'all', courtId: ftc,
    startDate: FIRST_DAY, repeatWeekdays: [1], endDate: LAST_DAY, startTime: '17:00', durationMinutes: 60 })
  const made = new Map<string, { id: string; sessions: { id: string; date: string }[] }>()
  for (const def of SERIES) {
    const created = await coach('offerings.create', { ...base, kind: def.kind, title: def.title, capacity: def.capacity, priceCents: def.priceCents, audience: def.audience, courtId: courts.get(def.court)!,
      startDate: firstOn(def.weekdays, def.title === 'Little Aces (6–9)' ? '2026-12-06' : FIRST_DAY), repeatWeekdays: def.weekdays, endDate: LAST_DAY, startTime: def.startTime, durationMinutes: def.minutes })
    made.set(`${def.title}|${def.startTime}`, { id: created.offering.id, sessions: await sessionsOf(created.offering.id) })
  }
  const SINGLES: { key: string; title: string; date: string; time: string; minutes: number; price: number; court: string; who: string; unpaid: boolean; kind?: 'private' | 'group'; audience?: 'all' | 'juniors' }[] = [
    { key: 'refund', title: 'Private lesson', date: '2026-12-03', time: '15:00', minutes: 60, price: 3500, court: FTC, who: 'leo', unpaid: false },
    { key: 'mayaCancelled', title: 'Private lesson', date: '2026-12-03', time: '16:00', minutes: 60, price: 3500, court: FTC, who: 'maya', unpaid: false },
    { key: 'claimed', title: 'Private lesson', date: '2026-12-03', time: '18:00', minutes: 60, price: 3500, court: FTC, who: 'leo', unpaid: true },
    { key: 'noahCourt4', title: 'Junior Development', date: '2026-12-02', time: '16:30', minutes: 90, price: 3500, court: 'Court 4 · Fremont Tennis Center', who: 'noah', unpaid: false, kind: 'private', audience: 'juniors' },
    { key: 'noahUnpaid', title: 'Private lesson', date: '2026-12-04', time: '16:00', minutes: 60, price: 3500, court: FTC, who: 'noah', unpaid: true },
    { key: 'leoUnpaid', title: 'Private lesson', date: '2026-12-05', time: '11:00', minutes: 60, price: 3500, court: FTC, who: 'leo', unpaid: true },
    { key: 'mayaMorning', title: 'Private lesson', date: '2026-12-04', time: '09:00', minutes: 60, price: 9000, court: FTC, who: 'maya', unpaid: false },
  ]
  const singles = new Map<string, { sessionId: string; who: string; unpaid: boolean }>()
  for (const x of SINGLES) {
    const created = await coach('offerings.create', { ...base, kind: x.kind ?? 'private', title: x.title, capacity: 1, priceCents: x.price, audience: x.audience ?? 'all', courtId: courts.get(x.court)!, startDate: x.date, startTime: x.time, durationMinutes: x.minutes })
    singles.set(x.key, { sessionId: (await sessionsOf(created.offering.id))[0].id, who: x.who, unpaid: x.unpaid })
  }

  const [pack] = await db.query<{ id: string }>(`SELECT id FROM packages WHERE provider_id = $1 AND active ORDER BY created_at LIMIT 1`, [alex.providerId])
  const bought = await runAs(maya)('packages.buy', { packageId: pack.id })
  const checkout = checkoutId(bought.checkoutUrl)
  if (checkout) await simulate(db, 'checkout', checkout)
  const bookings = new Map<string, string>()
  for (const [key, x] of singles) bookings.set(key, (await book(x.sessionId, x.who, 'venmo', x.unpaid)).id)
  for (const x of await sessionsOf(mayaPrivate.offering.id)) {
    if (x.date === FIRST_DAY) await runAs(maya)('bookings.create', { sessionId: x.id, useCredit: true })
    else await book(x.id, 'maya', 'venmo')
  }
  for (const x of await sessionsOf(adv.offering.id)) {
    for (const who of ['jon', 'ana', 'raj', 'li', 'eve', 'tim', 'sue']) await book(x.id, who, who === 'sue' ? 'zelle' : 'venmo')
  }
  for (const def of SERIES) {
    for (const x of made.get(`${def.title}|${def.startTime}`)!.sessions) {
      for (const r of def.roster) await book(x.id, r.who, r.pay ?? 'venmo', r.unpaid)
      for (const who of def.wait ?? []) await book(x.id, who, 'venmo', true)
    }
  }
  await runAs(people.get('dave')!)('bookings.markSent', { bookingId: bookings.get('claimed')!, method: 'venmo' })
  // Olivia Martinez: exactly one past attended lesson, pinned to Oct 14 (47 days before the Nov-30 clock) so the lapse chip counts her.
  // (Seed-data's Olivia booking is wiped with the stock footprint; rebuild it here on the absolute fixture date.)
  const olivia = await account('olivia@demo.vamoverse.app', 'Olivia Martinez', '+14155550109')
  const oliviaLesson = await coach('offerings.create', { holidays: 'keep',
    kind: 'private', title: 'Olivia’s private lesson', capacity: 1, priceCents: 9000, methods: ['cash'], courtId: ftc,
    startDate: '2026-12-03', startTime: '10:00', durationMinutes: 60, allowOverlap: true,
  })
  const oliviaBooked = await runAs(olivia)('bookings.create', { sessionId: oliviaLesson.sessionId!, method: 'cash' })
  await coach('bookings.markPaid', { bookingId: oliviaBooked.booking.id, method: 'cash' })
  await db.query(`UPDATE sessions SET starts_at = '2026-10-14 10:00:00-07:00', ends_at = '2026-10-14 11:00:00-07:00', status = 'completed' WHERE id = $1`, [oliviaLesson.sessionId])
  await db.query(`UPDATE offerings SET start_date = '2026-10-14', start_time = '10:00' WHERE id = $1`, [oliviaLesson.offering.id])
  await db.query(`UPDATE bookings SET status = 'attended', payment_status = 'paid_external' WHERE id = $1`, [oliviaBooked.booking.id])
  await coach('offerings.create', { ...base, kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, audience: 'all', courtId: ftc, startDate: '2026-12-03', startTime: '19:00', durationMinutes: 60, forPlayerId: maya.playerId })

  const jd = made.get('Junior Development (10–14)|16:00')!
  const movedId = jd.sessions.find((x) => x.date === '2026-12-01')!.id
  await tx(async (t) => {
    await t.query(`UPDATE bookings SET moved_from = (SELECT starts_at FROM sessions WHERE id = $1), moved_by_coach = true, moved_at = $2, move_answered_at = NULL, move_reminded_at = NULL
      WHERE session_id = $1 AND status = 'confirmed'`, [movedId, new Date(CALENDAR_FIXTURE_NOW)])
    await t.query(`UPDATE sessions SET starts_at = starts_at + interval '30 minutes', ends_at = ends_at + interval '30 minutes' WHERE id = $1`, [movedId])
  })
  const cancelAt = async (sessionId: string) => {
    // The session is in the past relative to the real clock, so shift it
    // forward to cancel, then shift back. The cancel renders update bodies
    // while shifted (wrong weekday, e.g. 'Sun, Dec 2' for a Wednesday), so
    // re-label stored update bodies at the true date afterwards.
    const [s] = await db.query<{ startsAt: Date; timezone: string }>(
      `SELECT s.starts_at AS "startsAt", o.timezone FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $1`, [sessionId])
    const now = fixtureBusinessNow() ?? new Date()
    const trueLabel = dayLabel(new Date(s.startsAt), s.timezone, 'short', now)
    await db.query(`UPDATE sessions SET starts_at = starts_at + interval '3 years', ends_at = ends_at + interval '3 years' WHERE id = $1`, [sessionId])
    const [sh] = await db.query<{ startsAt: Date }>(`SELECT starts_at AS "startsAt" FROM sessions WHERE id = $1`, [sessionId])
    const shiftedLabel = dayLabel(new Date(sh.startsAt), s.timezone, 'short', now)
    await coach('sessions.cancel', { sessionId })
    await db.query(`UPDATE sessions SET starts_at = starts_at - interval '3 years', ends_at = ends_at - interval '3 years' WHERE id = $1`, [sessionId])
    if (shiftedLabel !== trueLabel) {
      const bookingIds = (await db.query<{ id: string }>(`SELECT id FROM bookings WHERE session_id = $1`, [sessionId])).map((b) => b.id)
      await db.query(
        `UPDATE messages SET body = REPLACE(body, $1, $2)
         WHERE kind = 'update' AND ((subject_type = 'session' AND subject_id = $3) OR (subject_type = 'booking' AND subject_id = ANY($4::text[])))`,
        [shiftedLabel, trueLabel, sessionId, bookingIds])
    }
  }
  await cancelAt(made.get('3.5 Doubles Clinic|18:00')!.sessions.find((x) => x.date === '2026-12-02')!.id)
  await cancelAt(singles.get('refund')!.sessionId)
  await cancelAt(singles.get('mayaCancelled')!.sessionId)

  const aces = made.get('Little Aces (6–9)|09:00')!
  const columns = (await db.query<{ column_name: string }>(`SELECT column_name FROM information_schema.columns WHERE table_name = 'sessions' ORDER BY ordinal_position`)).map((c) => c.column_name)
    .filter((c) => !['id', 'starts_at', 'ends_at'].includes(c))
  await db.query(`INSERT INTO sessions (id, starts_at, ends_at, ${columns.join(', ')})
    SELECT $2, starts_at - interval '7 days', ends_at - interval '7 days', ${columns.join(', ')} FROM sessions WHERE id = $1`, [aces.sessions[0].id, newId('ses')])

  const maria = await account('maria.calendar@demo.vamoverse.app', 'Maria Lopez', '+14155550398')
  const mariaActor = (maria.onboarded ? maria : (await runAs(maria)('onboarding.complete', {
    displayName: 'Maria Lopez', adult: true, offersCoaching: true, offersHitting: false, playsTennis: false, booksForKids: false, kids: [],
  }))!.actor) as ProviderActor
  const mariaCoach = runAs(mariaActor)
  await mariaCoach('payouts.connect', {})
  await simulate(db, 'connect', mariaActor.providerId)
  await db.query(`UPDATE providers SET safety_status = 'verified', pay_setup_at = now(), timezone = 'America/Los_Angeles' WHERE id = $1`, [mariaActor.providerId])
  await mariaCoach('payHow.update', { takesCash: true, venmoHandle: 'maria-calendar-tennis' })
  await db.query(`UPDATE players SET utr_singles = 10.1 WHERE user_id = $1 AND guardian_user_id IS NULL`, [mariaActor.userId])
  await db.query(`UPDATE users SET city = 'Mission Hills' WHERE id = $1`, [mariaActor.userId])
  const mission = await mariaCoach('courts.save', { name: 'Mission Hills Park', address: '1 Mission Hills Rd, Fremont, CA' })
  await ensureCourtActive(mariaCoach, mission.id, 'Mission Hills Park', false)
  const lessons = await mariaCoach('offerings.create', { ...base, methods: ['card', 'venmo'], kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 10000, audience: 'all', courtId: mission.id,
    startDate: '2026-12-05', repeatWeekdays: [6], endDate: LAST_DAY, startTime: '13:00', durationMinutes: 60 })
  for (const x of await sessionsOf(lessons.offering.id)) {
    const mine = await runAs(alex)('bookings.create', { sessionId: x.id, method: 'venmo' })
    await mariaCoach('bookings.markPaid', { bookingId: mine.booking.id, method: 'venmo' })
  }
  return true
}

const CLINIC_THREAD_OFFERING = '3.5 Doubles Clinic'
const CLINIC_THREAD_SCRIPT: { email: string; body: string }[] = [
  { email: 'maya@demo.vamoverse.app', body: "Is Wednesday's clinic still on? Can we start with serves?" },
  { email: CALENDAR_FIXTURE_COACH, body: 'Yes, see you Wednesday at 6. We will start with serves, then doubles patterns.' },
  { email: 'sarah.calendar@demo.vamoverse.app', body: 'I will be there too. Happy to start with serves.' },
]

export async function seedClinicThreadBackAndForth(): Promise<{ threadId: string; posted: number }> {
  assertCalendarFixtureEnv()
  const stock = await stockAlex()
  const alex = (await loadActor(db, stock.userId)) as ProviderActor
  const [offering] = await db.query<{ id: string }>(`SELECT id FROM offerings WHERE provider_id = $1 AND title = $2 ORDER BY created_at LIMIT 1`, [stock.providerId, CLINIC_THREAD_OFFERING])
  if (!offering) throw new Error('Clinic thread fixture stopped: the 3.5 Doubles Clinic offering is missing.')
  const [session] = await db.query<{ id: string }>(
    `SELECT s.id FROM sessions s WHERE s.offering_id = $1 AND s.status = 'scheduled' ORDER BY s.starts_at LIMIT 1`, [offering.id])
  if (!session) throw new Error('Clinic thread fixture stopped: the 3.5 Doubles Clinic has no scheduled date.')
  const { threadId } = await runAs(alex)('messages.start', { sessionId: session.id })
  const have = new Set((await db.query<{ body: string }>(`SELECT body FROM messages WHERE conversation_id = $1`, [threadId])).map((m) => m.body))
  let posted = 0
  for (const line of CLINIC_THREAD_SCRIPT) {
    if (have.has(line.body)) continue
    const [found] = await db.query<{ id: string }>(`SELECT id FROM users WHERE lower(email) = $1`, [line.email])
    if (!found) throw new Error(`Clinic thread fixture stopped: ${line.email} is missing; earlier lines may already be posted.`)
    await runAs(await loadActor(db, found.id))('messages.send', { threadId, body: line.body })
    posted += 1
  }
  return { threadId, posted }
}

export async function seedJDThreadUpdates(guardianEmail = 'dave@demo.vamoverse.app'): Promise<{ threadId: string; posted: number }> {
  assertCalendarFixtureEnv()
  const [offering] = await db.query<{ id: string; providerId: string }>(
    `SELECT id, provider_id AS "providerId" FROM offerings WHERE title = 'Junior Development (10–14)' AND kind = 'group' ORDER BY created_at LIMIT 1`)
  // Partial test worlds have no JD offering: skip (the lane checker verifies
  // the real lane carries the updates).
  if (!offering) return { threadId: '', posted: 0 }
  const [coachUser] = await db.query<{ userId: string }>(`SELECT user_id AS "userId" FROM providers WHERE id = $1`, [offering.providerId])
  const coachActor = (await loadActor(db, coachUser.userId)) as ProviderActor
  // Lane clock, not wall clock: fixtures live Dec 1–10 under business now
  // 2026-12-01T00:25Z, so SQL now() (real date) would early-return on lanes
  // booted after ~Dec 11 and post nothing.
  const nowIso = (fixtureBusinessNow() ?? new Date()).toISOString()
  const [ses] = await db.query<{ id: string; startsAt: Date; timezone: string }>(
    `SELECT s.id, s.starts_at AS "startsAt", o.timezone FROM sessions s JOIN offerings o ON o.id = s.offering_id
     WHERE s.offering_id = $1 AND s.status = 'scheduled' AND s.starts_at > $2::timestamptz + interval '1 day'
     ORDER BY (SELECT count(*) FROM bookings b WHERE b.session_id = s.id AND b.status <> 'cancelled') DESC, s.starts_at LIMIT 1`, [offering.id, nowIso])
  if (!ses) return { threadId: '', posted: 0 }
  const { threadId } = await runAs(coachActor)('messages.start', { sessionId: ses.id })
  // Group updates need booked recipients. Prefer a session that already has
  // bookings (no new rows on full lanes); otherwise seat one junior.
  const [seated] = await db.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM bookings WHERE session_id = $1 AND status <> 'cancelled'`, [ses.id])
  if (!seated.n) {
    const [guardian] = await db.query<{ id: string }>(`SELECT id FROM users WHERE lower(email) = $1`, [guardianEmail.toLowerCase()])
    if (guardian) {
      const actor = await loadActor(db, guardian.id)
      const [kid] = await db.query<{ id: string }>(`SELECT id FROM players WHERE guardian_user_id = $1 AND removed_at IS NULL ORDER BY id LIMIT 1`, [guardian.id])
      if (actor && kid) {
        await runAs(actor)('bookings.create', { sessionId: ses.id, playerIds: [kid.id], method: 'venmo' })
      }
    }
  }
  const have = await db.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM messages WHERE conversation_id = $1 AND kind = 'update' AND update_kind = 'lesson_moved'`, [threadId])
  if (have[0].n >= 4) return { threadId, posted: 0 }
  // Two move forth-and-back pairs (net-zero time change): the first pair is
  // backdated a day for the date chip, the second stays for today's run.
  const hhmm = (d: Date, tz: string) =>
    new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false }).format(d)
  const t0 = new Date(ses.startsAt).getTime()
  const plus30 = hhmm(new Date(t0 + 30 * 60000), ses.timezone)
  const back = hhmm(new Date(t0), ses.timezone)
  const move = (startTime: string) => runAs(coachActor)('sessions.move', { sessionId: ses.id, startTime })
  await move(plus30)
  await move(back)
  await move(plus30)
  await move(back)
  const pair = await db.query<{ id: string }>(
    `SELECT id FROM messages WHERE conversation_id = $1 AND kind = 'update' AND update_kind = 'lesson_moved' AND event_key LIKE $2 ORDER BY created_at, id LIMIT 2`,
    [threadId, `lesson_moved:${ses.id}:%`])
  if (pair.length === 2) {
    await db.query(`UPDATE messages SET created_at = created_at - interval '1 day' WHERE id = ANY($1::text[])`, [pair.map((r) => r.id)])
  }
  const [done] = await db.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM messages WHERE conversation_id = $1 AND kind = 'update' AND update_kind = 'lesson_moved'`, [threadId])
  return { threadId, posted: done.n }
}

export async function seedDaveBio(): Promise<void> {
  const [dave] = await db.query<{ id: string }>(`SELECT id FROM users WHERE email = 'dave@demo.vamoverse.app'`)
  if (!dave) throw new Error('Dave fixture stopped: dave@demo.vamoverse.app is missing; run the base seed first.')
  const actor = (await loadActor(db, dave.id))!
  await runAs(actor)('account.update', { aboutMe: 'Parent of Noah and Leo. I manage their tennis from here.' })
}

export async function seedSamBioCourts(): Promise<void> {
  const [sam] = await db.query<{ id: string }>(`SELECT id FROM users WHERE email = 'sam@demo.vamoverse.app'`)
  if (!sam) throw new Error('Sam fixture stopped: sam@demo.vamoverse.app is missing; run the base seed first.')
  const actor = (await loadActor(db, sam.id))!
  if (!actor.providerId) throw new Error('Sam fixture stopped: Sam is not a provider.')
  await runAs(actor)('account.update', { aboutMe: 'Paid hitting partner in Fremont. UTR 10.5 singles. Bring your rally shoes.' })
  for (const name of ['Fremont Tennis Center', 'Central Park Courts']) {
    await runAs(actor)('courts.save', { name })
  }
}

export async function seedMayaCardioDue(): Promise<{ sessionId: string; bookingId: string }> {
  assertCalendarFixtureEnv()
  const [a] = await db.query<{ id: string; userId: string }>(
    `SELECT pr.id AS id, u.id AS "userId" FROM providers pr JOIN users u ON u.id = pr.user_id WHERE lower(u.email) = 'alex@demo.vamoverse.app'`)
  if (!a) throw new Error('Cardio-due fixture stopped: the stock coach alex@demo.vamoverse.app is missing.')
  const alex = (await loadActor(db, a.userId)) as ProviderActor
  const [offering] = await db.query<{ id: string }>(
    `SELECT id FROM offerings WHERE provider_id = $1 AND title = 'Cardio Tennis' ORDER BY created_at LIMIT 1`, [a.id])
  if (!offering) throw new Error('Cardio-due fixture stopped: Cardio Tennis is missing.')
  const [session] = await db.query<{ id: string }>(
    `SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' AND (starts_at AT TIME ZONE 'America/Los_Angeles')::date = '2026-12-04' ORDER BY starts_at LIMIT 1`,
    [offering.id])
  if (!session) throw new Error('Cardio-due fixture stopped: the Dec 4 Cardio Tennis session is missing.')
  const [m] = await db.query<{ id: string }>(`SELECT id FROM users WHERE lower(email) = 'maya@demo.vamoverse.app'`)
  if (!m) throw new Error('Cardio-due fixture stopped: Maya is missing.')
  const maya = (await loadActor(db, m.id))!
  const [ex] = await db.query<{ id: string }>(
    `SELECT id FROM bookings WHERE session_id = $1 AND booked_by_user_id = $2 AND status <> 'cancelled'`, [session.id, maya.userId])
  let bookingId = ex?.id
  if (!bookingId) {
    const done = await runAs(maya)('bookings.create', { sessionId: session.id, method: 'venmo' })
    bookingId = (done.booking as { id: string }).id
  }
  const [row] = await db.query<{ st: string; ps: string; price: number }>(
    `SELECT status AS st, payment_status AS ps, price_cents AS price FROM bookings WHERE id = $1`, [bookingId])
  if (row.price !== 2500 || row.ps === 'paid' || row.ps === 'paid_external') {
    throw new Error('Cardio-due fixture stopped: Maya’s Cardio booking is not a $25 due booking.')
  }
  try {
    await runAs(alex)('money.remind', { bookingId })
  } catch (error) {
    // Reruns: the reminder from the first run bars a second one for the manual gap.
    // Fake-clock tests (e.g. seed-provider-charges pins time before the pay window opens).
    const reason = (error as { details?: { reason?: string } } | null)?.details?.reason
    if (reason !== 'reminded_today' && reason !== 'not_started') throw error
  }
  const [todo] = await db.query<{ id: string }>(
    `SELECT n.id FROM notifications n WHERE n.user_id = $1 AND n.body LIKE '%$25%' AND n.created_at > now() - interval '1 day'`, [maya.userId])
  void todo
  return { sessionId: session.id, bookingId }
}

export async function seedSamHitting90(): Promise<{ morningId: string; eveningId: string }> {
  assertCalendarFixtureEnv()
  const [s] = await db.query<{ id: string; userId: string }>(
    `SELECT pr.id AS id, u.id AS "userId" FROM providers pr JOIN users u ON u.id = pr.user_id WHERE lower(u.email) = 'sam@demo.vamoverse.app'`)
  if (!s) throw new Error('Sam-hitting fixture stopped: sam@demo.vamoverse.app is missing.')
  const sam = (await loadActor(db, s.userId)) as ProviderActor
  const hitter = runAs(sam)
  let [court] = await db.query<{ id: string }>(`SELECT id FROM courts WHERE provider_id = $1 AND name = 'Fremont Tennis Center' ORDER BY created_at LIMIT 1`, [s.id])
  if (!court) {
    await hitter('courts.save', { name: 'Fremont Tennis Center' })
    ;[court] = await db.query<{ id: string }>(`SELECT id FROM courts WHERE provider_id = $1 AND name = 'Fremont Tennis Center' ORDER BY created_at LIMIT 1`, [s.id])
  }
  if (!court) throw new Error('Sam-hitting fixture stopped: the Fremont Tennis Center court is missing.')
  const [how] = await db.query<{ venmo: string | null }>(`SELECT venmo_handle AS venmo FROM providers WHERE id = $1`, [s.id])
  if (!how?.venmo) await hitter('payHow.update', { venmoHandle: 'sam-okafor' })
  // Thu Dec 3 is a three-hour open Available block (6-9 PM), not a 90-minute single.
  // Older lanes may already hold the 90-minute single: stretch it in place so ids stay stable.
  let [block] = await db.query<{ id: string }>(
    `SELECT s.id FROM sessions s JOIN offerings o ON o.id = s.offering_id
     WHERE o.provider_id = $1 AND o.kind = 'hitting' AND s.status = 'scheduled'
       AND (s.starts_at AT TIME ZONE 'America/Los_Angeles')::text LIKE '2026-12-03 18:00%'`, [s.id])
  if (!block) {
    const made = await hitter('offerings.create', { holidays: 'keep',
      kind: 'hitting', title: 'Paid hitting', capacity: 1, priceCents: 6000, methods: ['card', 'venmo'], audience: 'adults',
      courtId: court.id, startDate: '2026-12-03', startTime: '18:00', durationMinutes: 180, allowOverlap: true })
    block = { id: (made as unknown as { sessionId?: string }).sessionId
      ?? (await db.query<{ id: string }>(
        `SELECT s.id FROM sessions s WHERE s.offering_id = $1 AND s.status = 'scheduled' ORDER BY s.starts_at LIMIT 1`,
        [(made as unknown as { offering: { id: string } }).offering.id]))[0].id }
  }
  await db.query(
    `UPDATE offerings SET duration_minutes = 180, updated_at = now()
     WHERE id = (SELECT offering_id FROM sessions WHERE id = $1)`, [block.id])
  await db.query(
    `UPDATE sessions SET starts_at = (DATE '2026-12-03' + time '18:00') AT TIME ZONE 'America/Los_Angeles',
      ends_at = (DATE '2026-12-03' + time '21:00') AT TIME ZONE 'America/Los_Angeles', updated_at = now()
     WHERE id = $1`, [block.id])
  const [blockSpan] = await db.query<{ at: string; until: string; booked: number }>(
    `SELECT to_char(starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS at,
       to_char(ends_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS until,
       (SELECT count(*) FROM bookings WHERE session_id = s.id AND status <> 'cancelled') AS booked
     FROM sessions s WHERE s.id = $1`, [block.id])
  if (blockSpan.at !== '18:00' || blockSpan.until !== '21:00' || Number(blockSpan.booked) !== 0) {
    throw new Error('Sam-hitting fixture stopped: the Dec 3 block is not an open 6-9 PM session.')
  }
  const want = [
    { date: '2026-12-05', time: '09:00' },
    { date: '2026-12-05', time: '19:00' },
  ]
  const ids: Record<string, string> = {}
  for (const slot of want) {
    const key = `${slot.date} ${slot.time}`
    const [found] = await db.query<{ id: string }>(
      `SELECT s.id FROM sessions s JOIN offerings o ON o.id = s.offering_id
       WHERE o.provider_id = $1 AND o.kind = 'hitting' AND o.duration_minutes = 90 AND s.status = 'scheduled'
         AND (s.starts_at AT TIME ZONE 'America/Los_Angeles')::text LIKE '${slot.date} ${slot.time}%'`, [s.id])
    if (found) { ids[key] = found.id; continue }
    const made = await hitter('offerings.create', { holidays: 'keep',
      kind: 'hitting', title: 'Paid hitting', capacity: 1, priceCents: 6000, methods: ['card', 'venmo'], audience: 'adults',
      courtId: court.id, startDate: slot.date, startTime: slot.time, durationMinutes: 90, allowOverlap: true })
    ids[key] = (made as unknown as { sessionId?: string }).sessionId ?? (made as unknown as { offering: { id: string } }).offering.id
  }
  const actorByEmail = async (email: string) => {
    const [u] = await db.query<{ id: string }>(`SELECT id FROM users WHERE lower(email) = $1`, [email])
    if (!u) throw new Error(`Sam-hitting fixture stopped: ${email} is missing.`)
    return (await loadActor(db, u.id))!
  }
  const bookingFor = async (sessionId: string, userId: string) => {
    const [ex] = await db.query<{ id: string }>(
      `SELECT id FROM bookings WHERE session_id = $1 AND booked_by_user_id = $2 AND status <> 'cancelled'`, [sessionId, userId])
    return ex?.id
  }
  const maya = await actorByEmail('maya@demo.vamoverse.app')
  let mayaId = await bookingFor(ids['2026-12-05 09:00'], maya.userId)
  if (!mayaId) {
    const done = await runAs(maya)('bookings.create', { sessionId: ids['2026-12-05 09:00'], method: 'card' })
    mayaId = (done.booking as { id: string }).id
    const checkout = (done as unknown as { checkoutUrl: string | null }).checkoutUrl
    const id = checkout ? checkoutId(checkout) : null
    if (!id) throw new Error('Sam-hitting fixture stopped with a partial state: Maya’s hitting produced no checkout.')
    await simulate(db, 'checkout', id)
  }
  const ken = await actorByEmail('ken.calendar@demo.vamoverse.app')
  let kenId = await bookingFor(ids['2026-12-05 19:00'], ken.userId)
  if (!kenId) {
    const done = await runAs(ken)('bookings.create', { sessionId: ids['2026-12-05 19:00'], method: 'venmo' })
    kenId = (done.booking as { id: string }).id
    await runAs(ken)('bookings.markSent', { bookingId: kenId, token: null, method: 'venmo' })
  }
  const [mayaRow] = await db.query<{ ps: string }>(`SELECT payment_status AS ps FROM bookings WHERE id = $1`, [mayaId])
  if (mayaRow.ps !== 'paid' && mayaRow.ps !== 'paid_external') throw new Error('Sam-hitting fixture stopped: Maya’s Dec 5 hitting is not paid.')
  const [kenRow] = await db.query<{ ps: string; sent: string | null }>(
    `SELECT payment_status AS ps, sent_method AS sent FROM bookings WHERE id = $1`, [kenId])
  if (kenRow.ps === 'paid' || kenRow.ps === 'paid_external' || kenRow.sent !== 'venmo') {
    throw new Error('Sam-hitting fixture stopped: Ken’s Dec 5 hitting is not an unpaid Venmo claim.')
  }
  return { morningId: ids['2026-12-05 09:00'], eveningId: ids['2026-12-05 19:00'] }
}

export const INVITE_LENA = { name: 'Lena Fischer', email: 'lena@demo.vamoverse.app', phone: '+14155550412', note: 'Hi Maya! Found you in Find. Want to hit sometime?' }
export const INVITE_LEE_NOTE = 'Are you free to hit Sunday morning?'

export async function seedMayaSecondCardioDue(): Promise<{ sessionId: string; bookingId: string }> {
  assertCalendarFixtureEnv()
  const [a] = await db.query<{ id: string; userId: string }>(
    `SELECT pr.id AS id, u.id AS "userId" FROM providers pr JOIN users u ON u.id = pr.user_id WHERE lower(u.email) = 'alex@demo.vamoverse.app'`)
  if (!a) throw new Error('Second-cardio fixture stopped: the stock coach alex@demo.vamoverse.app is missing.')
  const alex = (await loadActor(db, a.userId)) as ProviderActor
  const [offering] = await db.query<{ id: string }>(
    `SELECT id FROM offerings WHERE provider_id = $1 AND title = 'Cardio Tennis' ORDER BY created_at LIMIT 1`, [a.id])
  if (!offering) throw new Error('Second-cardio fixture stopped: Cardio Tennis is missing.')
  let [session] = await db.query<{ id: string }>(
    `SELECT s.id FROM sessions s WHERE s.offering_id = $1 AND s.status = 'scheduled'
     AND (s.starts_at AT TIME ZONE 'America/Los_Angeles')::text LIKE '2026-12-11 18:00%'`, [offering.id])
  if (!session) {
    await runAs(alex)('offerings.addDate', { offeringId: offering.id, date: '2026-12-11', allowOverlap: true })
    ;[session] = await db.query<{ id: string }>(
      `SELECT s.id FROM sessions s WHERE s.offering_id = $1 AND s.status = 'scheduled'
       AND (s.starts_at AT TIME ZONE 'America/Los_Angeles')::text LIKE '2026-12-11 18:00%'`, [offering.id])
  }
  if (!session) throw new Error('Second-cardio fixture stopped: the Dec 11 Cardio Tennis session is missing.')
  const [m] = await db.query<{ id: string }>(`SELECT id FROM users WHERE lower(email) = 'maya@demo.vamoverse.app'`)
  if (!m) throw new Error('Second-cardio fixture stopped: Maya is missing.')
  const maya = (await loadActor(db, m.id))!
  const [ex] = await db.query<{ id: string }>(
    `SELECT id FROM bookings WHERE session_id = $1 AND booked_by_user_id = $2 AND status <> 'cancelled'`, [session.id, maya.userId])
  let bookingId = ex?.id
  if (!bookingId) {
    const booked = await runAs(maya)('bookings.create', { sessionId: session.id, method: 'venmo' })
    bookingId = (booked as unknown as { booking: { id: string } }).booking.id
  }
  try {
    await runAs(alex)('money.remind', { bookingId })
  } catch (error) {
    // Fake-clock tests (e.g. seed-provider-charges pins time before the pay window opens).
    const reason = (error as { details?: { reason?: string } } | null)?.details?.reason
    if (reason !== 'reminded_today' && reason !== 'not_started') throw error
  }
  const [row] = await db.query<{ st: string; ps: string }>(
    `SELECT status AS st, payment_status AS ps FROM bookings WHERE id = $1`, [bookingId])
  if (row.st !== 'confirmed' || !(row.ps === 'due' || row.ps === 'awaiting_method')) {
    throw new Error('Second-cardio fixture stopped: the Dec 11 booking is not Maya’s unpaid Cardio.')
  }
  return { sessionId: session.id, bookingId }
}

export async function seedSamBooksAlexPrivate(): Promise<{ sessionId: string; bookingId: string }> {
  assertCalendarFixtureEnv()
  const [a] = await db.query<{ id: string; userId: string }>(
    `SELECT pr.id AS id, u.id AS "userId" FROM providers pr JOIN users u ON u.id = pr.user_id WHERE lower(u.email) = 'alex@demo.vamoverse.app'`)
  if (!a) throw new Error('Sam-books-Alex fixture stopped: the stock coach alex@demo.vamoverse.app is missing.')
  const alex = (await loadActor(db, a.userId)) as ProviderActor
  let [session] = await db.query<{ id: string }>(
    `SELECT s.id FROM sessions s JOIN offerings o ON o.id = s.offering_id
     WHERE o.provider_id = $1 AND o.kind = 'private' AND s.status = 'scheduled'
       AND (s.starts_at AT TIME ZONE 'America/Los_Angeles')::text LIKE '2026-12-06 07:00%'`, [a.id])
  if (!session) {
    const [ftc] = await db.query<{ id: string }>(
      `SELECT id FROM courts WHERE provider_id = $1 ORDER BY created_at LIMIT 1`, [a.id])
    const made = await runAs(alex)('offerings.create', { holidays: 'keep',
      kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['card', 'venmo'],
      audience: 'all', courtId: ftc?.id, startDate: '2026-12-06', startTime: '07:00', durationMinutes: 60, allowOverlap: true })
    session = { id: (made as unknown as { sessionId?: string }).sessionId
      ?? (await db.query<{ id: string }>(
        `SELECT s.id FROM sessions s WHERE s.offering_id = $1 AND s.status = 'scheduled' ORDER BY s.starts_at LIMIT 1`,
        [(made as unknown as { offering: { id: string } }).offering.id]))[0].id }
  }
  const [u] = await db.query<{ id: string }>(`SELECT id FROM users WHERE lower(email) = 'sam@demo.vamoverse.app'`)
  if (!u) throw new Error('Sam-books-Alex fixture stopped: Sam is missing.')
  const sam = (await loadActor(db, u.id))!
  const samPlayerId = (await db.query<{ id: string }>(
    `SELECT p.id FROM players p WHERE p.user_id = $1 AND p.guardian_user_id IS NULL`, [sam.userId]))[0]?.id
  if (!samPlayerId) throw new Error('Sam-books-Alex fixture stopped: Sam has no player record.')
  const [ex] = await db.query<{ id: string }>(
    `SELECT id FROM bookings WHERE session_id = $1 AND player_id = $2 AND status <> 'cancelled'`, [session.id, samPlayerId])
  let bookingId = ex?.id
  if (!bookingId) {
    const booked = await runAs(sam)('bookings.create', { sessionId: session.id, method: 'venmo' })
    bookingId = (booked as unknown as { booking: { id: string } }).booking.id
  }
  // Frame 272 top-up: Alex keeps explicit open private times (Dec 9 5-6 PM, Dec 11 4-5 PM, $90)
  // so Sam's Reschedule lists options instead of "no other availability".
  const [ftcSlot] = await db.query<{ id: string }>(
    `SELECT id FROM courts WHERE provider_id = $1 ORDER BY created_at LIMIT 1`, [a.id])
  for (const slot of [{ date: '2026-12-09', time: '17:00' }, { date: '2026-12-11', time: '16:00' }]) {
    const [slotSession] = await db.query<{ id: string }>(
      `SELECT s.id FROM sessions s JOIN offerings o ON o.id = s.offering_id
       WHERE o.provider_id = $1 AND o.kind = 'private' AND o.price_cents = 9000 AND s.status = 'scheduled'
         AND (s.starts_at AT TIME ZONE 'America/Los_Angeles')::text LIKE '${slot.date} ${slot.time}%'`, [a.id])
    if (!slotSession) {
      await runAs(alex)('offerings.create', { holidays: 'keep',
        kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['card', 'venmo'],
        audience: 'all', courtId: ftcSlot?.id, startDate: slot.date, startTime: slot.time, durationMinutes: 60, allowOverlap: true })
    }
  }
  const [open] = await db.query<{ n: string }>(
    `SELECT count(*) AS n FROM sessions s JOIN offerings o ON o.id = s.offering_id
     WHERE o.provider_id = $1 AND s.status = 'scheduled' AND s.starts_at > $3::timestamptz AND s.id <> $2
       AND (SELECT count(*) FROM bookings WHERE session_id = s.id AND status <> 'cancelled') < o.capacity`, [a.id, session.id, (fixtureBusinessNow() ?? new Date()).toISOString()])
  if (Number(open.n) < 1) throw new Error('Sam-books-Alex fixture stopped: Alex has no other open slot for Reschedule.')
  return { sessionId: session.id, bookingId }
}

export async function seedLeoPrivateRescheduleSlots(): Promise<{ sessionIds: string[] }> {
  // Frame 207: Reschedule only offers the same offering, and Leo's $35 junior-private lessons are
  // single-session offerings. Add open slots to Leo's own offerings via addDate (their own times).
  // addDateBack refuses real-past dates, so both slots are real-future (Dec 11/12).
  assertCalendarFixtureEnv()
  const [a] = await db.query<{ id: string; userId: string }>(
    `SELECT pr.id AS id, u.id AS "userId" FROM providers pr JOIN users u ON u.id = pr.user_id WHERE lower(u.email) = 'alex@demo.vamoverse.app'`)
  if (!a) throw new Error('Leo-slots fixture stopped: the stock coach alex@demo.vamoverse.app is missing.')
  const alex = (await loadActor(db, a.userId)) as ProviderActor
  const offerings = await db.query<{ id: string }>(
    `SELECT DISTINCT o.id FROM offerings o JOIN sessions s ON s.offering_id = o.id JOIN bookings b ON b.session_id = s.id
     JOIN players p ON p.id = b.player_id
     WHERE o.provider_id = $1 AND o.kind = 'private' AND o.price_cents = 3500 AND p.display_name = 'Leo Kim'
       AND b.status <> 'cancelled'`, [a.id])
  if (!offerings.length) throw new Error('Leo-slots fixture stopped: Leo has no $35 junior-private offering.')
  const sessionIds: string[] = []
  for (const o of offerings) {
    let opens = 0
    for (const date of ['2026-12-11', '2026-12-12', '2026-12-13', '2026-12-14']) {
      if (opens >= 2) break
      const [has] = await db.query<{ id: string }>(
        `SELECT s.id FROM sessions s WHERE s.offering_id = $1 AND s.status = 'scheduled'
         AND (s.starts_at AT TIME ZONE 'America/Los_Angeles')::date = $2`, [o.id, date])
      if (has) {
        const [taken] = await db.query<{ n: number }>(
          `SELECT count(*) AS n FROM bookings WHERE session_id = $1 AND status <> 'cancelled'`, [has.id])
        if (Number(taken.n) === 0) { sessionIds.push(has.id); opens++ }
        continue
      }
      try {
        const added = await runAs(alex)('offerings.addDate', { offeringId: o.id, date, allowOverlap: true })
        sessionIds.push((added as unknown as { sessionId: string }).sessionId)
        opens++
      } catch (error) {
        if (!(error instanceof Error) || !error.message.includes('already have')) throw error
      }
    }
  }
  if (sessionIds.length < 2) throw new Error('Leo-slots fixture stopped: fewer than 2 open slots fit Leo’s offerings.')
  for (const id of sessionIds) {
    const [row] = await db.query<{ booked: number }>(
      `SELECT (SELECT count(*) FROM bookings WHERE session_id = $1 AND status <> 'cancelled') AS booked`, [id])
    if (Number(row.booked) !== 0) throw new Error('Leo-slots fixture stopped: a reschedule slot is taken.')
  }
  return { sessionIds }
}

export async function seedConnectionInvites(): Promise<{ lenaRequestId: string; leeRequestId: string }> {
  assertCalendarFixtureEnv()
  const [lena] = await db.query<{ id: string }>(`SELECT id FROM users WHERE lower(email) = $1`, [INVITE_LENA.email])
  const lenaActor = lena ? (await loadActor(db, lena.id))!
    : await managedPerson({ email: INVITE_LENA.email, name: INVITE_LENA.name, phone: INVITE_LENA.phone })
  const [lee] = await db.query<{ id: string }>(`SELECT id FROM users WHERE lower(email) = 'lee@demo.vamoverse.app'`)
  if (!lee) throw new Error('Invite fixture stopped: Lee Park is missing.')
  const leeActor = (await loadActor(db, lee.id))!
  const [maya] = await db.query<{ id: string }>(`SELECT id FROM users WHERE lower(email) = 'maya@demo.vamoverse.app'`)
  const [sam] = await db.query<{ id: string }>(`SELECT id FROM users WHERE lower(email) = 'sam@demo.vamoverse.app'`)
  if (!maya || !sam) throw new Error('Invite fixture stopped: Maya or Sam is missing.')
  const openTo = async (from: string, to: string) => (await db.query<{ id: string }>(
    `SELECT id FROM connection_requests WHERE from_user_id = $1 AND to_user_id = $2 AND status = 'pending'`, [from, to]))[0]?.id
  let lenaRequestId = await openTo(lenaActor.userId, maya.id)
  if (!lenaRequestId) {
    lenaRequestId = (await runAs(lenaActor)('connections.request', { userId: maya.id, note: INVITE_LENA.note })).requestId
  }
  let leeRequestId = await openTo(leeActor.userId, sam.id)
  if (!leeRequestId) {
    await runAs(leeActor)('account.setLevel', { playsTennis: true, level: { ntrp: 3 } })
    leeRequestId = (await runAs((await loadActor(db, leeActor.userId))!)('connections.request', { userId: sam.id, note: INVITE_LEE_NOTE })).requestId
  }
  const [lenaRow] = await db.query<{ note: string | null; status: string }>(
    `SELECT note, status FROM connection_requests WHERE id = $1`, [lenaRequestId])
  const [leeRow] = await db.query<{ note: string | null; status: string }>(
    `SELECT note, status FROM connection_requests WHERE id = $1`, [leeRequestId])
  if (!lenaRow || lenaRow.status !== 'pending' || lenaRow.note !== INVITE_LENA.note) {
    throw new Error('Invite fixture stopped: Lena’s invite to Maya is not pending with the mock note.')
  }
  if (!leeRow || leeRow.status !== 'pending' || leeRow.note !== INVITE_LEE_NOTE) {
    throw new Error('Invite fixture stopped: Lee’s invite to Sam is not pending with the mock note.')
  }
  return { lenaRequestId, leeRequestId }
}

export async function seedMayaPrivateOffer(): Promise<{ sessionId: string; bookingId: string }> {
  // The wall clock makes inviteExpiry land in the past for December sessions (BE2's sweep owns the
  // product fix); the seed pins the offer open for 12h from seed time, like Ren's refreshed hold.
  // The mock 5 PM start overlaps booked Junior Development, which commands refuse; the session is
  // created at 6 PM and shifted to the mock time, and the invited row is written directly because
  // addPlayer also refuses while Alex coaches through the slot.
  assertCalendarFixtureEnv()
  const [a] = await db.query<{ id: string; userId: string }>(
    `SELECT pr.id AS id, u.id AS "userId" FROM providers pr JOIN users u ON u.id = pr.user_id WHERE lower(u.email) = 'alex@demo.vamoverse.app'`)
  if (!a) throw new Error('Private-offer fixture stopped: the stock coach alex@demo.vamoverse.app is missing.')
  const alex = (await loadActor(db, a.userId)) as ProviderActor
  const coach = runAs(alex)
  const [court] = await db.query<{ id: string }>(`SELECT id FROM courts WHERE provider_id = $1 AND name = 'Fremont Tennis Center' ORDER BY created_at LIMIT 1`,
    [a.id])
  if (!court) throw new Error('Private-offer fixture stopped: the Fremont Tennis Center court is missing.')
  let [session] = await db.query<{ id: string }>(
    `SELECT s.id FROM sessions s JOIN offerings o ON o.id = s.offering_id
     WHERE o.provider_id = $1 AND o.kind = 'private' AND o.price_cents = 9000 AND s.status = 'scheduled'
       AND (s.starts_at AT TIME ZONE 'America/Los_Angeles')::text LIKE '2026-12-08 17:00%'`, [a.id])
  if (!session) {
    const created = await coach('offerings.create', { holidays: 'keep', kind: 'private', title: 'Private lesson',
      capacity: 1, priceCents: 9000, methods: ['card', 'venmo', 'zelle'], audience: 'all', courtId: court.id,
      startDate: '2026-12-08', startTime: '18:00', durationMinutes: 60, allowOverlap: true })
    const offeringId = (created as unknown as { offering: { id: string } }).offering.id
    await db.query(
      `UPDATE sessions SET starts_at = (DATE '2026-12-08' + time '17:00') AT TIME ZONE 'America/Los_Angeles',
        ends_at = (DATE '2026-12-08' + time '18:00') AT TIME ZONE 'America/Los_Angeles', updated_at = now()
       WHERE offering_id = $1 AND status = 'scheduled'`, [offeringId])
    session = { id: (await db.query<{ id: string }>(
      `SELECT s.id FROM sessions s WHERE s.offering_id = $1 AND s.status = 'scheduled' ORDER BY s.starts_at LIMIT 1`, [offeringId]))[0].id }
  }
  const [m] = await db.query<{ id: string }>(`SELECT id FROM users WHERE lower(email) = 'maya@demo.vamoverse.app'`)
  if (!m) throw new Error('Private-offer fixture stopped: Maya is missing.')
  const [mayaPlayer] = await db.query<{ id: string }>(`SELECT id FROM players WHERE user_id = $1`, [m.id])
  if (!mayaPlayer) throw new Error('Private-offer fixture stopped: Maya has no player record.')
  const [singleOffering] = await db.query<{ id: string }>(`SELECT offering_id AS id FROM sessions WHERE id = $1`, [session.id])
  const [ex] = await db.query<{ id: string }>(
    `SELECT id FROM bookings WHERE session_id = $1 AND player_id = $2 AND status <> 'cancelled'`, [session.id, mayaPlayer.id])
  let bookingId = ex?.id
  if (!bookingId) {
    bookingId = newId('bkg')
    await db.query(
      `INSERT INTO bookings (id, session_id, offering_id, provider_id, player_id, player_name, booked_by_user_id,
         status, price_cents, payment_status, offer_expires_at, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, 'Maya Chen', $6, 'invited', 9000, 'due', now() + interval '12 hours', now(), now())`,
      [bookingId, session.id, singleOffering.id, a.id, mayaPlayer.id, m.id])
  }
  // Frame 266: Alex keeps a truly open private single (Dec 12, 6 PM, 60 min, $90) in both
  // business- and real-future, so Maya can book it from the Alex thread.
  let [openSlot] = await db.query<{ id: string }>(
    `SELECT s.id FROM sessions s JOIN offerings o ON o.id = s.offering_id
     WHERE o.provider_id = $1 AND o.kind = 'private' AND o.price_cents = 9000 AND s.status = 'scheduled'
       AND (s.starts_at AT TIME ZONE 'America/Los_Angeles')::text LIKE '2026-12-12 18:00%'`, [a.id])
  if (!openSlot) {
    const made = await coach('offerings.create', { holidays: 'keep', kind: 'private', title: 'Private lesson',
      capacity: 1, priceCents: 9000, methods: ['card', 'venmo', 'zelle'], audience: 'all', courtId: court.id,
      startDate: '2026-12-12', startTime: '18:00', durationMinutes: 60, allowOverlap: true })
    openSlot = { id: (made as unknown as { sessionId?: string }).sessionId
      ?? (await db.query<{ id: string }>(
        `SELECT s.id FROM sessions s WHERE s.offering_id = $1 AND s.status = 'scheduled' ORDER BY s.starts_at LIMIT 1`,
        [(made as unknown as { offering: { id: string } }).offering.id]))[0].id }
  }
  const [openRow] = await db.query<{ booked: number }>(
    `SELECT (SELECT count(*) FROM bookings WHERE session_id = $1 AND status <> 'cancelled') AS booked`, [openSlot.id])
  if (Number(openRow.booked) !== 0) throw new Error('Private-offer fixture stopped: the Dec 12 open slot is taken.')
  const [row] = await db.query<{ st: string; ps: string; price: number; offer: string | null }>(
    `SELECT status AS st, payment_status AS ps, price_cents AS price, offer_expires_at::text AS offer FROM bookings WHERE id = $1`, [bookingId])
  if (row.price !== 9000 || row.ps === 'paid' || row.ps === 'paid_external' || !row.offer) {
    throw new Error('Private-offer fixture stopped: Maya’s Dec 8 offer is not an open $90 due offer.')
  }
  return { sessionId: session.id, bookingId }
}

export async function seedSamPastHitting(): Promise<{ sessionId: string; bookingId: string }> {
  assertCalendarFixtureEnv()
  const [s] = await db.query<{ id: string; userId: string }>(
    `SELECT pr.id AS id, u.id AS "userId" FROM providers pr JOIN users u ON u.id = pr.user_id WHERE lower(u.email) = 'sam@demo.vamoverse.app'`)
  if (!s) throw new Error('Sam-past fixture stopped: sam@demo.vamoverse.app is missing.')
  const sam = (await loadActor(db, s.userId)) as ProviderActor
  const hitter = runAs(sam)
  let [court] = await db.query<{ id: string }>(`SELECT id FROM courts WHERE provider_id = $1 AND name = 'Fremont Tennis Center' ORDER BY created_at LIMIT 1`, [s.id])
  if (!court) {
    await hitter('courts.save', { name: 'Fremont Tennis Center' })
    ;[court] = await db.query<{ id: string }>(`SELECT id FROM courts WHERE provider_id = $1 AND name = 'Fremont Tennis Center' ORDER BY created_at LIMIT 1`, [s.id])
  }
  if (!court) throw new Error('Sam-past fixture stopped: the Fremont Tennis Center court is missing.')
  const [how] = await db.query<{ venmo: string | null }>(`SELECT venmo_handle AS venmo FROM providers WHERE id = $1`, [s.id])
  if (!how?.venmo) await hitter('payHow.update', { venmoHandle: 'sam-okafor' })
  let [session] = await db.query<{ id: string }>(
    `SELECT s.id FROM sessions s JOIN offerings o ON o.id = s.offering_id
     WHERE o.provider_id = $1 AND o.kind = 'hitting' AND o.duration_minutes = 90
       AND (s.starts_at AT TIME ZONE 'America/Los_Angeles')::text LIKE '2026-11-21 09:00%'`, [s.id])
  if (!session) {
    // The temp single is backdated to Nov 21 below; its creation slot just needs to be free.
    // Fake-clock lanes (seed-data sessions land Dec 2-10) may hold Dec 6 9 AM, so walk forward.
    let offeringId: string | null = null
    for (const date of ['2026-12-06', '2026-12-07', '2026-12-08', '2026-12-09']) {
      try {
        const created = await hitter('offerings.create', { holidays: 'keep',
          kind: 'hitting', title: 'Paid hitting', capacity: 1, priceCents: 6000, methods: ['card', 'venmo'], audience: 'adults',
          courtId: court.id, startDate: date, startTime: '09:00', durationMinutes: 90, allowOverlap: true })
        offeringId = (created as unknown as { offering: { id: string } }).offering.id
        break
      } catch (error) {
        if (!(error instanceof Error) || !error.message.includes('already have')) throw error
      }
    }
    if (!offeringId) throw new Error('Sam-past fixture stopped: no free morning fits the temp single.')
    await db.query(
      `UPDATE sessions SET starts_at = (DATE '2026-11-21' + time '09:00') AT TIME ZONE 'America/Los_Angeles',
        ends_at = (DATE '2026-11-21' + time '10:30') AT TIME ZONE 'America/Los_Angeles', updated_at = now()
       WHERE offering_id = $1 AND status = 'scheduled'`, [offeringId])
    session = { id: (await db.query<{ id: string }>(
      `SELECT s.id FROM sessions s WHERE s.offering_id = $1 AND s.status = 'scheduled' ORDER BY s.starts_at LIMIT 1`, [offeringId]))[0].id }
  }
  const [k] = await db.query<{ id: string }>(`SELECT id FROM users WHERE lower(email) = 'ken.calendar@demo.vamoverse.app'`)
  if (!k) throw new Error('Sam-past fixture stopped: Ken is missing.')
  const [kenPlayer] = await db.query<{ id: string }>(
    `SELECT p.id FROM players p JOIN users u ON u.id = p.user_id WHERE u.id = $1 AND p.guardian_user_id IS NULL`, [k.id])
  const kenPlayerId = kenPlayer?.id ?? (await db.query<{ id: string }>(
    `SELECT id FROM players WHERE guardian_user_id = $1 AND display_name = 'Kai Ito'`, [k.id]))[0]?.id
  if (!kenPlayerId) throw new Error('Sam-past fixture stopped: Ken has no player record.')
  const [singleOffering] = await db.query<{ id: string }>(`SELECT offering_id AS id FROM sessions WHERE id = $1`, [session.id])
  const [ex] = await db.query<{ id: string }>(
    `SELECT id FROM bookings WHERE session_id = $1 AND player_id = $2 AND status <> 'cancelled'`, [session.id, kenPlayerId])
  let bookingId = ex?.id
  if (!bookingId) {
    bookingId = newId('bkg')
    await db.query(
      `INSERT INTO bookings (id, session_id, offering_id, provider_id, player_id, player_name, booked_by_user_id,
         status, price_cents, payment_status, pay_method, paid_external_at, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, 'Ken Ito', $6, 'confirmed', 6000, 'paid_external', 'venmo',
         (DATE '2026-11-21' + time '10:30') AT TIME ZONE 'America/Los_Angeles', now(), now())`,
      [bookingId, session.id, singleOffering.id, s.id, kenPlayerId, k.id])
  }
  const [row] = await db.query<{ st: string; ps: string; pay: string | null }>(
    `SELECT status AS st, payment_status AS ps, pay_method AS pay FROM bookings WHERE id = $1`, [bookingId])
  if (row.st !== 'confirmed' || row.ps !== 'paid_external' || row.pay !== 'venmo') {
    throw new Error('Sam-past fixture stopped: Ken’s Nov 21 hitting is not confirmed paid-Venmo.')
  }
  return { sessionId: session.id, bookingId }
}

export const FRESH_PLAYER = { name: 'Priya Shah', email: 'priya@demo.vamoverse.app', phone: '+14155550410' }
export const FRESH_COACH = { name: 'Nina Alvarez', email: 'nina@demo.vamoverse.app', phone: '+14155550411' }

export async function seedFreshAccounts(): Promise<{ playerId: string; coachProviderId: string }> {
  assertCalendarFixtureEnv()
  const [priya] = await db.query<{ id: string }>(`SELECT id FROM users WHERE lower(email) = $1`, [FRESH_PLAYER.email])
  const playerActor = priya ? (await loadActor(db, priya.id))!
    : await managedPerson({ email: FRESH_PLAYER.email, name: FRESH_PLAYER.name, phone: FRESH_PLAYER.phone })
  const [player] = await db.query<{ id: string }>(
    `SELECT id FROM players WHERE user_id = $1 AND guardian_user_id IS NULL AND removed_at IS NULL`, [playerActor.userId])
  if (!player) throw new Error('Fresh-account fixture stopped: Priya Shah has no player record.')
  const [nina] = await db.query<{ id: string }>(`SELECT id FROM users WHERE lower(email) = $1`, [FRESH_COACH.email])
  let coachId = nina?.id
  if (!coachId) {
    const actor = await ensureActor(db, { id: newId('usr'), email: FRESH_COACH.email, name: FRESH_COACH.name, phone: FRESH_COACH.phone })
    await devPrepare(db, actor.userId)
    const fresh = (await loadActor(db, actor.userId))!
    if (!fresh.onboarded) {
      await runAs(fresh)('onboarding.complete', {
        displayName: FRESH_COACH.name, adult: true, offersCoaching: true, offersHitting: false,
        playsTennis: true, level: { ntrp: 4.0 }, booksForKids: false, kids: [],
      })
    }
    coachId = actor.userId
  }
  const coach = (await loadActor(db, coachId))!
  if (!coach.providerId) throw new Error('Fresh-account fixture stopped: Nina Alvarez is not a provider.')
  const [check] = await db.query<{ bookings: number; clients: number; courts: number; offerings: number; stripe: boolean }>(
    `SELECT (SELECT count(*)::int FROM bookings WHERE booked_by_user_id = $1) AS bookings,
       (SELECT count(*)::int FROM clients c JOIN players p ON p.id = c.player_id WHERE p.user_id = $1) AS clients,
       (SELECT count(*)::int FROM courts WHERE provider_id = $2) AS courts,
       (SELECT count(*)::int FROM offerings WHERE provider_id = $2) AS offerings,
       (SELECT charges_enabled AND stripe_account_id IS NOT NULL FROM providers WHERE id = $2) AS stripe`,
    [playerActor.userId, coach.providerId])
  if (check.bookings !== 0 || check.clients !== 0) throw new Error('Fresh-account fixture stopped: Priya Shah is not brand-new.')
  if (check.courts !== 0 || check.offerings !== 0 || check.stripe) {
    throw new Error('Fresh-account fixture stopped: Nina Alvarez is not a bare new coach.')
  }
  return { playerId: player.id, coachProviderId: coach.providerId }
}

export async function seedRichStates(opts: { avoidDays?: string[] } = {}): Promise<{
  threadId: string; posted: number
  fresh: { playerId: string; coachProviderId: string }
  invites: { lenaRequestId: string; leeRequestId: string }
  cardioDue: { sessionId: string; bookingId: string }
  privateOffer: { sessionId: string; bookingId: string }
  samHitting: { morningId: string; eveningId: string }
  samPast: { sessionId: string; bookingId: string }
  secondCardio: { sessionId: string; bookingId: string }
  samBooksAlex: { sessionId: string; bookingId: string }
  money: { openSessionId: string; paidSessionId: string }
  child: { guardianId: string; quinnId: string; robinId: string }
  learning: { noted: number }
  camp: { eventId: string }
  notify: { userId: string }
  todo: { pastSessionId: string; requestBookingId: string }
  junior: { noted: number }
  social: { requestId: string; directThreadId: string }
}> {
  assertCalendarFixtureEnv()
  const stock = await stockAlex()
  const marker = await db.query(`SELECT 1 FROM offerings WHERE provider_id = $1 AND title = $2`, [stock.providerId, MARKER_TITLE])
  const rich = marker.length > 0 && shapeCovers(await currentShape(stock.providerId), RICH_FIXTURE_SHAPE)
  if (!rich) await seedCalendarFixture()
  const thread = await seedClinicThreadBackAndForth()
  const jdUpdates = await seedJDThreadUpdates()
  const fresh = await seedFreshAccounts()
  const invites = await seedConnectionInvites()
  const cardioDue = await seedMayaCardioDue()
  const privateOffer = await seedMayaPrivateOffer()
  const samHitting = await seedSamHitting90()
  const samPast = await seedSamPastHitting()
  const secondCardio = await seedMayaSecondCardioDue()
  const samBooksAlex = await seedSamBooksAlexPrivate()
  const money = await seedMoneyStates()
  const child = await seedManagedChild()
  const learning = await seedLearningStates(opts)
  const camp = await seedCampEvent()
  const notify = await seedNotificationStates()
  const todo = await seedTodoMix()
  const junior = await seedJuniorStates(opts)
  const social = await seedConnectionAndDirectThread()
  await seedDaveBio()
  await seedSamBioCourts()
  await seedStudentPhotos(stock.providerId)
  await seedGraceLevels(stock.providerId)
  return { ...thread, fresh, invites, cardioDue, privateOffer, samHitting, samPast, secondCardio, samBooksAlex, money, child, learning, camp, notify, todo, junior, social: { requestId: social.request.requestId, directThreadId: social.direct.threadId } }
}

// Deterministic 256x256 JPEG avatar art (flat-style portraits), self-contained in the seed
// database (no external URL). ~5 KB each.
const SEED_AVATAR_ART: Record<string, string> = {
  sam: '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',
  maya: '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',
  quinn: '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',
  robin: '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',
  leo: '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',
  noah: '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',
  miakim: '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',
}

const seedPhotoId = (key: string) => `pho_${Buffer.from(key).toString('hex').padEnd(32, '0').slice(0, 32)}`

async function seedGraceLevels(alexProviderId: string): Promise<void> {
  const [grace] = await db.query<{ id: string }>(`SELECT id FROM players WHERE display_name = 'Grace Ho' AND removed_at IS NULL`)
  if (!grace) throw new Error('Grace-levels fixture stopped, nothing written: Grace Ho is missing.')
  for (const skill of ['forehand', 'backhand', 'serve'] as const) await setLevel(db, alexProviderId, grace.id, skill, 2)
}

async function seedStudentPhotos(alexProviderId: string): Promise<void> {
  const students = [
    { key: 'maya', email: 'maya@demo.vamoverse.app' },
    { key: 'quinn', guardian: 'paula.calendar@demo.vamoverse.app', name: 'Quinn Young' },
    { key: 'robin', guardian: 'paula.calendar@demo.vamoverse.app', name: 'Robin Young' },
    { key: 'leo', guardian: 'dave@demo.vamoverse.app', name: 'Leo Kim' },
    { key: 'noah', guardian: 'dave@demo.vamoverse.app', name: 'Noah Kim' },
    { key: 'miakim', guardian: 'dave@demo.vamoverse.app', name: 'Mia Kim' },
  ]
  for (const st of students) {
    const [player] = 'email' in st
      ? await db.query<{ id: string; user: string }>(`SELECT p.id, p.user_id AS user FROM players p JOIN users u ON u.id = p.user_id WHERE lower(u.email) = $1 AND p.removed_at IS NULL`, [st.email])
      : await db.query<{ id: string; user: string }>(`SELECT p.id, p.guardian_user_id AS user FROM players p JOIN users u ON u.id = p.guardian_user_id WHERE lower(u.email) = $1 AND p.display_name = $2 AND p.removed_at IS NULL`, [(st as { guardian: string }).guardian, (st as { name: string }).name])
    if (!player) throw new Error(`Student-photos fixture stopped, nothing written: no live player for ${st.key}.`)
    const photoId = seedPhotoId(st.key)
    const url = `/api/photos/${photoId}`
    const adult = 'email' in st
    const art = Buffer.from(SEED_AVATAR_ART[st.key], 'base64')
    const [existing] = await db.query<{ bytes: Buffer }>(`SELECT bytes FROM photos WHERE id = $1`, [photoId])
    if (!existing) {
      await db.query(`INSERT INTO photos (id, user_id, player_id, content_type, bytes) VALUES ($1, $2, $3, 'image/jpeg', $4) ON CONFLICT (id) DO NOTHING`, [photoId, player.user, adult ? null : player.id, art])
    } else if (!existing.bytes.equals(art)) {
      await db.query(`UPDATE photos SET bytes = $2 WHERE id = $1`, [photoId, art])
    }
    if (adult) await db.query(`UPDATE users SET avatar_url = $2 WHERE id = $1 AND avatar_url IS NULL`, [player.user, url])
    else await db.query(`UPDATE players SET avatar_url = $2 WHERE id = $1 AND avatar_url IS NULL`, [player.id, url])
    const [client] = await db.query(`SELECT 1 FROM clients WHERE provider_id = $1 AND player_id = $2 AND status = 'active'`, [alexProviderId, player.id])
    if (!client) await db.query(`INSERT INTO clients (provider_id, player_id, source) VALUES ($1, $2, 'join') ON CONFLICT (provider_id, player_id) DO UPDATE SET status = 'active'`, [alexProviderId, player.id])
  }
}

async function managedPerson(p: { email: string; name: string; phone: string }): Promise<Actor> {
  const actor = await account(p.email, p.name, p.phone)
  if (actor.onboarded) return actor
  return (await runAs(actor)('onboarding.complete', {
    displayName: p.name, adult: true, offersCoaching: false, offersHitting: false, playsTennis: true, level: { ntrp: 3.5 }, booksForKids: false, kids: [],
  }))!.actor
}

const MONEY_OPEN_TITLE = 'Card checkout lesson'
const MONEY_PAID_TITLE = 'Card paid lesson'
const MANAGED_GROUP_TITLE = 'Guardian juniors group'
const MANAGED_GUARDIAN = { name: 'Paula Young', email: 'paula.calendar@demo.vamoverse.app', phone: '+14155550401' }
const MANAGED_KIDS = [
  { key: 'quinn', name: 'Quinn Young', born: '2016-03-15', gender: 'male' as const, tier: 'green_ball' as const },
  { key: 'robin', name: 'Robin Young', born: '2018-03-15', gender: 'female' as const, tier: 'orange_ball' as const },
]

export const MONEY_CHILD_SHAPE = {
  sessions: 3, bookings: 4, offerings: 3, events: 0,
  sessionsByTitle: { [MONEY_OPEN_TITLE]: 1, [MONEY_PAID_TITLE]: 1, [MANAGED_GROUP_TITLE]: 1 } as Record<string, number>,
}

const PACK_GROUP_TITLE = '6 group lessons'
const PACK_HIDDEN_TITLE = 'Holiday private 5-pack'
const MAYA_ABOUT_ME = 'Played junior varsity tennis; working on my serve and returns with Coach Alex.'

const NOVEMBER_TITLE = 'November private lessons'

export const NOVEMBER_SHAPE = {
  sessions: 6, bookings: 6, offerings: 1, events: 0,
  sessionsByTitle: { [NOVEMBER_TITLE]: 6 } as Record<string, number>,
}

const JUNIOR_TITLE = 'November junior group'
const JUNIOR_DATES = ['2026-11-24', '2026-11-25', '2026-11-26']

export const JUNIOR_SHAPE = {
  sessions: 3, bookings: 9, offerings: 1, events: 0,
  sessionsByTitle: { [JUNIOR_TITLE]: 3 } as Record<string, number>,
}

const JUNIOR_NOTES = [
  { skills: ['forehand', 'footwork'], note: 'Worked on forehand contact out front.\nNext: recovery steps after each shot.', level: { skill: 'forehand', tier: 2 } },
  { skills: ['serve', 'footwork'], note: 'Worked on toss height and placement.\nNext: second serves under pressure.', level: { skill: 'serve', tier: 2 } },
  { skills: ['backhand', 'footwork'], note: 'Worked on two-handed backhand balance.\nNext: backhand returns down the line.', level: { skill: 'backhand', tier: 3 } },
] as const

export async function seedJuniorStates(opts: { avoidDays?: string[] } = {}): Promise<{ noted: number }> {
  assertCalendarFixtureEnv()
  const [a] = await db.query<{ id: string; userId: string }>(
    `SELECT pr.id AS id, u.id AS "userId" FROM providers pr JOIN users u ON u.id = pr.user_id WHERE lower(u.email) = 'alex@demo.vamoverse.app'`)
  if (!a) throw new Error('Junior fixture stopped: the stock coach alex@demo.vamoverse.app is missing.')
  const [d] = await db.query<{ id: string }>(`SELECT id FROM users WHERE lower(email) = 'dave@demo.vamoverse.app'`)
  if (!d) throw new Error('Junior fixture stopped: Dave Kim is missing.')
  const alex = (await loadActor(db, a.userId)) as ProviderActor
  const dave = (await loadActor(db, d.id))!
  const coach = runAs(alex)
  const [court] = await db.query<{ id: string }>(`SELECT id FROM courts WHERE provider_id = $1 AND name = 'Fremont Tennis Center' ORDER BY created_at LIMIT 1`, [a.id])
  if (!court) throw new Error('Junior fixture stopped: the Fremont Tennis Center court is missing.')
  const juniors = await db.query<{ id: string }>(
    `SELECT id FROM players WHERE guardian_user_id = $1 AND display_name IN ('Leo Kim', 'Noah Kim', 'Mia Kim') AND removed_at IS NULL ORDER BY display_name`, [d.id])
  if (juniors.length !== 3) throw new Error('Junior fixture stopped: Dave Kim does not have Leo, Noah and Mia as current juniors.')
  await db.query(`UPDATE players SET tier = 'green_ball' WHERE guardian_user_id = $1 AND display_name = 'Noah Kim' AND tier IS NULL`, [d.id])
  let past = await db.query<{ id: string }>(
    `SELECT s.id FROM sessions s JOIN offerings o ON o.id = s.offering_id
     WHERE s.provider_id = $1 AND o.title = $2 AND s.status = 'scheduled' AND s.ends_at < $3::timestamptz ORDER BY s.starts_at`, [a.id, JUNIOR_TITLE, CALENDAR_FIXTURE_NOW])
  if (!past.length) {
    const [juniorStart, juniorEnd] = shiftSpanPast('2026-12-21', '2026-12-23', opts.avoidDays ?? [])
    const created = await coach('offerings.create', { holidays: 'keep', kind: 'group', title: JUNIOR_TITLE, capacity: 4, priceCents: 3500,
      methods: ['card', 'venmo', 'zelle'], audience: 'juniors', courtId: court.id, startDate: juniorStart, repeatWeekdays: [1, 2, 3], endDate: juniorEnd,
      startTime: '09:00', durationMinutes: 60, allowOverlap: true })
    const fresh = await db.query<{ id: string }>(
      `SELECT s.id FROM sessions s WHERE s.offering_id = $1 AND s.status = 'scheduled' ORDER BY s.starts_at LIMIT 3`, [created.offering.id])
    if (fresh.length < 3) throw new Error('Junior fixture stopped: the November junior series did not generate three sessions.')
    for (const [i, f] of fresh.entries()) {
      for (const j of juniors) {
        const made = await runAs(dave)('bookings.create', { sessionId: f.id, playerIds: [j.id], method: 'venmo' })
        await coach('bookings.markPaid', { bookingId: made.booking.id, method: 'venmo' })
      }
      await db.query(`UPDATE sessions SET starts_at = (($2 || ' 09:00')::timestamp AT TIME ZONE 'America/Los_Angeles'),
        ends_at = (($2 || ' 09:00')::timestamp AT TIME ZONE 'America/Los_Angeles') + interval '60 minutes' WHERE id = $1`, [f.id, JUNIOR_DATES[i]])
    }
    past = await db.query<{ id: string }>(
      `SELECT s.id FROM sessions s JOIN offerings o ON o.id = s.offering_id
       WHERE s.provider_id = $1 AND o.title = $2 AND s.status = 'scheduled' AND s.ends_at < $3::timestamptz ORDER BY s.starts_at`, [a.id, JUNIOR_TITLE, CALENDAR_FIXTURE_NOW])
  }
  if (past.length !== 3) throw new Error('Junior fixture stopped: Dave juniors do not have exactly three pre-fixture completed lessons; reset to a fresh disposable database and rerun the composer.')
  // Progress notes require roster rows, but some booking paths bypass addClient: ensure them here
  // (side-effect-free; existing rows are untouched).
  for (const j of juniors) {
    await db.query(
      `INSERT INTO clients (provider_id, player_id, source) VALUES ($1, $2, 'join')
       ON CONFLICT (provider_id, player_id) DO UPDATE SET status = 'active'`, [a.id, j.id])
  }
  let noted = 0
  for (const [i, p] of past.entries()) {
    const plan = JUNIOR_NOTES[i % JUNIOR_NOTES.length]
    for (const j of juniors) {
      await coach('lessons.setWorkedOn', { sessionId: p.id, playerId: j.id, skills: [...plan.skills] })
      await coach('lessons.saveNote', { sessionId: p.id, playerId: j.id, note: plan.note })
      await coach('lessons.setLevel', { sessionId: p.id, playerId: j.id, skill: plan.level.skill, tier: plan.level.tier })
      noted += 1
    }
  }
  return { noted }
}

const LESSON_NOTES: { skills: ('serve' | 'return' | 'forehand' | 'footwork' | 'volley' | 'backhand')[]; note: string; level: { skill: 'serve' | 'return' | 'forehand' | 'footwork' | 'volley' | 'backhand'; tier: number } }[] = [
  { skills: ['serve', 'footwork'], note: 'Worked on serve placement and the toss.\nNext: second-serve spin against hard hitters.', level: { skill: 'serve', tier: 3 } },
  { skills: ['return', 'footwork'], note: 'Worked on split-step timing on returns.\nNext: return depth from the backhand side.', level: { skill: 'return', tier: 2 } },
  { skills: ['forehand', 'footwork'], note: 'Worked on forehand follow-through and recovery.\nNext: inside-out forehands on short balls.', level: { skill: 'forehand', tier: 3 } },
  { skills: ['volley', 'footwork'], note: 'Worked on volley contact out front.\nNext: low volleys below the net.', level: { skill: 'volley', tier: 2 } },
  { skills: ['serve', 'return'], note: 'Worked on first-serve percentage under pressure.\nNext: return positioning in doubles.', level: { skill: 'serve', tier: 4 } },
  { skills: ['backhand', 'footwork'], note: 'Worked on two-handed backhand extension.\nNext: slice approach shots.', level: { skill: 'backhand', tier: 2 } },
]

export async function seedLearningStates(opts: { avoidDays?: string[] } = {}): Promise<{ noted: number }> {
  assertCalendarFixtureEnv()
  const [a] = await db.query<{ id: string; userId: string }>(
    `SELECT pr.id AS id, u.id AS "userId" FROM providers pr JOIN users u ON u.id = pr.user_id WHERE lower(u.email) = 'alex@demo.vamoverse.app'`)
  if (!a) throw new Error('Learning fixture stopped: the stock coach alex@demo.vamoverse.app is missing.')
  const [m] = await db.query<{ id: string }>(`SELECT id FROM users WHERE lower(email) = 'maya@demo.vamoverse.app'`)
  if (!m) throw new Error('Learning fixture stopped: Maya Chen is missing.')
  const alex = (await loadActor(db, a.userId)) as ProviderActor
  const maya = (await loadActor(db, m.id))!
  const coach = runAs(alex)
  const [court] = await db.query<{ id: string }>(`SELECT id FROM courts WHERE provider_id = $1 AND name = 'Fremont Tennis Center' ORDER BY created_at LIMIT 1`, [a.id])
  if (!court) throw new Error('Learning fixture stopped: the Fremont Tennis Center court is missing.')

  await runAs(maya)('account.update', { aboutMe: MAYA_ABOUT_ME })

  const packByName = async (name: string) => db.query<{ id: string; active: boolean }>(
    `SELECT id, active FROM packages WHERE provider_id = $1 AND name = $2`, [a.id, name])
  for (const pack of [
    { name: PACK_GROUP_TITLE, credits: 6, priceCents: 24000, validDays: 90, durationMinutes: 90, kinds: ['group'], active: true },
    { name: '5 flexible lessons', credits: 5, priceCents: 57500, validDays: 365, durationMinutes: 120, kinds: ['private', 'group'], active: true },
    { name: PACK_HIDDEN_TITLE, credits: 5, priceCents: 40000, validDays: 180, durationMinutes: 60, kinds: ['private'], active: false },
  ] as const) {
    const [found] = await packByName(pack.name)
    await coach('packages.save', { ...pack, kinds: [...pack.kinds], ...(found ? { id: found.id } : {}) })
  }

  const [mayaPlayer] = await db.query<{ id: string }>(`SELECT id FROM players WHERE user_id = $1`, [m.id])
  if (!mayaPlayer) throw new Error('Learning fixture stopped: Maya Chen has no player record.')
  const NOV_DATES = ['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20', '2026-11-23']
  let past = await db.query<{ id: string }>(
    `SELECT s.id FROM sessions s JOIN offerings o ON o.id = s.offering_id
     WHERE s.provider_id = $1 AND o.title = $2 AND s.status = 'scheduled' AND s.ends_at < $3::timestamptz ORDER BY s.starts_at`, [a.id, NOVEMBER_TITLE, CALENDAR_FIXTURE_NOW])
  if (!past.length) {
    const [novStart, novEnd] = shiftSpanPast('2026-12-14', '2026-12-23', opts.avoidDays ?? [])
    const created = await coach('offerings.create', { holidays: 'keep', kind: 'private', title: NOVEMBER_TITLE, capacity: 1, priceCents: 9000,
      methods: ['card', 'venmo', 'zelle'], audience: 'all', courtId: court.id, startDate: novStart, repeatWeekdays: [1, 2, 3], endDate: novEnd,
      startTime: '09:00', durationMinutes: 60, allowOverlap: true })
    const fresh = await db.query<{ id: string }>(
      `SELECT s.id FROM sessions s WHERE s.offering_id = $1 AND s.status = 'scheduled' ORDER BY s.starts_at LIMIT 6`, [created.offering.id])
    if (fresh.length < 6) throw new Error('Learning fixture stopped: the November series did not generate six sessions.')
    for (const [i, f] of fresh.entries()) {
      const made = await runAs(maya)('bookings.create', { sessionId: f.id, method: 'venmo' })
      await coach('bookings.markPaid', { bookingId: made.booking.id, method: 'venmo' })
      await db.query(`UPDATE sessions SET starts_at = (($2 || ' 09:00')::timestamp AT TIME ZONE 'America/Los_Angeles'),
        ends_at = (($2 || ' 09:00')::timestamp AT TIME ZONE 'America/Los_Angeles') + interval '60 minutes' WHERE id = $1`, [f.id, NOV_DATES[i]])
    }
    past = await db.query<{ id: string }>(
      `SELECT s.id FROM sessions s JOIN offerings o ON o.id = s.offering_id
       WHERE s.provider_id = $1 AND o.title = $2 AND s.status = 'scheduled' AND s.ends_at < $3::timestamptz ORDER BY s.starts_at`, [a.id, NOVEMBER_TITLE, CALENDAR_FIXTURE_NOW])
  }
  if (past.length !== 6) throw new Error('Learning fixture stopped: Maya does not have exactly six pre-fixture completed lessons; reset to a fresh disposable database and rerun the composer.')
  const targets = past.map((p) => ({ sessionId: p.id, playerId: mayaPlayer.id }))
  let noted = 0
  for (const [i, t] of targets.entries()) {
    const plan = LESSON_NOTES[i % LESSON_NOTES.length]
    await coach('lessons.setWorkedOn', { sessionId: t.sessionId, playerId: t.playerId, skills: [...plan.skills] })
    await coach('lessons.saveNote', { sessionId: t.sessionId, playerId: t.playerId, note: plan.note })
    await coach('lessons.setLevel', { sessionId: t.sessionId, playerId: t.playerId, skill: plan.level.skill, tier: plan.level.tier })
    noted += 1
  }

  await coach('hours.set', { hours: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, startTime: '15:00', endTime: '20:00' })), gapMinutes: 0 })
  return { noted }
}

const TODO_PAST_TITLE = 'Holiday Warm-Up Group'
const TODO_LADDER_TITLE = 'Ladder Group (NTRP 5–7)'
const TODO_PAST_START = '2026-11-25 16:00:00 America/Los_Angeles'

export const TODO_MIX_SHAPE = {
  sessions: 2, bookings: 3, offerings: 2, events: 0,
  sessionsByTitle: { [TODO_PAST_TITLE]: 1, [TODO_LADDER_TITLE]: 1 } as Record<string, number>,
}

// Build #11 coverage drop (seed banks v2-v9): the coverage fixtures' footprint on the coach's side,
// measured by composing seedRichStates on a scratch lane (sessions 48→53, bookings 147→151):
// second-cardio booking, Dec-8 offer + Dec-12 open single, Sam's Dec-6 private, Dec-9/11 reschedule slots.
const COVERAGE_SHAPE = {
  sessions: 5, bookings: 4, offerings: 5, events: 0,
  sessionsByTitle: { 'Private lesson': 5 } as Record<string, number>,
}

export const RICH_FIXTURE_SHAPE = {
  sessions: CALENDAR_FIXTURE_SHAPE.sessions + MONEY_CHILD_SHAPE.sessions + NOVEMBER_SHAPE.sessions + TODO_MIX_SHAPE.sessions + JUNIOR_SHAPE.sessions + COVERAGE_SHAPE.sessions,
  bookings: CALENDAR_FIXTURE_SHAPE.bookings + MONEY_CHILD_SHAPE.bookings + NOVEMBER_SHAPE.bookings + TODO_MIX_SHAPE.bookings + JUNIOR_SHAPE.bookings + COVERAGE_SHAPE.bookings,
  offerings: CALENDAR_FIXTURE_SHAPE.offerings + MONEY_CHILD_SHAPE.offerings + NOVEMBER_SHAPE.offerings + TODO_MIX_SHAPE.offerings + JUNIOR_SHAPE.offerings + COVERAGE_SHAPE.offerings,
  events: 1,
  sessionsByTitle: Object.fromEntries(
    Object.entries({ ...CALENDAR_FIXTURE_SHAPE.sessionsByTitle, ...MONEY_CHILD_SHAPE.sessionsByTitle, ...NOVEMBER_SHAPE.sessionsByTitle, ...TODO_MIX_SHAPE.sessionsByTitle, ...JUNIOR_SHAPE.sessionsByTitle,
      'Private lesson': (CALENDAR_FIXTURE_SHAPE.sessionsByTitle['Private lesson'] ?? 0) + COVERAGE_SHAPE.sessionsByTitle['Private lesson'] })
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  ) as Record<string, number>,
}

async function moneyWorld() {
  const [a] = await db.query<{ id: string; userId: string }>(
    `SELECT pr.id AS id, u.id AS "userId" FROM providers pr JOIN users u ON u.id = pr.user_id WHERE lower(u.email) = 'alex@demo.vamoverse.app'`)
  if (!a) throw new Error('Money fixture stopped, nothing written: the stock coach alex@demo.vamoverse.app is missing.')
  const [m] = await db.query<{ id: string }>(`SELECT id FROM users WHERE lower(email) = 'maya@demo.vamoverse.app'`)
  if (!m) throw new Error('Money fixture stopped, nothing written: Maya Chen is missing.')
  const alex = (await loadActor(db, a.userId)) as ProviderActor
  const maya = (await loadActor(db, m.id))!
  const [court] = await db.query<{ id: string }>(`SELECT id FROM courts WHERE provider_id = $1 AND name = 'Fremont Tennis Center' ORDER BY created_at LIMIT 1`, [a.id])
  if (!court) throw new Error('Money fixture stopped, nothing written: the Fremont Tennis Center court is missing.')
  return { alex, maya, courtId: court.id }
}

async function singleSession(offeringId: string) {
  const sessions = await db.query<{ id: string }>(`SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at`, [offeringId])
  if (sessions.length !== 1) throw new Error('Money fixture stopped, nothing written: expected exactly one scheduled session.')
  return sessions[0].id
}

export async function seedMoneyStates(): Promise<{ openSessionId: string; paidSessionId: string }> {
  assertCalendarFixtureEnv()
  const { alex, maya, courtId } = await moneyWorld()
  const coach = runAs(alex)
  const runMaya = runAs(maya)
  const offeringByTitle = async (title: string) => db.query<{ id: string }>(
    `SELECT id FROM offerings WHERE provider_id = $1 AND title = $2 AND status = 'active'`, [alex.providerId, title])
  const bookingBy = async (sessionId: string, byUserId: string) => db.query<{ id: string }>(
    `SELECT id FROM bookings WHERE session_id = $1 AND booked_by_user_id = $2`, [sessionId, byUserId])

  let open = (await offeringByTitle(MONEY_OPEN_TITLE))[0]
  if (!open) {
    const created = await coach('offerings.create', { holidays: 'keep', kind: 'private', title: MONEY_OPEN_TITLE, capacity: 1, priceCents: 9000,
      methods: ['card'], audience: 'all', courtId, startDate: '2026-12-09', startTime: '10:00', durationMinutes: 60, allowOverlap: true })
    open = { id: created.offering.id }
  }
  const openSessionId = await singleSession(open.id)
  let openBooking = (await bookingBy(openSessionId, maya.userId))[0]
  if (!openBooking) {
    const made = await runMaya('bookings.create', { sessionId: openSessionId, method: 'card' })
    openBooking = { id: made.booking.id }
  }
  const [openRow] = await db.query<{ status: string; ps: string; pm: string }>(
    `SELECT status, payment_status AS ps, pay_method AS pm FROM bookings WHERE id = $1`, [openBooking.id])
  const openPay = await db.query<{ status: string }>(`SELECT status FROM payments WHERE booking_id = $1`, [openBooking.id])
  if (openRow.status !== 'held' || openRow.ps !== 'due' || openRow.pm !== 'card' || openPay.length !== 1 || openPay[0].status !== 'pending') {
    throw new Error('Money fixture stopped: the open checkout booking is not a held, due card booking with one pending payment.')
  }

  let paid = (await offeringByTitle(MONEY_PAID_TITLE))[0]
  if (!paid) {
    const created = await coach('offerings.create', { holidays: 'keep', kind: 'private', title: MONEY_PAID_TITLE, capacity: 1, priceCents: 6000,
      methods: ['card'], audience: 'all', courtId, startDate: '2026-12-09', startTime: '12:00', durationMinutes: 60, allowOverlap: true })
    paid = { id: created.offering.id }
  }
  const paidSessionId = await singleSession(paid.id)
  let paidBooking = (await bookingBy(paidSessionId, maya.userId))[0]
  if (!paidBooking) {
    const made = await runMaya('bookings.create', { sessionId: paidSessionId, method: 'card' })
    const id = checkoutId(made.checkoutUrl)
    if (!id) throw new Error('Money fixture stopped with a partial state: the paid booking produced no checkout.')
    await simulate(db, 'checkout', id)
    paidBooking = { id: made.booking.id }
  }
  const [paidRow] = await db.query<{ ps: string }>(`SELECT payment_status AS ps FROM bookings WHERE id = $1`, [paidBooking.id])
  if (paidRow.ps !== 'paid') throw new Error('Money fixture stopped: the completed card booking is not paid.')
  return { openSessionId, paidSessionId }
}

export async function seedManagedChild(): Promise<{ guardianId: string; quinnId: string; robinId: string }> {
  assertCalendarFixtureEnv()
  const [a] = await db.query<{ id: string; userId: string }>(
    `SELECT pr.id AS id, u.id AS "userId" FROM providers pr JOIN users u ON u.id = pr.user_id WHERE lower(u.email) = 'alex@demo.vamoverse.app'`)
  if (!a) throw new Error('Managed-child fixture stopped, nothing written: the stock coach alex@demo.vamoverse.app is missing.')
  const alex = (await loadActor(db, a.userId)) as ProviderActor
  const coach = runAs(alex)
  const [known] = await db.query<{ id: string }>(`SELECT id FROM users WHERE lower(email) = $1`, [MANAGED_GUARDIAN.email])
  const guardian = known ? (await loadActor(db, known.id))! : await managedPerson({ email: MANAGED_GUARDIAN.email, name: MANAGED_GUARDIAN.name, phone: MANAGED_GUARDIAN.phone })
  const kidId = async (k: (typeof MANAGED_KIDS)[number]) => {
    const [found] = await db.query<{ id: string }>(`SELECT id FROM players WHERE guardian_user_id = $1 AND display_name = $2 AND removed_at IS NULL`, [guardian.userId, k.name])
    return found?.id ?? (await runAs(guardian)('family.addJunior', { displayName: k.name, birthDate: k.born, gender: k.gender, guardianConsent: true, level: { tier: k.tier } }))!.id
  }
  const quinnId = await kidId(MANAGED_KIDS[0])
  const robinId = await kidId(MANAGED_KIDS[1])
  const [group] = await db.query<{ id: string }>(`SELECT id FROM offerings WHERE provider_id = $1 AND title = $2 AND status = 'active'`, [alex.providerId, MANAGED_GROUP_TITLE])
  const groupId = group?.id ?? (await coach('offerings.create', { holidays: 'keep', kind: 'group', title: MANAGED_GROUP_TITLE, capacity: 4, priceCents: 3500,
    methods: ['card', 'venmo'], audience: 'juniors', courtId: (await db.query<{ id: string }>(`SELECT id FROM courts WHERE provider_id = $1 AND name = 'Fremont Tennis Center' ORDER BY created_at LIMIT 1`, [alex.providerId]))[0].id,
    startDate: '2026-12-10', startTime: '14:00', durationMinutes: 60, allowOverlap: true })).offering.id
  const groupSessionId = await singleSession(groupId)
  for (const playerId of [quinnId, robinId]) {
    const existing = await db.query<{ id: string }>(`SELECT id FROM bookings WHERE session_id = $1 AND player_id = $2`, [groupSessionId, playerId])
    if (!existing.length) {
      const made = await runAs(guardian)('bookings.create', { sessionId: groupSessionId, playerIds: [playerId], method: 'venmo' })
      await coach('bookings.markPaid', { bookingId: made.booking.id, method: 'venmo' })
    }
  }
  const kids = await db.query<{ id: string; user: string | null; guardian: string | null; tier: string | null }>(
    `SELECT id, user_id AS user, guardian_user_id AS guardian, tier FROM players WHERE id = ANY($1)`, [[quinnId, robinId]])
  for (const k of kids) {
    if (k.user !== null || k.guardian !== guardian.userId) throw new Error('Managed-child fixture stopped, nothing written: a junior is not a login-less managed child of Paula Young.')
  }
  const tiers = Object.fromEntries(kids.map((k) => [k.id, k.tier]))
  if (tiers[quinnId] !== 'green_ball' || tiers[robinId] !== 'orange_ball') throw new Error('Managed-child fixture stopped, nothing written: junior tiers are not as seeded.')
  const states = await db.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM bookings WHERE session_id = $1 AND player_id = ANY($2) AND status = 'confirmed' AND payment_status = 'paid_external'`, [groupSessionId, [quinnId, robinId]])
  if (states[0].n !== 2) throw new Error('Managed-child fixture stopped, nothing written: both juniors are not confirmed and paid on the group session.')
  return { guardianId: guardian.userId, quinnId, robinId }
}

const CAMP_TITLE = 'Winter Break Camp'

// YYYY-MM-DD weekdays of the seeded Winter Break Camp window, mirroring
// seedCampEvent exactly (first camp day = seed-run tomorrow, 7-day span,
// Mon–Fri only). Fixture scaffolds pass these as avoidDays so their fixed
// December windows never collide with the rolling camp.
export function campWindowDays(from: Date = new Date()): string[] {
  const first = new Date(from)
  first.setUTCDate(first.getUTCDate() + 1)
  const out: string[] = []
  for (let i = 0; i < 7; i++) {
    const d = new Date(first)
    d.setUTCDate(d.getUTCDate() + i)
    const wd = d.getUTCDay()
    if (wd >= 1 && wd <= 5) out.push(d.toISOString().slice(0, 10))
  }
  return out
}

// Shift a [startDate, endDate] scaffold span forward by whole weeks until none
// of its Mon–Wed occurrences can fall on an avoid day. Whole-week shifts keep
// the occurrence count identical; empty avoidDays returns the span untouched.
function shiftSpanPast(startDate: string, endDate: string, avoidDays: readonly string[]): [string, string] {
  const avoid = new Set(avoidDays)
  let start = startDate
  let end = endDate
  for (let k = 0; k < 4 && spanHitsAvoid(start, end, avoid); k++) {
    start = plusDays(start, 7)
    end = plusDays(end, 7)
  }
  return [start, end]
}

function spanHitsAvoid(startDate: string, endDate: string, avoid: Set<string>): boolean {
  const start = new Date(`${startDate}T00:00:00Z`).getTime()
  const end = new Date(`${endDate}T00:00:00Z`).getTime()
  for (let t = start; t <= end; t += 86_400_000) {
    const d = new Date(t)
    if (d.getUTCDay() >= 1 && d.getUTCDay() <= 3 && avoid.has(d.toISOString().slice(0, 10))) return true
  }
  return false
}

function plusDays(isoDay: string, n: number): string {
  const d = new Date(`${isoDay}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

export async function seedCampEvent(): Promise<{ eventId: string }> {
  assertCalendarFixtureEnv()
  const [a] = await db.query<{ id: string; userId: string }>(
    `SELECT pr.id AS id, u.id AS "userId" FROM providers pr JOIN users u ON u.id = pr.user_id WHERE lower(u.email) = 'alex@demo.vamoverse.app'`)
  if (!a) throw new Error('Camp fixture stopped: the stock coach alex@demo.vamoverse.app is missing.')
  const alex = (await loadActor(db, a.userId)) as ProviderActor
  const coach = runAs(alex)
  const [court] = await db.query<{ id: string }>(`SELECT id FROM courts WHERE provider_id = $1 AND name = 'Fremont Tennis Center' ORDER BY created_at LIMIT 1`, [a.id])
  if (!court) throw new Error('Camp fixture stopped: the Fremont Tennis Center court is missing.')
  let [found] = await db.query<{ id: string; status: string }>(
    `SELECT id, status FROM events WHERE creator_provider_id = $1 AND title = $2`, [a.id, CAMP_TITLE])
  if (!found) {
    // Findability: the camp must open in the future on the seed-run day, so anchor
    // the Mon–Fri window to real now (first day tomorrow), never fixed dates (a fixed
    // Dec 14–18 window goes stale intraday: find.events drops camps whose first day
    // already started). Any 7-day window holds exactly 5 weekdays. Create-only:
    // reruns keep their dates so the idempotence snapshot stays clean.
    const first = new Date()
    first.setUTCDate(first.getUTCDate() + 1)
    const last = new Date(first)
    last.setUTCDate(last.getUTCDate() + 6)
    const isoDay = (d: Date) => d.toISOString().slice(0, 10)
    const created = await coach('events.create', { kind: 'camp', title: CAMP_TITLE,
      description: 'Five mornings of rallies, serves and match play.', audience: 'all', courtId: court.id,
      methods: ['card', 'cash'], capacity: 12, refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 },
      schedule: { startDate: isoDay(first), endDate: isoDay(last), weekdays: [1, 2, 3, 4, 5], startTime: '09:00', endTime: '12:00' },
      pricing: { mode: 'full', priceCents: 15000 } })
    found = { id: (created.event as { id: string }).id, status: 'draft' }
  }
  if (found.status !== 'published') await coach('events.publish', { eventId: found.id })
  const [row] = await db.query<{ status: string; listed: boolean; kind: string; audience: string; capacity: number }>(
    `SELECT status, listed, kind, audience, capacity FROM events WHERE id = $1`, [found.id])
  if (row.status !== 'published' || !row.listed || row.kind !== 'camp' || row.audience !== 'all' || row.capacity !== 12) {
    throw new Error('Camp fixture stopped: the camp is not a published, listed camp for all with capacity 12.')
  }
  const days = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM event_days WHERE event_id = $1 AND status = 'scheduled'`, [found.id])
  if (days[0].n !== 5) throw new Error('Camp fixture stopped: the camp does not have five scheduled days.')
  const price = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM event_options WHERE event_id = $1 AND price_cents = 15000`, [found.id])
  if (price[0].n !== 1) throw new Error('Camp fixture stopped: the camp does not have its whole-camp price option.')
  return { eventId: found.id }
}

const JUNIOR_CAMP_TITLE = 'Winter Junior Camp'
const JUNIOR_CAMP_DAYS = ['2026-12-21', '2026-12-22', '2026-12-23']
const JUNIOR_CAMP_ALL3_PRICE = 22500

const juniorCampKid = async (guardianUserId: string, displayName: string) => {
  const [kid] = await db.query<{ id: string }>(
    `SELECT id FROM players WHERE guardian_user_id = $1 AND display_name = $2 AND removed_at IS NULL`, [guardianUserId, displayName])
  if (!kid) throw new Error(`Junior-camp fixture stopped: ${displayName} is missing.`)
  return kid.id
}

const guardianActor = async (email: string) => {
  const [u] = await db.query<{ id: string }>(`SELECT id FROM users WHERE lower(email) = $1`, [email])
  if (!u) throw new Error(`Junior-camp fixture stopped: ${email} is missing.`)
  return (await loadActor(db, u.id))!
}

export async function seedWinterJuniorCamp(): Promise<{ eventId: string; orderId: string }> {
  assertCalendarFixtureEnv()
  const [a] = await db.query<{ id: string; userId: string }>(
    `SELECT pr.id AS id, u.id AS "userId" FROM providers pr JOIN users u ON u.id = pr.user_id WHERE lower(u.email) = 'alex@demo.vamoverse.app'`)
  if (!a) throw new Error('Junior-camp fixture stopped: the stock coach alex@demo.vamoverse.app is missing.')
  const alex = (await loadActor(db, a.userId)) as ProviderActor
  const coach = runAs(alex)
  const [court] = await db.query<{ id: string }>(`SELECT id FROM courts WHERE provider_id = $1 AND name = 'Fremont Tennis Center' ORDER BY created_at LIMIT 1`,
    [a.id])
  if (!court) throw new Error('Junior-camp fixture stopped: the Fremont Tennis Center court is missing.')
  let [found] = await db.query<{ id: string; status: string }>(
    `SELECT id, status FROM events WHERE creator_provider_id = $1 AND title = $2`, [a.id, JUNIOR_CAMP_TITLE])
  if (!found) {
    const created = await coach('events.create', { kind: 'camp', title: JUNIOR_CAMP_TITLE,
      description: 'Three full days of rallies, serves and match play for juniors.', audience: 'juniors', courtId: court.id,
      methods: ['card', 'cash'], capacity: 20, ageMin: 6, ageMax: 14,
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 },
      schedule: { startDate: '2026-12-21', endDate: '2026-12-23', weekdays: [1, 2, 3], startTime: '09:00', endTime: '15:00' },
      options: [
        { label: 'Sunday Dec 21', priceCents: 8500, dates: ['2026-12-21'] },
        { label: 'Monday Dec 22', priceCents: 8500, dates: ['2026-12-22'] },
        { label: 'Tuesday Dec 23', priceCents: 8500, dates: ['2026-12-23'] },
        { label: 'All 3 days', priceCents: JUNIOR_CAMP_ALL3_PRICE },
      ] })
    found = { id: (created.event as { id: string }).id, status: 'draft' }
  }
  if (found.status !== 'published') await coach('events.publish', { eventId: found.id })
  const opts = await db.query<{ id: string; label: string }>(`SELECT id, label FROM event_options WHERE event_id = $1`, [found.id])
  const all3 = opts.find((o) => o.label === 'All 3 days')
  if (!all3) throw new Error('Junior-camp fixture stopped: the camp does not have its all-3-days price option.')
  const dave = await guardianActor('dave@demo.vamoverse.app')
  const noah = await juniorCampKid(dave.userId, 'Noah Kim')
  const leo = await juniorCampKid(dave.userId, 'Leo Kim')
  const existingOrder = await db.query<{ id: string }>(
    `SELECT o.id FROM orders o JOIN event_registrations r ON r.order_id = o.id WHERE o.payer_user_id = $1 AND r.event_id = $2 LIMIT 1`, [dave.userId, found.id])
  let orderId = existingOrder[0]?.id
  if (!orderId) {
    const made = await runAs(dave)('events.register', { eventId: found.id,
      entries: [{ playerId: noah, optionId: all3.id }, { playerId: leo, optionId: all3.id }], photoConsent: true, method: 'cash' }) as unknown as { order: { id: string } }
    orderId = made.order.id
  }
  if (orderId) {
    // Rerun renews: upgrade any held/expired rows to the enrolled shape (same order, same price).
    for (const kid of [noah, leo]) {
      const [reg] = await db.query<{ id: string; status: string }>(
        `SELECT id, status FROM event_registrations WHERE event_id = $1 AND player_id = $2 AND status <> 'cancelled'`, [found.id, kid])
      if (reg && reg.status !== 'confirmed') {
        await db.query(
          `UPDATE event_registrations SET status = 'confirmed', payment_status = 'due', pay_method = 'cash',
             balance_due_cents = 22500, hold_expires_at = NULL, offer_expires_at = NULL, order_id = $1, updated_at = now()
           WHERE id = $2`, [orderId, reg.id])
        await tx(async (t) => { await addClient(t, a.id, kid, 'booking') })
      }
    }
  }
  await db.query(`UPDATE orders SET created_at = '2026-12-14T10:00:00Z' WHERE id = $1`, [orderId])
  const others: [string, string][] = [
    ['sarah.calendar@demo.vamoverse.app', 'Ava Patel'], ['dana.calendar@demo.vamoverse.app', 'Ryan Cole'],
    ['amy.calendar@demo.vamoverse.app', 'Chloe Wu'], ['rosa.calendar@demo.vamoverse.app', 'Mia Lopez'],
    ['ken.calendar@demo.vamoverse.app', 'Ben Ito'], ['dana.calendar@demo.vamoverse.app', 'Max Cole'],
  ]
  for (const [email, name] of others) {
    const guardian = await guardianActor(email)
    const kid = await juniorCampKid(guardian.userId, name)
    const [ex] = await db.query<{ id: string }>(
      `SELECT id FROM event_registrations WHERE event_id = $1 AND player_id = $2 AND status <> 'cancelled'`, [found.id, kid])
    if (ex) continue
    const made = await runAs(guardian)('events.register', { eventId: found.id,
      entries: [{ playerId: kid, optionId: all3.id }], photoConsent: true,
      method: name === 'Ava Patel' ? 'card' : 'cash' }) as unknown as { registration: { id: string }; checkoutUrl: string | null }
    if (name === 'Ava Patel') {
      const id = checkoutId(made.checkoutUrl)
      if (!id) throw new Error('Junior-camp fixture stopped with a partial state: Ava\u2019s registration produced no checkout.')
      await simulate(db, 'checkout', id)
    }
  }
  const [day22] = await db.query<{ id: string; status: string }>(`SELECT id, status FROM event_days WHERE event_id = $1 AND date = '2026-12-22'`, [found.id])
  if (!day22) throw new Error('Junior-camp fixture stopped: the Dec 22 day is missing.')
  if (day22.status !== 'cancelled') await coach('events.cancelDay', { eventId: found.id, dayId: day22.id, reason: 'Rain' })
  const [row] = await db.query<{ status: string; listed: boolean; kind: string; audience: string; capacity: number }>(
    `SELECT status, listed, kind, audience, capacity FROM events WHERE id = $1`, [found.id])
  if (row.status !== 'published' || !row.listed || row.kind !== 'camp' || row.audience !== 'juniors' || row.capacity !== 20) {
    throw new Error('Junior-camp fixture stopped: the camp is not a published, listed juniors camp with capacity 20.')
  }
  const days = await db.query<{ date: string; status: string; reason: string | null }>(
    `SELECT date::text AS date, status, cancel_reason AS reason FROM event_days WHERE event_id = $1 ORDER BY date`, [found.id])
  if (days.length !== 3 || days[0].status !== 'scheduled' || days[1].status !== 'cancelled' || days[1].reason !== 'Rain' || days[2].status !== 'scheduled') {
    throw new Error('Junior-camp fixture stopped: Dec 22 is not the Rain-cancelled day.')
  }
  const states = await db.query<{ name: string; ps: string }>(
    `SELECT p.display_name AS name, r.payment_status AS ps FROM event_registrations r JOIN players p ON p.id = r.player_id WHERE r.event_id = $1 AND r.status <> 'cancelled'`, [found.id])
  if (states.length !== 8) throw new Error(`Junior-camp fixture stopped: expected 8 campers, found ${states.length}.`)
  const byName = Object.fromEntries(states.map((r) => [r.name, r.ps]))
  for (const name of ['Noah Kim', 'Leo Kim', 'Ryan Cole', 'Chloe Wu', 'Mia Lopez', 'Ben Ito', 'Max Cole']) {
    if (byName[name] === 'paid' || byName[name] === 'paid_external') throw new Error(`Junior-camp fixture stopped: ${name} is paid but should be unpaid.`)
  }
  if (byName['Ava Patel'] !== 'paid' && byName['Ava Patel'] !== 'paid_external') throw new Error('Junior-camp fixture stopped: Ava is not paid on the camp.')
  return { eventId: found.id, orderId }
}

const ONE_TIME_CLINIC_TITLE = 'One-time Clinic'

// Non-repeating clinic (no repeatWeekdays + default slotsPerDay 1): its
// sessions are oneTime, so B-lite phone invites verify on lanes. Created here
// (not in the stock seed) so the calendar fixture's stock-shape guard holds.
export async function seedOneTimeClinic(): Promise<{ offeringId: string; sessionId: string }> {
  assertCalendarFixtureEnv()
  const [a] = await db.query<{ id: string; userId: string }>(
    `SELECT pr.id AS id, u.id AS "userId" FROM providers pr JOIN users u ON u.id = pr.user_id WHERE lower(u.email) = 'alex@demo.vamoverse.app'`)
  if (!a) throw new Error('One-time-clinic fixture stopped: the stock coach alex@demo.vamoverse.app is missing.')
  const alex = (await loadActor(db, a.userId)) as ProviderActor
  const coach = runAs(alex)
  const [court] = await db.query<{ id: string }>(`SELECT id FROM courts WHERE provider_id = $1 AND name = 'Fremont Tennis Center' ORDER BY created_at LIMIT 1`,
    [a.id])
  if (!court) throw new Error('One-time-clinic fixture stopped: the Fremont Tennis Center court is missing.')
  const [found] = await db.query<{ id: string }>(`SELECT id FROM offerings WHERE provider_id = $1 AND title = $2`, [a.id, ONE_TIME_CLINIC_TITLE])
  if (found) {
    const [ses] = await db.query<{ id: string }>(`SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1`, [found.id])
    return { offeringId: found.id, sessionId: ses.id }
  }
  const created = await coach('offerings.create', { holidays: 'keep',
    kind: 'group', title: ONE_TIME_CLINIC_TITLE, capacity: 4, priceCents: 4000, methods: ['card', 'venmo', 'zelle'],
    discipline: 'doubles', levelSystem: 'ntrp', levelMin: 3, levelMax: 4, courtId: court.id,
    startDate: '2026-12-19', startTime: '10:00', durationMinutes: 90,
  } as never)
  const [ses] = await db.query<{ id: string }>(`SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1`, [(created as unknown as { offering: { id: string } }).offering.id])
  return { offeringId: (created as unknown as { offering: { id: string } }).offering.id, sessionId: ses.id }
}

export async function seedJuniorCampInvite(): Promise<{ eventId: string; registrationId: string }> {  assertCalendarFixtureEnv()
  const [a] = await db.query<{ id: string; userId: string }>(
    `SELECT pr.id AS id, u.id AS "userId" FROM providers pr JOIN users u ON u.id = pr.user_id WHERE lower(u.email) = 'alex@demo.vamoverse.app'`)
  if (!a) throw new Error('Camp-invite fixture stopped: the stock coach alex@demo.vamoverse.app is missing.')
  const alex = (await loadActor(db, a.userId)) as ProviderActor
  const coach = runAs(alex)
  const [court] = await db.query<{ id: string }>(`SELECT id FROM courts WHERE provider_id = $1 AND name = 'Fremont Tennis Center' ORDER BY created_at LIMIT 1`,
    [a.id])
  if (!court) throw new Error('Camp-invite fixture stopped: the Fremont Tennis Center court is missing.')
  const [junior] = await db.query<{ id: string; status: string }>(
    `SELECT id, status FROM events WHERE creator_provider_id = $1 AND title = 'Junior Camp'`, [a.id])
  let found = junior
  if (found) {
    const dates = await db.query<{ date: string }>(`SELECT date::text AS date FROM event_days WHERE event_id = $1 ORDER BY date`, [found.id])
    if (dates.map((d) => d.date).join(',') !== '2026-12-28,2026-12-29,2026-12-30') {
      throw new Error('Camp-invite fixture stopped: an unrelated Junior Camp already exists.')
    }
  }
  if (!found) {
    const created = await coach('events.create', { kind: 'camp', title: 'Junior Camp',
      description: 'Three full days of technique, footwork and match play.', audience: 'juniors', courtId: court.id,
      methods: ['card', 'cash'], capacity: 20, ageMin: 6, ageMax: 14,
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 },
      schedule: { startDate: '2026-12-28', endDate: '2026-12-30', weekdays: [1, 2, 3], startTime: '09:00', endTime: '15:00' },
      options: [
        { label: 'Monday Dec 28', priceCents: 8500, dates: ['2026-12-28'] },
        { label: 'Tuesday Dec 29', priceCents: 8500, dates: ['2026-12-29'] },
        { label: 'Wednesday Dec 30', priceCents: 8500, dates: ['2026-12-30'] },
        { label: 'All 3 days', priceCents: JUNIOR_CAMP_ALL3_PRICE },
      ] })
    found = { id: (created.event as { id: string }).id, status: 'draft' }
  }
  if (found.status !== 'published') await coach('events.publish', { eventId: found.id })
  const [all3] = await db.query<{ id: string }>(`SELECT id FROM event_options WHERE event_id = $1 AND label = 'All 3 days'`, [found.id])
  if (!all3) throw new Error('Camp-invite fixture stopped: the camp does not have its all-3-days price option.')
  const dave = await guardianActor('dave@demo.vamoverse.app')
  const leo = await juniorCampKid(dave.userId, 'Leo Kim')
  const [ex] = await db.query<{ id: string; status: string }>(
    `SELECT id, status FROM event_registrations WHERE event_id = $1 AND player_id = $2 AND status <> 'cancelled'`, [found.id, leo])
  // Leo's invite stays a pending held signup, but the product's 30-minute real-clock hold
  // would expire mid-lane: pin the hold 30 days out on every run, and renew expired rows.
  let registrationId = ex && ex.status !== 'cancelled' ? ex.id : null
  if (registrationId && (ex.status === 'held' || ex.status === 'expired')) {
    // Renew only when the hold is gone or short; otherwise leave the row untouched (idempotent).
    const [stale] = await db.query<{ id: string }>(
      `SELECT id FROM event_registrations
       WHERE id = $1 AND (status = 'expired' OR hold_expires_at IS NULL OR hold_expires_at < now() + interval '7 days')`,
      [registrationId])
    if (stale) {
      await db.query(
        `UPDATE event_registrations SET status = 'held', hold_expires_at = now() + interval '30 days', updated_at = now()
         WHERE id = $1`, [registrationId])
    }
  }
  if (!registrationId) {
    const made = await runAs(dave)('events.register', { eventId: found.id,
    entries: [{ playerId: leo, optionId: all3.id }], photoConsent: true, method: 'card' }) as unknown as { registration: { id: string; status: string } }
  if (made.registration.status !== 'held') throw new Error(`Camp-invite fixture stopped: Leo\u2019s signup is ${made.registration.status}, not a pending held signup.`)
  await db.query(
    `UPDATE event_registrations SET hold_expires_at = now() + interval '30 days', updated_at = now() WHERE id = $1`,
    [made.registration.id])
    registrationId = made.registration.id
  }
  // Frame 257: the invite must be VISIBLE with the mock's verbatim pair (Dave sees
  // "Alex invited me to Junior Camp for Leo.", Alex sees "I invited Dave to Junior Camp for
  // Leo."). A held registration joins no camp thread (first-join records confirmed regs only),
  // so post the product's invite update into the Dave↔Alex direct thread (deduped by event key).
  const posted = await tx(async (t) => postUpdate(t, {
    kind: 'invite', eventKey: `invite:${registrationId}:invited`, actor: 'coach',
    target: { direct: { providerId: a.id, familyUserId: dave.userId } },
    params: { family: 'Dave', item: 'Junior Camp for Leo', coach: 'Alex', who: 'you' },
    subject: { type: 'registration', id: registrationId },
  }))
  // Historical invite: stamp the post back to Nov 29 so the thread reads as an
  // old invite instead of piling onto the seed-run day. Keyed by event_key (the
  // post's own dedup key): fixed value, so reruns converge and nothing else moves.
  await db.query(`UPDATE messages SET created_at = '2026-11-29T17:05:00.000Z' WHERE event_key = $1`,
    [`invite:${registrationId}:invited`])
  if (posted.posted.length === 0 && posted.skipped === 'no_thread') {
    throw new Error('Camp-invite fixture stopped: the Dave↔Alex direct thread is missing.')
  }
  return { eventId: found.id, registrationId }
}

export async function seedSamPackAndPhoto(): Promise<{ packageId: string; photoUrl: string }> {
  assertCalendarFixtureEnv()
  const [sam] = await db.query<{ id: string }>(`SELECT id FROM users WHERE lower(email) = 'sam@demo.vamoverse.app'`)
  if (!sam) throw new Error('Sam fixture stopped: sam@demo.vamoverse.app is missing.')
  const actor = (await loadActor(db, sam.id))!
  if (!actor.providerId) throw new Error('Sam fixture stopped: Sam is not a provider.')
  const packs = await runAs(actor)('packages.list', {}) as unknown as { id: string; name: string }[]
  let pack = packs.find((p) => p.name === '5 hitting sessions')
  if (!pack) {
    pack = await runAs(actor)('packages.save', { name: '5 hitting sessions', credits: 5, priceCents: 27500,
      validDays: null, durationMinutes: 90, kinds: ['hitting'] }) as unknown as { id: string; name: string }
  }
  const [row] = await db.query<{ avatar: string | null }>(`SELECT avatar_url AS avatar FROM users WHERE id = $1`, [sam.id])
  let photoUrl = row.avatar
  // Portrait art replaces the old flat placeholder: re-set only when the stored bytes differ
  // (server processing is deterministic, so a matching avatar writes nothing).
  const samArt = Buffer.from(SEED_AVATAR_ART.sam, 'base64')
  const samProcessed = await sharp(samArt).rotate().resize(512, 512, { fit: 'cover' }).jpeg({ quality: 82, mozjpeg: true }).toBuffer()
  const [current] = photoUrl?.startsWith('/api/photos/')
    ? await db.query<{ bytes: Buffer }>(`SELECT bytes FROM photos WHERE id = $1`, [photoUrl.slice('/api/photos/'.length)])
    : []
  if (!photoUrl || !current || !current.bytes.equals(samProcessed)) {
    photoUrl = (await runAs(actor)('photos.set', { image: SEED_AVATAR_ART.sam }) as unknown as { photoUrl: string }).photoUrl
  }
  const [check] = await db.query<{ credits: number; price: number; valid: number | null; minutes: number | null }>(
    `SELECT credits, price_cents AS price, valid_days AS valid, duration_minutes AS minutes FROM packages WHERE id = $1`, [pack.id])
  if (check.credits !== 5 || check.price !== 27500 || check.valid !== null || check.minutes !== 90) {
    throw new Error('Sam fixture stopped: the 5-hitting-sessions pack is not 5 credits, $275, no expiry, 90 minutes.')
  }
  return { packageId: pack.id, photoUrl: photoUrl! }
}

export async function seedSummerCampThread(): Promise<{ eventId: string; threadId: string }> {
  assertCalendarFixtureEnv()
  const [a] = await db.query<{ id: string; userId: string }>(
    `SELECT pr.id AS id, u.id AS "userId" FROM providers pr JOIN users u ON u.id = pr.user_id WHERE lower(u.email) = 'alex@demo.vamoverse.app'`)
  if (!a) throw new Error('Summer-camp fixture stopped: the stock coach alex@demo.vamoverse.app is missing.')
  const alex = (await loadActor(db, a.userId)) as ProviderActor
  const coach = runAs(alex)
  const [court] = await db.query<{ id: string }>(`SELECT id FROM courts WHERE provider_id = $1 AND name = 'Fremont Tennis Center' ORDER BY created_at LIMIT 1`,
    [a.id])
  if (!court) throw new Error('Summer-camp fixture stopped: the Fremont Tennis Center court is missing.')
  let [found] = await db.query<{ id: string; status: string }>(
    `SELECT id, status FROM events WHERE creator_provider_id = $1 AND title = 'Summer Camp 2026'`, [a.id])
  if (!found) {
    const created = await coach('events.create', { kind: 'camp', title: 'Summer Camp 2026',
      description: 'A week of drills, footwork and match play.', audience: 'juniors', courtId: court.id,
      methods: ['venmo', 'cash'], capacity: 12, ageMin: 8, ageMax: 14,
      schedule: { startDate: '2026-12-14', endDate: '2026-12-18', weekdays: [1, 2, 3, 4, 5], startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Whole week', priceCents: 32500 }] })
    found = { id: (created.event as { id: string }).id, status: 'draft' }
  }
  if (found.status === 'draft') await coach('events.publish', { eventId: found.id })
  const [opt] = await db.query<{ id: string }>(`SELECT id FROM event_options WHERE event_id = $1 AND label = 'Whole week'`, [found.id])
  if (!opt) throw new Error('Summer-camp fixture stopped: the camp does not have its whole-week price option.')
  const dave = await guardianActor('dave@demo.vamoverse.app')
  const noah = await juniorCampKid(dave.userId, 'Noah Kim')
  const [ex] = await db.query<{ id: string }>(
    `SELECT id FROM event_registrations WHERE event_id = $1 AND player_id = $2 AND status <> 'cancelled'`, [found.id, noah])
  if (!ex) {
    await runAs(dave)('events.register', { eventId: found.id,
      entries: [{ playerId: noah, optionId: opt.id }], photoConsent: true, method: 'venmo' })
  }
  await db.query(
    `UPDATE event_days d SET date = v.day, starts_at = (v.day + time '09:00') AT TIME ZONE 'America/Los_Angeles', ends_at = (v.day + time '12:00') AT TIME ZONE 'America/Los_Angeles'
     FROM (SELECT id, DATE '2026-07-13' + (row_number() OVER (ORDER BY date) - 1)::int AS day FROM event_days WHERE event_id = $1) v WHERE d.id = v.id`, [found.id])
  await db.query(`UPDATE events SET status = 'completed' WHERE id = $1`, [found.id])
  const started = await coach('messages.start', { eventId: found.id }) as unknown as { threadId: string }
  const have = new Set((await db.query<{ body: string }>(`SELECT body FROM messages WHERE conversation_id = $1`, [started.threadId])).map((m) => m.body))
  if (!have.has('Thanks for a great week at Summer Camp!')) {
    await coach('messages.send', { threadId: started.threadId, body: 'Thanks for a great week at Summer Camp!' })
  }
  const [seen] = await db.query<{ id: string }>(
    `SELECT c.id FROM conversations c JOIN event_registrations r ON r.event_id = c.event_id WHERE c.event_id = $1 AND c.kind = 'event' AND r.booked_by_user_id = $2 LIMIT 1`,
    [found.id, dave.userId])
  if (!seen) throw new Error('Summer-camp fixture stopped: Dave does not see the Summer Camp thread.')
  return { eventId: found.id, threadId: started.threadId }
}

export async function seedCoachMovedLesson(): Promise<{ sessionId: string; bookingId: string }> {
  // The Dec 1 session is past, so sessions.update refuses it; seed the exact end state a coach move writes.
  assertCalendarFixtureEnv()
  const [a] = await db.query<{ id: string; userId: string }>(
    `SELECT pr.id AS id, u.id AS "userId" FROM providers pr JOIN users u ON u.id = pr.user_id WHERE lower(u.email) = 'alex@demo.vamoverse.app'`)
  if (!a) throw new Error('Moved-lesson fixture stopped: the stock coach alex@demo.vamoverse.app is missing.')
  const [offering] = await db.query<{ id: string }>(
    `SELECT id FROM offerings WHERE provider_id = $1 AND title = 'Junior Development (10–14)' ORDER BY created_at LIMIT 1`, [a.id])
  if (!offering) throw new Error('Moved-lesson fixture stopped: Junior Development (10–14) is missing.')
  const [session] = await db.query<{ id: string; starts: string }>(
    `SELECT id, (starts_at AT TIME ZONE 'America/Los_Angeles')::text AS starts FROM sessions WHERE offering_id = $1 AND (starts_at AT TIME ZONE 'America/Los_Angeles')::date = '2026-12-01' ORDER BY starts_at LIMIT 1`,
    [offering.id])
  if (!session) throw new Error('Moved-lesson fixture stopped: the Dec 1 Junior Development session is missing.')
  if (!session.starts.includes('16:30')) {
    await db.query(
      `UPDATE sessions SET starts_at = (DATE '2026-12-01' + time '16:30') AT TIME ZONE 'America/Los_Angeles',
        ends_at = (DATE '2026-12-01' + time '18:00') AT TIME ZONE 'America/Los_Angeles', updated_at = now() WHERE id = $1`, [session.id])
  }
  let [booking] = await db.query<{ id: string }>(
    `SELECT b.id FROM bookings b JOIN players p ON p.id = b.player_id
     WHERE b.session_id = $1 AND p.display_name = 'Noah Kim' AND b.status = ANY($2)`, [session.id, ['held', 'invited', 'requested', 'confirmed', 'waitlisted', 'offered']])
  if (!booking) {
    // Self-healing: testers may have moved or cancelled Noah's Dec 1 booking (e.g. rescheduled to Dec 10).
    // Recreate it as it was (Dave-booked, confirmed) and reapply the unanswered coach move below.
    const [d] = await db.query<{ id: string }>(`SELECT id FROM users WHERE lower(email) = 'dave@demo.vamoverse.app'`)
    if (!d) throw new Error('Moved-lesson fixture stopped: Dave is missing.')
    const [noah] = await db.query<{ id: string }>(
      `SELECT p.id FROM players p WHERE p.guardian_user_id = $1 AND p.display_name = 'Noah Kim'`, [d.id])
    if (!noah) throw new Error('Moved-lesson fixture stopped: Noah Kim is missing.')
    const [price] = await db.query<{ cents: number }>(`SELECT price_cents AS cents FROM offerings WHERE id = $1`, [offering.id])
    const healedId = newId('bkg')
    await db.query(
      `INSERT INTO bookings (id, session_id, offering_id, provider_id, player_id, player_name, booked_by_user_id,
         status, price_cents, payment_status, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, 'Noah Kim', $6, 'confirmed', $7, 'due', now(), now())`,
      [healedId, session.id, offering.id, a.id, noah.id, d.id, price?.cents ?? 4000])
    booking = { id: healedId }
  }
  await db.query(
    `UPDATE bookings SET moved_by_coach = true, moved_at = COALESCE(moved_at, now()), move_answered_at = NULL, move_reminded_at = NULL,
       moved_from = CASE WHEN moved_at IS NOT NULL AND move_answered_at IS NULL AND moved_from IS NOT NULL THEN moved_from
         ELSE (DATE '2026-12-01' + time '16:00') AT TIME ZONE 'America/Los_Angeles' END
     WHERE id = $1`, [booking.id])
  const [check] = await db.query<{ moved: boolean; from: string | null; answered: string | null }>(
    `SELECT moved_by_coach AS moved, (moved_from AT TIME ZONE 'America/Los_Angeles')::text AS "from", move_answered_at::text AS answered FROM bookings WHERE id = $1`, [booking.id])
  if (!check.moved || check.answered !== null) {
    throw new Error('Moved-lesson fixture stopped: Noah\u2019s booking is not an unanswered coach move.')
  }
  if (check.from === null || !check.from.includes('16:00')) {
    throw new Error('Moved-lesson fixture stopped: the move does not record the 4 PM start.')
  }
  // Frame 256: post the move through the product's moved path so Dave's thread with Alex carries
  // "Alex moved Noah's Tuesday group to 4:30 PM. Can I make it?" (deduped by event key on reruns).
  const [lite] = await db.query<{ id: string; providerId: string; playerId: string | null; playerName: string; bookedBy: string }>(
    `SELECT id, provider_id AS "providerId", player_id AS "playerId", player_name AS "playerName", booked_by_user_id AS "bookedBy"
     FROM bookings WHERE id = $1`, [booking.id])
  const [coachName] = await db.query<{ name: string }>(
    `SELECT display_name AS name FROM users WHERE id = $1`, [a.userId])
  const [times] = await db.query<{ starts: string; movedFrom: string | null }>(
    `SELECT starts_at AS starts, moved_from AS "movedFrom" FROM sessions s JOIN bookings b ON b.session_id = s.id WHERE b.id = $1`, [booking.id])
  await tx(async (t) => {
    await postBookingMovedUpdate(t,
      { id: lite.id, providerId: lite.providerId, playerId: lite.playerId, playerName: lite.playerName, bookedByUserId: lite.bookedBy },
      { providerId: a.id, providerName: coachName?.name ?? 'Alex', kind: 'group', title: 'Junior Development (10–14)',
        startsAt: new Date(times.starts), timezone: 'America/Los_Angeles' } as Parameters<typeof postBookingMovedUpdate>[2],
      new Date(times.movedFrom ?? (check.from as string)))
  })
  // Historical move: the Dec-1 lesson's move was announced the day before, so stamp
  // the update to Nov 30 instead of the seed-run day. Scoped to this booking's moved
  // update: fixed value, reruns converge, other threads untouched.
  await db.query(`UPDATE messages SET created_at = '2026-11-30T23:00:00.000Z'
    WHERE subject_id = $1 AND update_kind = 'booking_moved'`, [booking.id])
  return { sessionId: session.id, bookingId: booking.id }
}

export async function seedCampDayPlan(): Promise<{ eventId: string; dayId: string; plan: string }> {
  assertCalendarFixtureEnv()
  const [a] = await db.query<{ id: string; userId: string }>(
    `SELECT pr.id AS id, u.id AS "userId" FROM providers pr JOIN users u ON u.id = pr.user_id WHERE lower(u.email) = 'alex@demo.vamoverse.app'`)
  if (!a) throw new Error('Day-plan fixture stopped: the stock coach alex@demo.vamoverse.app is missing.')
  const alex = (await loadActor(db, a.userId)) as ProviderActor
  const [camp] = await db.query<{ id: string }>(
    `SELECT id FROM events WHERE creator_provider_id = $1 AND title = 'Winter Junior Camp'`, [a.id])
  if (!camp) throw new Error('Day-plan fixture stopped: Winter Junior Camp is missing; seed it first.')
  const [day] = await db.query<{ id: string }>(`SELECT id FROM event_days WHERE event_id = $1 AND date = '2026-12-23'`, [camp.id])
  if (!day) throw new Error('Day-plan fixture stopped: the Dec 23 day is missing.')
  const posted = await runAs(alex)('events.postDayPlan', { eventId: camp.id, dayId: day.id,
    skills: ['volley', 'strategy'], note: 'Serves and point play. Bring water.' }) as unknown as { plan: string }
  if (posted.plan !== 'volley, strategy. Serves and point play. Bring water.') {
    throw new Error('Day-plan fixture stopped: the Dec 23 plan text is not the mock plan.')
  }
  return { eventId: camp.id, dayId: day.id, plan: posted.plan }
}


const CLINIC_ANNOUNCEMENTS = [
  'Bring a water bottle. Courts 3\u20134 this week.',
  'Bring a racquet and arrive 10 minutes early.',
]

export async function seedClinicAnnouncements(): Promise<{ threadId: string; posted: number }> {
  assertCalendarFixtureEnv()
  const stock = await stockAlex()
  const alex = (await loadActor(db, stock.userId)) as ProviderActor
  const [offering] = await db.query<{ id: string }>(`SELECT id FROM offerings WHERE provider_id = $1 AND title = '3.5 Doubles Clinic' ORDER BY created_at LIMIT 1`,
    [stock.providerId])
  if (!offering) throw new Error('Clinic-announcement fixture stopped: the 3.5 Doubles Clinic offering is missing.')
  const [upcoming] = await db.query<{ id: string }>(
    `SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' AND starts_at > now()`, [offering.id])
  if (!upcoming) {
    // Later lane states may have booked over Dec 16 (e.g. RichStates books Ladder Group there);
    // walk forward to the first Wednesday the coach can actually add.
    let added = false
    const [tzRow] = await db.query<{ tz: string }>('SELECT timezone AS tz FROM offerings WHERE id = $1', [offering.id]);
    const base = todayIn(tzRow.tz);
    const dates: string[] = [];
    for (let i = 1; dates.length < 4 && i < 60; i++) { const d = addDays(base, i); if (weekdayOf(d) === 3) dates.push(d); }
    for (const date of dates) {
      try {
        await runAs(alex)('offerings.addDate', { offeringId: offering.id, date, allowOverlap: true })
        added = true
        break
      } catch (error) {
        if (!(error instanceof Error) || !error.message.includes('already have')) throw error
      }
    }
    if (!added) throw new Error('Clinic-announcement fixture stopped: no upcoming Wednesday fits the clinic.')
  }
  const [target] = await db.query<{ id: string }>(
    `SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' AND starts_at > now() ORDER BY starts_at LIMIT 1`, [offering.id])
  if (!target) throw new Error('Clinic-announcement fixture stopped: no upcoming Wednesday fits the clinic.')
  const { threadId } = await runAs(alex)('messages.start', { sessionId: target.id })
  const have = new Set((await db.query<{ body: string }>(`SELECT body FROM messages WHERE conversation_id = $1`, [threadId])).map((m) => m.body))
  let posted = 0
  for (const body of CLINIC_ANNOUNCEMENTS) {
    if (have.has(body)) continue
    await runAs(alex)('messages.announce', { threadId, body })
    posted += 1
  }
  return { threadId, posted }
}

const NOTIFY_TARGET = { reminder24h: true, reminder2h: true, quietHours: true, quietFrom: '22:00', quietTo: '07:00' } as const

export async function seedNotificationStates(): Promise<{ userId: string }> {
  assertCalendarFixtureEnv()
  const [a] = await db.query<{ id: string }>(
    `SELECT u.id AS id FROM providers pr JOIN users u ON u.id = pr.user_id WHERE lower(u.email) = 'alex@demo.vamoverse.app'`)
  if (!a) throw new Error('Notify fixture stopped: the stock coach alex@demo.vamoverse.app is missing.')
  const alex = (await loadActor(db, a.id))!
  const current = await runAs(alex)('notifications.preferences', {}) as unknown as Record<string, unknown>
  const wanted: [string, unknown][] = Object.entries(NOTIFY_TARGET)
  if (wanted.some(([k, v]) => current[k] !== v)) {
    await runAs(alex)('notifications.setPreferences', { ...NOTIFY_TARGET })
  }
  const after = await runAs(alex)('notifications.preferences', {}) as unknown as Record<string, unknown>
  for (const [k, v] of wanted) {
    if (after[k] !== v) throw new Error('Notify fixture stopped: reminders + quiet hours are not ON with the default window.')
  }
  return { userId: a.id }
}


export async function seedTodoMix(): Promise<{ pastSessionId: string; requestBookingId: string }> {
  assertCalendarFixtureEnv()
  const [a] = await db.query<{ id: string; userId: string }>(
    `SELECT pr.id AS id, u.id AS "userId" FROM providers pr JOIN users u ON u.id = pr.user_id WHERE lower(u.email) = 'alex@demo.vamoverse.app'`)
  if (!a) throw new Error('Todo fixture stopped: the stock coach alex@demo.vamoverse.app is missing.')
  const alex = (await loadActor(db, a.userId)) as ProviderActor
  const coach = runAs(alex)
  const actorByEmail = async (email: string) => {
    const [u] = await db.query<{ id: string }>(`SELECT id FROM users WHERE lower(email) = $1`, [email])
    if (!u) throw new Error(`Todo fixture stopped: ${email} is missing.`)
    return (await loadActor(db, u.id))!
  }
  const ken = await actorByEmail('ken.calendar@demo.vamoverse.app')
  const tina = await actorByEmail('tina.calendar@demo.vamoverse.app')
  const [court] = await db.query<{ id: string }>(`SELECT id FROM courts WHERE provider_id = $1 AND name = 'Fremont Tennis Center' ORDER BY created_at LIMIT 1`, [a.id])
  if (!court) throw new Error('Todo fixture stopped: the Fremont Tennis Center court is missing.')
  const offeringByTitle = async (title: string) => db.query<{ id: string }>(
    `SELECT id FROM offerings WHERE provider_id = $1 AND title = $2 AND status = 'active'`, [alex.providerId, title])
  const singleSession = async (offeringId: string) => {
    const sessions = await db.query<{ id: string }>(`SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at`, [offeringId])
    if (sessions.length !== 1) throw new Error('Todo fixture stopped: expected exactly one scheduled session.')
    return sessions[0].id
  }

  let past = (await offeringByTitle(TODO_PAST_TITLE))[0]
  if (!past) {
    const created = await coach('offerings.create', { holidays: 'keep', kind: 'group', title: TODO_PAST_TITLE, capacity: 4, priceCents: 3500,
      methods: ['card', 'venmo'], audience: 'all', courtId: court.id, startDate: '2026-12-15', startTime: '16:00', durationMinutes: 60 })
    past = { id: created.offering.id }
  }
  const pastSessionId = await singleSession(past.id)
  for (const player of [ken, tina]) {
    const [playerRow] = await db.query<{ id: string }>(`SELECT id FROM players WHERE user_id = $1`, [player.userId])
    const existing = await db.query<{ id: string; status: string; ps: string }>(
      `SELECT id, status, payment_status AS ps FROM bookings WHERE session_id = $1 AND player_id = $2`, [pastSessionId, playerRow.id])
    if (!existing.length) {
      const made = await runAs(player)('bookings.create', { sessionId: pastSessionId, method: 'venmo' })
      await coach('bookings.markPaid', { bookingId: made.booking.id, method: 'venmo' })
    }
  }
  const [when] = await db.query<{ starts: Date }>(`SELECT starts_at AS starts FROM sessions WHERE id = $1`, [pastSessionId])
  if (Math.abs(new Date(when.starts).getTime() - Date.parse('2026-11-26T00:00:00Z')) > 60_000) {
    await db.query(`UPDATE sessions SET starts_at = $2::timestamptz, ends_at = $2::timestamptz + make_interval(mins => 60) WHERE id = $1`,
      [pastSessionId, TODO_PAST_START])
  }
  const states = await db.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM bookings WHERE session_id = $1 AND status = 'confirmed' AND payment_status = 'paid_external'`, [pastSessionId])
  if (states[0].n !== 2) throw new Error('Todo fixture stopped: the past group session does not have two confirmed paid bookings.')

  let ladder = (await offeringByTitle(TODO_LADDER_TITLE))[0]
  if (!ladder) {
    const created = await coach('offerings.create', { holidays: 'keep', kind: 'group', title: TODO_LADDER_TITLE, capacity: 4, priceCents: 4000,
      methods: ['card', 'venmo'], audience: 'all', courtId: court.id, startDate: '2026-12-16', startTime: '18:00', durationMinutes: 60,
      levelSystem: 'ntrp', levelMin: 5, levelMax: 7 })
    ladder = { id: created.offering.id }
  }
  const ladderSessionId = await singleSession(ladder.id)
  const [kenPlayer] = await db.query<{ id: string }>(`SELECT id FROM players WHERE user_id = $1`, [ken.userId])
  let [request] = await db.query<{ id: string; status: string }>(
    `SELECT id, status FROM bookings WHERE session_id = $1 AND player_id = $2`, [ladderSessionId, kenPlayer.id])
  if (!request) {
    const made = await runAs(ken)('bookings.create', { sessionId: ladderSessionId, method: 'card' })
    request = { id: made.booking.id, status: made.booking.status }
  }
  if (request.status !== 'requested') throw new Error('Todo fixture stopped: the ladder booking is not a join request.')
  return { pastSessionId, requestBookingId: request.id }
}
