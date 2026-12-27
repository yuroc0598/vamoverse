import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'
import { bookingToken } from '@/server/modules/bookings/links'
import { createSession } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { CONFIRMATION_TITLE_MAX, fillLine } from '@/server/modules/bookings/confirmation'
import { NEUTRAL_BOOKED } from '@/server/modules/bookings/headline'
import { formatDateTime } from '@/lib/time'
import { BOOKING_COPY } from '@/lib/format'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser, openPayWindow, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

const request = vi.hoisted(() => ({ headers: new Headers() }))
vi.mock('next/headers', () => ({
  headers: async () => request.headers,
  cookies: async () => {
    const pairs = (request.headers.get('cookie') ?? '').split(';').map((c) => c.trim().split('=')).filter(([k]) => k)
    const jar = new Map(pairs.map(([k, ...v]) => [k, v.join('=')]))
    return { get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined), getAll: () => [...jar].map(([name, value]) => ({ name, value })) }
  },
}))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  notFound: () => { throw Object.assign(new Error('NEXT_NOT_FOUND'), { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' }) },
  redirect: (to: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { digest: `NEXT_REDIRECT;replace;${to};307;`, target: to }) },
}))
vi.mock('next/server', async (load) => ({ ...(await load<typeof import('next/server')>()), after: () => undefined }))

const { default: BookingPage } = await import('@/app/(public)/b/[id]/page')
const { BookingDetails } = await import('@/app/(public)/b/[id]/booking-details')
const commandRoute = await import('@/app/api/commands/[name]/route')

beforeEach(resetDb)

const SHAPE = /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d{1,2}:\d{2} (AM|PM)$/
const first = (n: string) => n.trim().split(/\s+/)[0]

type Person = Awaited<ReturnType<typeof makeUser>>
type Coach = Awaited<ReturnType<typeof makeProvider>>

