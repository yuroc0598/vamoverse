import { addDays, weekdayOf } from '../src/lib/time'
import { runAs } from '../src/server/commands/run'
import type { ProviderActor } from '../src/server/commands/define'
import { paymentsMode } from '../src/server/config'
import { fixtureBusinessNow } from '../src/server/business-clock'
import { assertSelfPlayEnv } from './fixture-guard'
import { db, tx } from '../src/server/db'
import { newId } from '../src/server/ids'
import { addClient } from '../src/server/modules/clients/clients'
import { postUpdate } from '../src/server/modules/messaging/updates'
import { postBookingMovedUpdate } from '../src/server/modules/bookings/booking-updates'
import { simulate } from '../src/server/modules/payments/simulator'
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
    await db.query(`UPDATE sessions SET starts_at = starts_at + interval '3 years', ends_at = ends_at + interval '3 years' WHERE id = $1`, [sessionId])
    await coach('sessions.cancel', { sessionId })
    await db.query(`UPDATE sessions SET starts_at = starts_at - interval '3 years', ends_at = ends_at - interval '3 years' WHERE id = $1`, [sessionId])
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
  const { threadId } = await runAs(alex)('messages.start', { offeringId: offering.id })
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
     WHERE o.provider_id = $1 AND s.status = 'scheduled' AND s.starts_at > now() AND s.id <> $2
       AND (SELECT count(*) FROM bookings WHERE session_id = s.id AND status <> 'cancelled') < o.capacity`, [a.id, session.id])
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

export async function seedRichStates(): Promise<{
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
  const learning = await seedLearningStates()
  const camp = await seedCampEvent()
  const notify = await seedNotificationStates()
  const todo = await seedTodoMix()
  const junior = await seedJuniorStates()
  const social = await seedConnectionAndDirectThread()
  await seedDaveBio()
  await seedSamBioCourts()
  await seedStudentPhotos(stock.providerId)
  await seedGraceLevels(stock.providerId)
  return { ...thread, fresh, invites, cardioDue, privateOffer, samHitting, samPast, secondCardio, samBooksAlex, money, child, learning, camp, notify, todo, junior, social: { requestId: social.request.requestId, directThreadId: social.direct.threadId } }
}

// Synthetic 1x1 grayscale JPEG avatar, self-contained in the seed database (no external URL).
const SEED_AVATAR = Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAj/wAALCAABAAEBAREA/8QAFAAAAQAAAAAAAAAAAAAAAAAAAP/EABQQAAAAAQAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AA//Z', 'base64')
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
    await db.query(`INSERT INTO photos (id, user_id, player_id, content_type, bytes) VALUES ($1, $2, $3, 'image/jpeg', $4) ON CONFLICT (id) DO NOTHING`, [photoId, player.user, adult ? null : player.id, SEED_AVATAR])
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

export async function seedJuniorStates(): Promise<{ noted: number }> {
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
    const created = await coach('offerings.create', { holidays: 'keep', kind: 'group', title: JUNIOR_TITLE, capacity: 4, priceCents: 3500,
      methods: ['card', 'venmo', 'zelle'], audience: 'juniors', courtId: court.id, startDate: '2026-12-21', repeatWeekdays: [1, 2, 3], endDate: '2026-12-23',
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

export async function seedLearningStates(): Promise<{ noted: number }> {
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
    const created = await coach('offerings.create', { holidays: 'keep', kind: 'private', title: NOVEMBER_TITLE, capacity: 1, priceCents: 9000,
      methods: ['card', 'venmo', 'zelle'], audience: 'all', courtId: court.id, startDate: '2026-12-14', repeatWeekdays: [1, 2, 3], endDate: '2026-12-23',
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
    const created = await coach('events.create', { kind: 'camp', title: CAMP_TITLE,
      description: 'Five mornings of rallies, serves and match play.', audience: 'all', courtId: court.id,
      methods: ['card', 'cash'], capacity: 12, refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 },
      schedule: { startDate: '2026-12-14', endDate: '2026-12-18', weekdays: [1, 2, 3, 4, 5], startTime: '09:00', endTime: '12:00' },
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

export async function seedJuniorCampInvite(): Promise<{ eventId: string; registrationId: string }> {
  assertCalendarFixtureEnv()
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
    params: { family: 'Dave', item: 'Junior Camp for Leo', coach: 'Alex' },
    subject: { type: 'registration', id: registrationId },
  }))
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
  if (!photoUrl) {
    photoUrl = (await runAs(actor)('photos.set', { image: SAM_SEED_PHOTO }) as unknown as { photoUrl: string }).photoUrl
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

const SAM_SEED_PHOTO =
  'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEUlEQVR4nGPwL0nGihiGlgQAs2xJgTWDuRUAAAAASUVORK5CYII='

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
    for (const date of ['2026-12-16', '2026-12-23', '2026-12-30', '2027-01-06']) {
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
  const { threadId } = await runAs(alex)('messages.start', { offeringId: offering.id })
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
