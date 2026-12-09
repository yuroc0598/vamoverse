import { addDays, zonedToUtc, DEFAULT_TIME_ZONE } from '../src/lib/time'
import { runAs } from '../src/server/commands/run'
import type { ProviderActor } from '../src/server/commands/define'
import { paymentsMode } from '../src/server/config'
import { fixtureBusinessNow } from '../src/server/business-clock'
import { assertSelfPlayEnv } from './fixture-guard'
import { db, tx } from '../src/server/db'
import { newId } from '../src/server/ids'
import { simulate } from '../src/server/modules/payments/simulator'
import { ensureActor, loadActor, type Actor } from '../src/server/modules/users/accounts'
import { DEV_PASSWORD, devPrepare } from '../src/server/modules/users/auth'

export const CALENDAR_FIXTURE_NOW = '2026-12-01T00:25:00.000Z'
export const CALENDAR_FIXTURE_COACH = 'alex@demo.vamoverse.app'
const LAST_DAY = '2026-12-13'

void DEV_PASSWORD
void zonedToUtc
void DEFAULT_TIME_ZONE
void addDays

interface Roster { key: string; name: string; email: string; phone: string; pay: 'card' | 'venmo' | 'zelle' }

const ROSTER: Roster[] = [
  { key: 'maya', name: 'Maya Chen', email: 'maya@demo.vamoverse.app', phone: '+14155550103', pay: 'venmo' },
  { key: 'jon', name: 'Jon Reyes', email: 'jon.calendar@demo.vamoverse.app', phone: '+14155550212', pay: 'venmo' },
  { key: 'ana', name: 'Ana Silva', email: 'ana.calendar@demo.vamoverse.app', phone: '+14155550213', pay: 'venmo' },
  { key: 'raj', name: 'Raj Mehta', email: 'raj.calendar@demo.vamoverse.app', phone: '+14155550214', pay: 'venmo' },
  { key: 'li', name: 'Li Na Wong', email: 'lina.calendar@demo.vamoverse.app', phone: '+14155550215', pay: 'venmo' },
  { key: 'eve', name: 'Eve Martin', email: 'eve.calendar@demo.vamoverse.app', phone: '+14155550216', pay: 'venmo' },
  { key: 'tim', name: 'Tim Brooks', email: 'tim.calendar@demo.vamoverse.app', phone: '+14155550217', pay: 'venmo' },
  { key: 'sue', name: 'Sue Kim', email: 'sue.calendar@demo.vamoverse.app', phone: '+14155550218', pay: 'zelle' },
]

async function account(email: string, name: string, phone: string): Promise<Actor> {
  const existing = await db.query<{ id: string }>(`SELECT id FROM users WHERE lower(email) = $1`, [email])
  const actor = await ensureActor(db, { id: existing[0]?.id ?? newId('usr'), email, name, phone })
  await devPrepare(db, actor.userId)
  return (await loadActor(db, actor.userId))!
}

async function person(r: { email: string; name: string; phone: string }, roles: { coaching?: boolean } = {}): Promise<Actor> {
  const actor = await account(r.email, r.name, r.phone)
  if (actor.onboarded) return actor
  return (await runAs(actor)('onboarding.complete', {
    displayName: r.name, adult: true, offersCoaching: roles.coaching ?? false, offersHitting: false, playsTennis: true, level: { ntrp: 3.5 }, booksForKids: false, kids: [],
  }))!.actor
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
const EXPECTED_SESSIONS = 4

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

async function expectedShape(providerId: string): Promise<boolean> {
  const [row] = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM sessions WHERE provider_id = $1`, [providerId])
  const [stock] = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM offerings WHERE provider_id = $1 AND title = ANY($2)`, [providerId, STOCK_ALEX_OFFERINGS])
  const [events] = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM events WHERE creator_provider_id = $1`, [providerId])
  return row.n === EXPECTED_SESSIONS && stock.n === 1 && events.n === 0
}

export async function seedCalendarFixture(): Promise<boolean> {
  assertCalendarFixtureEnv()
  const stock = await stockAlex()
  const marker = await db.query(`SELECT 1 FROM offerings WHERE provider_id = $1 AND title = $2`, [stock.providerId, MARKER_TITLE])
  if (marker.length) {
    if (!(await expectedShape(stock.providerId))) throw new Error('Calendar fixture stopped, nothing written: Alex has the fixture marker but not the fixture calendar.')
    return false
  }
  await removeStockAlexCalendar(stock.providerId)
  const alex = (await loadActor(db, stock.userId)) as ProviderActor
  const coach = runAs(alex)
  const [court] = await db.query<{ id: string }>(`SELECT id FROM courts WHERE provider_id = $1 AND name = 'Fremont Tennis Center' ORDER BY created_at LIMIT 1`, [alex.providerId])
  if (!court) throw new Error('Calendar fixture stopped: Alex has no Fremont Tennis Center court.')
  const people = new Map<string, Actor>()
  for (const r of ROSTER) people.set(r.key, await person(r))
  const maya = people.get('maya')!

  const mondays = { startDate: '2026-11-30', repeatWeekdays: [1], endDate: LAST_DAY }
  const privateMaya = await coach('offerings.create', { holidays: 'keep',
    kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['card', 'venmo', 'zelle'], cardTiming: 'after_session', acceptsCredits: true, audience: 'all', courtId: court.id,
    startTime: '17:00', durationMinutes: 60, ...mondays,
  })
  const advanced = await coach('offerings.create', { holidays: 'keep',
    kind: 'group', title: MARKER_TITLE, capacity: 8, priceCents: 4500, methods: ['card', 'venmo', 'zelle'], audience: 'adults', courtId: court.id,
    startTime: '19:00', durationMinutes: 90, ...mondays,
  })
  const sessionsOf = async (offeringId: string) => (await db.query<{ id: string; date: string }>(
    `SELECT s.id, to_char(s.starts_at AT TIME ZONE 'America/Los_Angeles', 'YYYY-MM-DD') AS date FROM sessions s WHERE s.offering_id = $1 AND s.status = 'scheduled' ORDER BY s.starts_at`, [offeringId]))

  const [pack] = await db.query<{ id: string }>(`SELECT id FROM packages WHERE provider_id = $1 AND active ORDER BY created_at LIMIT 1`, [alex.providerId])
  const bought = await runAs(maya)('packages.buy', { packageId: pack.id })
  const checkout = checkoutId(bought.checkoutUrl)
  if (checkout) await simulate(db, 'checkout', checkout)

  for (const s of await sessionsOf(privateMaya.offering.id)) {
    if (s.date === '2026-11-30') await runAs(maya)('bookings.create', { sessionId: s.id, useCredit: true })
    else {
      const booked = await runAs(maya)('bookings.create', { sessionId: s.id, method: 'venmo' })
      await coach('bookings.markPaid', { bookingId: booked.booking.id, method: 'venmo' })
    }
  }
  for (const s of await sessionsOf(advanced.offering.id)) {
    for (const r of ROSTER.filter((x) => x.key !== 'maya')) {
      const booked = await runAs(people.get(r.key)!)('bookings.create', { sessionId: s.id, method: r.pay === 'zelle' ? 'zelle' : 'venmo' })
      await coach('bookings.markPaid', { bookingId: booked.booking.id, method: r.pay === 'zelle' ? 'zelle' : 'venmo' })
    }
  }
  return true
}