async function coachWith(overrides: Record<string, unknown> = {}, tz?: string) {
  const coach = await makeProvider()
  await connectPayouts(coach)
  await verifySafety(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-rivera-tennis', zelleContact: 'alex@example.com' })
  if (tz) await db.query(`UPDATE providers SET timezone = $2 WHERE id = $1`, [coach.providerId, tz])
  const made = await makeSeries(coach, { title: 'Private lesson', kind: 'private', capacity: 1, priceCents: 0, methods: [], startTime: '18:00', audience: 'all', ...overrides })
  return { coach, ...made }
}

const junior = (guardian: Person, displayName: string, birthDate = '2016-01-05') =>
  as(guardian)('family.addJunior', { displayName, birthDate, guardianConsent: true, level: { tier: 'green_ball' } } as never)

async function bookKid(guardian: Person, kidId: string, sessionId: string, method?: 'venmo' | 'zelle' | 'cash') {
  await as(guardian)('bookings.create', { sessionId, playerIds: [kidId], ...(method ? { method } : {}) } as never)
  return (await db.query<{ id: string }>(`SELECT id FROM bookings WHERE session_id = $1 AND player_id = $2 ORDER BY created_at DESC LIMIT 1`, [sessionId, kidId]))[0].id
}

const detail = (actor: Parameters<typeof as>[0], bookingId: string) => as(actor)('bookings.get', { bookingId } as never)

const whenOf = (d: { session: { startsAt: Date | string; timezone: string } }) => formatDateTime(d.session.startsAt, d.session.timezone, { month: undefined, day: undefined })

async function pageFor(actor: Person | Coach, bookingId: string) {
  const s = await createSession(db, actor.userId, 'web')
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
  return (await BookingPage({ params: Promise.resolve({ id: bookingId }), searchParams: Promise.resolve({}) })) as ReactElement
}

type Node = ReactElement<{ children?: unknown }>
function find(node: unknown, tag: string, out: Node[] = []): Node[] {
  if (Array.isArray(node)) node.forEach((n) => find(n, tag, out))
  else if (node && typeof node === 'object' && 'props' in (node as object)) {
    const el = node as Node
    if (el.type === tag) out.push(el)
    find(el.props?.children, tag, out)
  }
  return out
}

function findDetails(node: unknown): Node | null {
  if (Array.isArray(node)) {
    for (const n of node) {
      const found = findDetails(n)
      if (found) return found
    }
    return null
  }
  if (node && typeof node === 'object' && 'props' in (node as object)) {
    const el = node as Node
    if (el.type === BookingDetails) return el
    return findDetails(el.props?.children)
  }
  return null
}

async function detailsFor(actor: Person | Coach, bookingId: string) {
  const details = findDetails(await pageFor(actor, bookingId))
  if (!details) throw new Error('expected the booking page to render its details')
  return BookingDetails(details.props as never)
}

function titleLine(tree: unknown): Node {
  const line = find(tree, 'p').find((p) => renderToStaticMarkup(p).includes('is booked with'))
  if (!line) throw new Error('expected the page to show the confirmation line')
  return line
}

describe('confirmationTitle: the verified guardian of the booked child, and nobody else', () => {
  it('names the booking’s own child, its coach and its session-local start; the legacy headline is unchanged', async () => {
    const { coach, sessionIds } = await coachWith()
    const dave = await makeUser('Dave Park')
    const noah = await junior(dave, 'Noah Park')
    const id = await bookKid(dave, noah.id, sessionIds[0])
    const d = await detail(dave, id)
    expect(d.confirmationTitle).toBe(`Noah is booked with ${first(d.session.providerName)} · ${whenOf(d)}`)
    expect(whenOf(d)).toMatch(SHAPE)
    expect(d.headline).toMatchObject({ title: NEUTRAL_BOOKED, tone: 'good' })
    expect(d.playerName).toBe('Noah Park')
    expect(coach.providerId).toBeTruthy()
  })

  it('never borrows another child: Noah’s booking names Noah even when Leo was booked most recently, and each sibling gets their own line', async () => {
    const { sessionIds } = await coachWith({ repeatWeekdays: [0, 1, 2, 3, 4, 5, 6] })
    const dave = await makeUser('Dave Park')
    const noah = await junior(dave, 'Noah Park')
    const leo = await junior(dave, 'Leo Park', '2014-01-05')
    const forNoah = await bookKid(dave, noah.id, sessionIds[0])
    const forLeo = await bookKid(dave, leo.id, sessionIds[1])
    const a = await detail(dave, forNoah)
    const b = await detail(dave, forLeo)
    expect(a.confirmationTitle).toMatch(/^Noah is booked with /)
    expect(b.confirmationTitle).toMatch(/^Leo is booked with /)
    expect(a.confirmationTitle).toContain(whenOf(a))
    expect(b.confirmationTitle).toContain(whenOf(b))
    expect(a.confirmationTitle).not.toContain('Leo')
  })

  it('uses the full display name when the same guardian has another child with the same first name, and ignores a removed sibling', async () => {
    const { sessionIds } = await coachWith({ repeatWeekdays: [0, 1, 2, 3, 4, 5, 6] })
    const dave = await makeUser('Dave Park')
    const smith = await junior(dave, 'Noah Smith')
    const jones = await junior(dave, 'noah Jones', '2014-01-05')
    const a = await detail(dave, await bookKid(dave, smith.id, sessionIds[0]))
    const b = await detail(dave, await bookKid(dave, jones.id, sessionIds[1]))
    expect(a.confirmationTitle).toMatch(/^Noah Smith is booked with /)
    expect(b.confirmationTitle).toMatch(/^noah Jones is booked with /)
    await db.query(`UPDATE players SET removed_at = now() WHERE id = $1`, [jones.id])
    expect((await detail(dave, (await db.query<{ id: string }>(`SELECT id FROM bookings WHERE player_id = $1`, [smith.id]))[0].id)).confirmationTitle).toMatch(/^Noah is booked with /)
  })

  it('is null for an adult booking themselves, for an adult booker who is not the guardian, and for the wrong guardian', async () => {
    const { sessionIds } = await coachWith({ repeatWeekdays: [0, 1, 2, 3, 4, 5, 6] })
    const ravi = await makeUser('Ravi Patel')
    await as(ravi)('bookings.create', { sessionId: sessionIds[0] })
    const mine = (await db.query<{ id: string }>(`SELECT id FROM bookings WHERE session_id = $1`, [sessionIds[0]]))[0].id
    const adult = await detail(ravi, mine)
    expect(adult.confirmationTitle).toBeNull()
    expect(adult.headline.title).toBe(NEUTRAL_BOOKED)

    const dave = await makeUser('Dave Park')
    const noah = await junior(dave, 'Noah Park')
    const kid = await bookKid(dave, noah.id, sessionIds[1])
    const stranger = await makeUser('Sam Booker')
    await db.query(`UPDATE bookings SET booked_by_user_id = $2 WHERE id = $1`, [kid, stranger.userId])
    const asBooker = await detail(stranger, kid)
    expect(asBooker.confirmationTitle).toBeNull()
    expect(asBooker.headline.title).toBe(NEUTRAL_BOOKED)
    expect((await detail(dave, kid)).confirmationTitle).toMatch(/^Noah is booked with /)
    expect((await detail(stranger, kid)).confirmationTitle).toBeNull()
  })

  it('is null for the booking’s provider, and present for a guardian who coaches elsewhere', async () => {
    const { coach, sessionIds } = await coachWith()
    const dave = await makeUser('Dave Park')
    const noah = await junior(dave, 'Noah Park')
    const id = await bookKid(dave, noah.id, sessionIds[0])
    const asProvider = await detail(coach, id)
    expect(asProvider.confirmationTitle).toBeNull()

    const dad = await makeProvider()
    const kid = await junior(dad as unknown as Person, 'Max Dad')
    const elsewhere = await bookKid(dad as unknown as Person, kid.id, (await coachWith({ title: 'Other lesson' })).sessionIds[0])
    expect((await detail(dad, elsewhere)).confirmationTitle).toMatch(/^Max is booked with /)
    await db.query(`UPDATE bookings SET provider_id = $2 WHERE id = $1`, [elsewhere, dad.providerId])
    expect((await detail(dad, elsewhere)).confirmationTitle).toBeNull()
  })

  it('is null for a removed child, and a different account holding the link still gets the unchanged refusal', async () => {
    const { sessionIds } = await coachWith()
    const dave = await makeUser('Dave Park')
    const noah = await junior(dave, 'Noah Park')
    const id = await bookKid(dave, noah.id, sessionIds[0])
    expect((await detail(dave, id)).confirmationTitle).toMatch(/^Noah/)
    const other = await makeUser('Someone Else')
    await expect(as(other)('bookings.get', { bookingId: id } as never)).rejects.toMatchObject({ code: 'not_found' })
    await db.query(`UPDATE players SET removed_at = now() WHERE id = $1`, [noah.id])
    expect((await detail(dave, id)).confirmationTitle).toBeNull()
  })

  it('answers each request for its own viewer: alternating guardian and non-guardian never leaks or caches the title', async () => {
    const { sessionIds } = await coachWith()
    const dave = await makeUser('Dave Park')
    const noah = await junior(dave, 'Noah Park')
    const id = await bookKid(dave, noah.id, sessionIds[0])
    const stranger = await makeUser('Sam Booker')
    await db.query(`UPDATE bookings SET booked_by_user_id = $2 WHERE id = $1`, [id, stranger.userId])
    const seen: (string | null)[] = []
    for (const who of [dave, stranger, dave, stranger]) seen.push((await detail(who, id)).confirmationTitle)
    expect(seen.map((t) => t !== null)).toEqual([true, false, true, false])
  })
})

describe('confirmationTitle: every other heading and every grouped confirmation is unchanged', () => {
  it('stays null with the legacy payment, claim and status headings for a paid-by-Venmo child booking', async () => {
    const { sessionIds } = await coachWith({ priceCents: 6000, methods: ['card', 'venmo'] })
    await openPayWindow(sessionIds[0])
    const dave = await makeUser('Dave Park')
    const noah = await junior(dave, 'Noah Park')
    const id = await bookKid(dave, noah.id, sessionIds[0], 'venmo')
    const owed = await detail(dave, id)
    expect(owed.confirmationTitle).toBeNull()
    expect(owed.headline.title).not.toBe(NEUTRAL_BOOKED)
    await as(dave)('bookings.markSent', { bookingId: id, method: 'venmo' } as never)
    const sent = await detail(dave, id)
    expect(sent.confirmationTitle).toBeNull()
    expect(sent.headline.title).toMatch(/^Waiting for /)
  })

  it('stays null for the card-after heading', async () => {
    const { sessionIds } = await coachWith()
    const dave = await makeUser('Dave Park')
    const noah = await junior(dave, 'Noah Park')
    const id = await bookKid(dave, noah.id, sessionIds[0])
    await db.query(`UPDATE bookings SET pay_method = 'card', card_timing = 'after_session', payment_status = 'due' WHERE id = $1`, [id])
    const d = await detail(dave, id)
    expect(d.headline.title).toBe('Booked; you’ll be charged afterwards')
    expect(d.confirmationTitle).toBeNull()
  })

  it('stays null for cancelled, waitlisted, requested and held states', async () => {
    const { sessionIds } = await coachWith()
    const dave = await makeUser('Dave Park')
    const noah = await junior(dave, 'Noah Park')
    const id = await bookKid(dave, noah.id, sessionIds[0])
    for (const status of ['held', 'requested', 'waitlisted', 'cancelled', 'attended']) {
      await db.query(`UPDATE bookings SET status = $2 WHERE id = $1`, [id, status])
      const d = await detail(dave, id)
      expect([status, d.confirmationTitle]).toEqual([status, null])
      expect(d.headline.title).not.toBe(BOOKING_COPY.bookedWithCoach)
    }
  })

  it('stays null for a child confirmed into several sessions of one series, and for two children booked together', async () => {
    const { sessionIds } = await coachWith({ repeatWeekdays: [0, 1, 2, 3, 4, 5, 6] })
    const dave = await makeUser('Dave Park')
    const noah = await junior(dave, 'Noah Park')
    const one = await bookKid(dave, noah.id, sessionIds[0])
    const two = await bookKid(dave, noah.id, sessionIds[1])
    const a = await detail(dave, one)
    expect(a.summaryText).toBeTruthy()
    expect(a.confirmationTitle).toBeNull()
    expect((await detail(dave, two)).confirmationTitle).toBeNull()

    const group = await coachWith({ kind: 'group', capacity: 4, title: 'Kids clinic' })
    const leo = await junior(dave, 'Leo Park', '2014-01-05')
    await as(dave)('bookings.create', { sessionId: group.sessionIds[0], playerIds: [noah.id, leo.id] } as never)
    const grouped = (await db.query<{ id: string }>(`SELECT id FROM bookings WHERE session_id = $1 ORDER BY created_at`, [group.sessionIds[0]]))
    expect(grouped).toHaveLength(2)
    for (const g of grouped) {
      const d = await detail(dave, g.id)
      expect(d.confirmationTitle).toBeNull()
      expect(d.headline.title).toBe(NEUTRAL_BOOKED)
    }
  })
})

describe('confirmationTitle: session-local time, the repeated hour and a stated maximum length', () => {
  it('prints the session’s own local day and time in a zone different from the process, with no offset on ordinary times', async () => {
    const { sessionIds } = await coachWith({}, 'Asia/Kolkata')
    const dave = await makeUser('Dave Park')
    const noah = await junior(dave, 'Noah Park')
    const id = await bookKid(dave, noah.id, sessionIds[0])
    const d = await detail(dave, id)
    expect(d.session.timezone).toBe('Asia/Kolkata')
    expect(d.confirmationTitle).toBe(`Noah is booked with ${first(d.session.providerName)} · ${formatDateTime(d.session.startsAt, 'Asia/Kolkata', { month: undefined, day: undefined })}`)
    expect(d.confirmationTitle).toMatch(/ · (Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d{1,2}:\d{2} (AM|PM)$/)
    expect(d.confirmationTitle).not.toMatch(/GMT/)
  })

  for (const [zone, start, expected, label] of [
    ['America/Los_Angeles', '2026-11-01T08:30:00Z', 'Sun 1:30 AM GMT−7', 'first 1:30 AM'],
    ['America/Los_Angeles', '2026-11-01T09:30:00Z', 'Sun 1:30 AM GMT−8', 'second 1:30 AM'],
    ['Europe/London', '2026-10-25T00:30:00Z', 'Sun 1:30 AM GMT+1', 'London first'],
    ['Europe/London', '2026-10-25T01:30:00Z', 'Sun 1:30 AM GMT', 'London second'],
  ] as const) {
    it(`appends the real offset only to the ambiguous wall time (${label})`, async () => {
      const { sessionIds } = await coachWith({}, zone)
      const dave = await makeUser('Dave Park')
      const noah = await junior(dave, 'Noah Park')
      const id = await bookKid(dave, noah.id, sessionIds[0])
      await db.query(`UPDATE sessions SET starts_at = $2, ends_at = $2::timestamptz + interval '1 hour' WHERE id = $1`, [sessionIds[0], start])
      const d = await detail(dave, id)
      expect(d.confirmationTitle).toBe(`Noah is booked with ${first(d.session.providerName)} · ${expected}`)
    })
  }

  it('states a maximum of 100 characters and keeps the legacy heading rather than truncating a long child name', async () => {
    expect(CONFIRMATION_TITLE_MAX).toBe(100)
    const { sessionIds } = await coachWith({ repeatWeekdays: [0, 1, 2, 3, 4, 5, 6] })
    const dave = await makeUser('Dave Park')
    const tall = await junior(dave, `${'A'.repeat(75)} Park`)
    const a = await detail(dave, await bookKid(dave, tall.id, sessionIds[0]))
    expect(a.confirmationTitle).toBeNull()
    expect(a.headline.title).toBe(NEUTRAL_BOOKED)
    expect(a.playerName.startsWith('AAAA')).toBe(true)
    const short = await junior(dave, 'Noah Park', '2013-01-05')
    const ok = await detail(dave, await bookKid(dave, short.id, sessionIds[1]))
    expect(ok.confirmationTitle).not.toBeNull()
    expect([...ok.confirmationTitle!].length).toBeLessThanOrEqual(CONFIRMATION_TITLE_MAX)
  })

  it('keeps the field plain text: markup characters in a name come back verbatim and are escaped by the page', async () => {
    const { sessionIds } = await coachWith()
    const dave = await makeUser('Dave Park')
    const kid = await junior(dave, '<b>Noah</b> Park')
    const id = await bookKid(dave, kid.id, sessionIds[0])
    const d = await detail(dave, id)
    expect(d.confirmationTitle).toMatch(/^<b>Noah<\/b> is booked with /)
    const html = renderToStaticMarkup(titleLine(await detailsFor(dave, id)))
    expect(html).not.toContain('<b>')
    expect(html).toContain('&lt;b&gt;Noah&lt;/b&gt;')
  })
})

describe('the booking page title line', () => {
  it('shows the child-named line once, verbatim, with no other heading repeating it', async () => {
    const { sessionIds } = await coachWith()
    const dave = await makeUser('Dave Park')
    const noah = await junior(dave, 'Noah Park')
    const id = await bookKid(dave, noah.id, sessionIds[0])
    const d = await detail(dave, id)
    const page = await detailsFor(dave, id)
    const html = renderToStaticMarkup(titleLine(page))
    expect(html.replace(/<[^>]+>/g, '')).toBe(d.confirmationTitle)
    expect(renderToStaticMarkup(page as ReactElement).match(/is booked with/g)).toHaveLength(1)
  })

  it('keeps separators inside a display name intact, with nothing moved or split', async () => {
    const { sessionIds } = await coachWith({ repeatWeekdays: [0, 1, 2, 3, 4, 5, 6] })
    const dave = await makeUser('Dave Park')
    const dotted = await junior(dave, 'Noah · Jr Park')
    await junior(dave, 'Noah B Park', '2014-01-05')
    const id = await bookKid(dave, dotted.id, sessionIds[0])
    const d = await detail(dave, id)
    expect(d.confirmationTitle).toBe(`Noah · Jr Park is booked with ${first(d.session.providerName)} · ${whenOf(d)}`)
    const html = renderToStaticMarkup(titleLine(await detailsFor(dave, id)))
    expect(html.replace(/<[^>]+>/g, '')).toBe(d.confirmationTitle)
    expect(html).not.toContain('<span')
  })

  it('shows no title line for an adult booking', async () => {
    const { sessionIds } = await coachWith()
    const ravi = await makeUser('Ravi Patel')
    await as(ravi)('bookings.create', { sessionId: sessionIds[0] })
    const id = (await db.query<{ id: string }>(`SELECT id FROM bookings WHERE session_id = $1`, [sessionIds[0]]))[0].id
    const page = await detailsFor(ravi, id)
    expect(find(page, 'p').map((p) => renderToStaticMarkup(p)).some((h) => h.includes('is booked with'))).toBe(false)
  })

  it('shows no title line for the provider and for a claim-pending heading', async () => {
    const { coach, sessionIds } = await coachWith({ priceCents: 6000, methods: ['card', 'venmo'] })
    await openPayWindow(sessionIds[0])
    const dave = await makeUser('Dave Park')
    const noah = await junior(dave, 'Noah Park')
    const id = await bookKid(dave, noah.id, sessionIds[0], 'venmo')
    await as(dave)('bookings.markSent', { bookingId: id, method: 'venmo' } as never)
    const mine = await detailsFor(dave, id)
    expect(find(mine, 'p').map((p) => renderToStaticMarkup(p)).some((h) => h.includes('is booked with'))).toBe(false)
    const theirs = await detailsFor(coach, id)
    expect(find(theirs, 'p').map((p) => renderToStaticMarkup(p)).some((h) => h.includes('is booked with'))).toBe(false)
  })
})

describe('source pins', () => {
  it('confirmationTitle is produced only by the booking detail and rendered only by the booking page', async () => {
    const { readFileSync, readdirSync, statSync } = await import('fs')
    const { join } = await import('path')
    const files: string[] = []
    const walk = (dir: string) => {
      for (const n of readdirSync(dir)) {
        const p = join(dir, n)
        if (statSync(p).isDirectory()) walk(p)
        else if (/\.(ts|tsx)$/.test(n)) files.push(p)
      }
    }
    walk('src')
    const users = files.filter((f) => /confirmationTitle/.test(readFileSync(f, 'utf8'))).sort()
    expect(users).toEqual(['src/api/types.gen.ts', 'src/app/(public)/b/[id]/booking-details.tsx', 'src/server/modules/bookings/commands.ts', 'src/server/modules/bookings/confirmation.ts', 'src/server/modules/bookings/queries.ts'])
    const queries = readFileSync('src/server/modules/bookings/queries.ts', 'utf8')
    expect(queries).toContain('headline,\n    confirmationTitle,')
  })
})


describe('names are literal: a display name can never act as a replacement instruction or a placeholder', () => {
  const adversarial = ['$&', '$`', "$'", '$$', '$1', '$<x>', '{coach}', '{when}', '{child}', '{child} {coach}', '$& {when} $\' $`']

  it('fillLine inserts every value verbatim in one pass and never rescans inserted text', () => {
    for (const evil of adversarial) {
      expect(fillLine(BOOKING_COPY.bookedWithCoach, { child: evil, coach: 'Alex', when: 'Sat 9:00 AM' })).toBe(`${evil} is booked with Alex · Sat 9:00 AM`)
      expect(fillLine(BOOKING_COPY.bookedWithCoach, { child: 'Noah', coach: evil, when: 'Sat 9:00 AM' })).toBe(`Noah is booked with ${evil} · Sat 9:00 AM`)
      expect(fillLine(BOOKING_COPY.bookedWithCoach, { child: 'Noah', coach: 'Alex', when: evil })).toBe(`Noah is booked with Alex · ${evil}`)
    }
    expect(fillLine('{child}{child}', { child: 'a', coach: 'b', when: 'c' })).toBe('aa')
    expect(fillLine('no placeholders', { child: 'a', coach: 'b', when: 'c' })).toBe('no placeholders')
  })

  it('the real booking line keeps such a child name and coach name literally', async () => {
    const { sessionIds } = await coachWith({ repeatWeekdays: [0, 1, 2, 3, 4, 5, 6] })
    const dave = await makeUser('Dave Park')
    const a = await junior(dave, '$& {coach} Park')
    await junior(dave, '$& Other', '2014-01-05')
    const id = await bookKid(dave, a.id, sessionIds[0])
    const d = await detail(dave, id)
    expect(d.confirmationTitle).toBe(`$& {coach} Park is booked with ${first(d.session.providerName)} · ${whenOf(d)}`)
    const b = await junior(dave, '{when}', '2013-01-05')
    const second = await detail(dave, await bookKid(dave, b.id, sessionIds[1]))
    expect(second.confirmationTitle).toBe(`{when} is booked with ${first(second.session.providerName)} · ${whenOf(second)}`)
  })

  it('source: the confirmation line is built by one callback pass, not chained string replacements', async () => {
    const { readFileSync } = await import('fs')
    const src = readFileSync('src/server/modules/bookings/confirmation.ts', 'utf8')
    expect(src).toContain('fillLine(BOOKING_COPY.bookedWithCoach')
    expect(src).not.toMatch(/\.replace\('\{/)
  })
})


describe('the page with a name that holds the separator and placeholders keeps it verbatim', () => {
  it('shows the full line even when the name contains separators, replacement tokens and placeholders', async () => {
    const { sessionIds } = await coachWith({ repeatWeekdays: [0, 1, 2, 3, 4, 5, 6] })
    const dave = await makeUser('Dave Park')
    const evil = await junior(dave, '$& · {coach} · {when} Park')
    await junior(dave, '$& B Park', '2014-01-05')
    const id = await bookKid(dave, evil.id, sessionIds[0])
    const d = await detail(dave, id)
    const coachFirst = first(d.session.providerName)
    expect(d.confirmationTitle).toBe(`$& · {coach} · {when} Park is booked with ${coachFirst} · ${whenOf(d)}`)
    const html = renderToStaticMarkup(titleLine(await detailsFor(dave, id)))
    expect(html.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&')).toBe(d.confirmationTitle)
    expect(html).not.toContain('<span')
  })
})

describe('caching and exposure: per-viewer, signed-in only, never in a link-only or public projection', () => {
  const asRoute = async (headers: Record<string, string>, bookingId: string, token?: string) => {
    const all = { host: 'localhost:3000', 'content-type': 'application/json', ...headers }
    request.headers = new Headers(all)
    const res = await commandRoute.POST(new NextRequest('http://localhost:3000/api/commands/bookings.get', { method: 'POST', headers: all, body: JSON.stringify({ bookingId, ...(token ? { token } : {}) }) }), { params: Promise.resolve({ name: 'bookings.get' }) })
    return { status: res.status, headers: res.headers, text: await res.text() }
  }
  const webAs = async (userId: string) => ({ cookie: `${webCookieName()}=${(await createSession(db, userId, 'web')).token}`, origin: 'http://localhost:3000' })

  it('the command route answers POST only and sets no shared-cache freshness on the booking response', async () => {
    expect(Object.keys(commandRoute).filter((k) => k !== 'maxDuration').sort()).toEqual(['POST'])
    const { sessionIds } = await coachWith()
    const dave = await makeUser('Dave Park')
    const noah = await junior(dave, 'Noah Park')
    const id = await bookKid(dave, noah.id, sessionIds[0])
    const res = await asRoute(await webAs(dave.userId), id)
    expect(res.status).toBe(200)
    expect(JSON.parse(res.text).data.confirmationTitle).toMatch(/^Noah is booked with /)
    const cacheControl = res.headers.get('cache-control') ?? ''
    expect(cacheControl).not.toMatch(/public|s-maxage|max-age=[1-9]/i)
    expect(res.headers.get('etag')).toBeNull()
  })

  it('a signed-out visitor, another account holding the real link, and a booker who is not the guardian never receive the title', async () => {
    const { sessionIds } = await coachWith()
    const dave = await makeUser('Dave Park')
    const noah = await junior(dave, 'Noah Park')
    const id = await bookKid(dave, noah.id, sessionIds[0])
    const link = bookingToken(id)
    const visitor = await asRoute({ origin: 'http://localhost:3000' }, id, link)
    expect([visitor.status >= 400, visitor.text.includes('confirmationTitle'), visitor.text.includes('Noah')]).toEqual([true, false, false])
    const other = await makeUser('Someone Else')
    const withLink = await asRoute(await webAs(other.userId), id, link)
    expect(withLink.status).toBe(403)
    expect(withLink.text).toContain('booking_other_account')
    expect([withLink.text.includes('confirmationTitle'), withLink.text.includes('Noah')]).toEqual([false, false])
    const stranger = await makeUser('Sam Booker')
    await db.query(`UPDATE bookings SET booked_by_user_id = $2 WHERE id = $1`, [id, stranger.userId])
    const booker = await asRoute(await webAs(stranger.userId), id, link)
    expect(booker.status).toBe(200)
    expect(JSON.parse(booker.text).data.confirmationTitle).toBeNull()
  })

  it('source: booking details stay on signed-in reads and payment returns, with no static or shared cache or public projection', async () => {
    const { readFileSync } = await import('fs')
    const commands = readFileSync('src/server/modules/bookings/commands.ts', 'utf8')
    expect(commands.match(/getBookingDetail\(db, actor/g)).toHaveLength(3)
    const prepaid = commands.slice(commands.indexOf("'bookings.usePrepaid': command"), commands.indexOf("'bookings.checkout': command"))
    expect(prepaid).toContain("access: 'user'")
    expect(prepaid).toContain('usePrepaidOnBooking(t, bookingId, actor.userId)')
    const page = readFileSync('src/app/(public)/b/[id]/page.tsx', 'utf8')
    expect(page).not.toMatch(/use cache|export const (dynamic|revalidate|fetchCache)|unstable_cache|generateStaticParams/)
    expect(page).toContain('requireOnboarded()')
    for (const f of ['src/app/api/calendar/[token]/route.ts', 'src/app/api/bookings/[id]/calendar/route.ts']) {
      try { expect(readFileSync(f, 'utf8')).not.toContain('confirmationTitle') } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e }
    }
  })
})

describe('back from the page that saves a card', () => {
  it('speaks of a later charge only while the lesson is still to be paid', async () => {
    const { coach, sessionIds: [sessionId] } = await coachWith({ priceCents: 6000, methods: ['cash'], acceptsCredits: true })
    const maya = await makeUser('Maya Chen')
    await as(maya)('bookings.create', { sessionId, method: 'cash' })
    const [{ id }] = await db.query<{ id: string }>(`SELECT id FROM bookings WHERE session_id = $1`, [sessionId])
    const page = async () => {
      const details = findDetails(await pageFor(maya, id))
      if (!details) throw new Error('expected the booking page to render its details')
      return find(await BookingDetails({ ...details.props as object, saved: '1' } as never), 'p').map((p) => renderToStaticMarkup(p)).join(' ')
    }
    expect(await page()).toContain('Card saved · nothing charged yet')
    const pack = await as(coach)('packages.save', { name: 'Ten privates', credits: 10, priceCents: 80000, durationMinutes: 60, kinds: ['private'] }) as { id: string }
    const bought = await as(maya)('packages.buy', { packageId: pack.id, method: 'cash' }) as { purchase: { id: string } }
    await db.query(`UPDATE package_purchases SET status = 'active', credits_used = 1 WHERE id = $1`, [bought.purchase.id])
    await db.query(`UPDATE bookings SET payment_status = 'credit', package_purchase_id = $2, pay_method = NULL, card_timing = NULL WHERE id = $1`, [id, bought.purchase.id])
    expect(await page()).not.toContain('Card saved')
  })
})
