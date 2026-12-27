import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Actor } from '@/server/modules/users/accounts'
import { createSession } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import { BookPanel } from '@/app/(public)/s/[id]/book-panel'
import type { SessionWithOptions } from '@/api/types.gen'

const request = vi.hoisted(() => ({ headers: new Headers() }))
vi.mock('next/headers', () => ({
  headers: async () => request.headers,
  cookies: async () => {
    const pairs = (request.headers.get('cookie') ?? '').split(';').map((c) => c.trim().split('=')).filter(([k]) => k)
    const jar = new Map(pairs.map(([k, ...v]) => [k, v.join('=')]))
    return { get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined), getAll: () => [...jar].map(([name, value]) => ({ name, value })) }
  },
}))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => '/s/lesson', useSearchParams: () => new URLSearchParams() }))

const { default: SessionPage } = await import('@/app/(public)/s/[id]/page')

beforeEach(resetDb)

async function family() {
  const coach = await makeProvider('Alex', { hitting: true })
  await verifySafety(coach)
  const payer = await makeUser('Dave')
  const birthDate = `${new Date().getUTCFullYear() - 10}-03-01`
  const kid = (displayName: string) => as(payer)('family.addJunior', { displayName, birthDate, guardianConsent: true, level: { tier: 'green_ball' } })
  const noah = await kid('Noah Kim')
  const leo = await kid('Leo Kim')
  const slot = async (kind: 'private' | 'hitting' | 'group', startTime: string) => (await makeSeries(coach, {
    kind, startTime, audience: 'juniors', capacity: kind === 'private' ? 1 : 4, priceCents: 4000, methods: ['cash'],
  })).sessionIds[0]
  return { payer, noah, leo, slot }
}

async function html(actor: Actor | null, id: string, players?: string) {
  request.headers = actor
    ? new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${(await createSession(db, actor.userId, 'web')).token}` })
    : new Headers({ host: 'localhost:3000' })
  return renderToStaticMarkup(await SessionPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve({ players }) }))
}

it('asks for one player on a private lesson and still permits multiple selections for a group', async () => {
  const { payer, noah, leo, slot } = await family()
  const players = `${noah.id},${leo.id}`
  const privateLesson = await html(payer, await slot('private', '10:00'), players)
  expect(privateLesson).toContain('See booking options')
  const session = {
    id: 'ses_1', title: 'Lesson', providerName: 'Alex Rivera', startsAt: new Date('2026-12-10T02:00:00Z'),
    endsAt: new Date('2026-12-10T03:00:00Z'), timezone: 'America/Los_Angeles', locationName: 'Courts',
    priceCents: 4000, cancelWindowHours: 24, lateCancelFeePct: 50, noShowFeePct: 100, methods: ['cash'],
  } as unknown as SessionWithOptions
  const people = [
    { id: payer.userId, name: 'Dave Kim', junior: false },
    { id: noah.id, name: 'Noah Kim', junior: true },
    { id: leo.id, name: 'Leo Kim', junior: true },
  ].map((p) => ({ ...p, needsRatingOrTier: false, needsApproval: false, blocked: null, note: null }))
  const panel = (perLesson: boolean) => renderToStaticMarkup(createElement(BookPanel, {
    session, signedIn: true, family: people, picked: [noah.id, leo.id], credits: 0,
    full: false, payOptions: [], suggestedMethod: null, noun: 'lesson', perLesson, plan: null,
  }))
  const single = panel(true)
  expect(single.match(/type="radio"/g)).toHaveLength(3)
  expect(single).toContain('Pick who’s playing')
  expect(single).not.toContain('checked=""')
  const group = panel(false)
  expect(group.match(/type="checkbox"/g)).toHaveLength(3)
  expect(group.match(/checked=""/g)).toHaveLength(2)
})

it('keeps a separate paid-hitting booking open for an eligible sibling without exposing either child to another viewer', async () => {
  const { payer, noah, leo, slot } = await family()
  const sessionId = await slot('hitting', '10:00')
  const book = (playerId: string) => as(payer)('bookings.create', { sessionId, playerIds: [playerId], method: 'cash' })
  const first = await book(noah.id)
  const afterFirst = await html(payer, sessionId, leo.id)
  expect(afterFirst).toContain(`/b/${first.booking.id}`)
  expect(afterFirst).toContain('Noah Kim has')
  expect(afterFirst).toContain('See booking options')
  expect(afterFirst).not.toContain('Book your spot')
  const second = await book(leo.id)
  const afterBoth = await html(payer, sessionId)
  expect(afterBoth).toContain(`/b/${first.booking.id}`)
  expect(afterBoth).toContain(`/b/${second.booking.id}`)
  expect(afterBoth).toContain('See booking options')
  const visitor = await html(await makeUser('Other parent'), sessionId)
  for (const text of ['Noah Kim', 'Leo Kim', first.booking.id, second.booking.id]) expect(visitor).not.toContain(text)
})

describe('round 3 step 1 (194)', () => {
  const session = (over = {}) => ({
    id: 'ses_1', title: 'Junior Match Play', providerName: 'Alex Rivera', startsAt: new Date('2026-12-10T02:00:00Z'),
    endsAt: new Date('2026-12-10T03:00:00Z'), timezone: 'America/Los_Angeles', locationName: 'Courts',
    priceCents: 3500, cancelWindowHours: 24, lateCancelFeePct: 50, noShowFeePct: 100, methods: ['card'], ...over,
  } as unknown as SessionWithOptions)
  const people = [
    { id: 'dave', name: 'Dave Kim', junior: false, needsRatingOrTier: false, needsApproval: false, blocked: null, note: null },
    { id: 'noah', name: 'Noah Kim', junior: true, needsRatingOrTier: false, needsApproval: false, blocked: null, note: null },
    { id: 'leo', name: 'Leo Kim', junior: true, needsRatingOrTier: false, needsApproval: true, blocked: null, note: 'No UTR on your profile, so the coach will confirm your spot.' },
  ]
  const panel = (picked: string[], over = {}) => renderToStaticMarkup(createElement(BookPanel, {
    session: session(), signedIn: true, family: people, picked, credits: 0,
    full: false, payOptions: [], suggestedMethod: null, noun: 'class', perLesson: false, plan: null, ...over,
  }))
  it('shows only the per-player price before anybody is picked', () => {
    const html = panel([])
    expect(html).toContain('$35 per player')
    expect(html).not.toContain('To pay')
  })
  it('splits a mixed pick into To pay and To pay once', () => {
    const html = panel(['noah', 'leo'])
    expect(html).toContain('Alex answers first.')
    expect(html).toContain('To pay · Noah')
    expect(html).toContain('To pay once Leo is in')
  })
  it('asks in one step with the panel on the first page', () => {
    const html = panel(['leo'], { ask: {
      coachFirst: 'Alex', playerName: 'Leo', timeZone: 'America/Los_Angeles',
      dates: [{ status: 'free', position: null, heldUntil: null, quote: {
        version: 'v3', sessionId: 'ses_1', startsAt: '2026-12-10T02:00:00.000Z', endsAt: '2026-12-10T03:00:00.000Z',
        place: 'Courts', priceCents: 3500, spotsLeft: 2, capacity: 6, levelNote: 'This group is UTR 3–6. Leo needs Alex’s OK.',
        owesIfAcceptedCents: 3500, freeCancelUntil: null, lateCancelCents: 0, cancelState: 'no_fee', cancelWindowHours: 24,
      } }],
      initialSessionId: 'ses_1', playerIds: ['leo'], cancelSentence: null, token: null,
    } })
    expect(html).toContain('Leo needs Alex’s OK')
    expect(html).toContain('To pay once you’re in')
    expect(html.match(/Ask to join/g)).toHaveLength(1)
  })
  it('shows the capacity notice with no price and no pay button when over-ticked', () => {
    const html = panel(['dave', 'noah'], { session: session({ capacity: 2, seatsTaken: 1 }) })
    expect(html).toContain('Only 1 spot is left. Nothing was booked or charged.')
    expect(html).not.toContain('To pay')
    expect(html).not.toContain('Next')
  })
  it('an invited pick shows Review invite to the booking instead of price and Next', () => {
    const invites = [{ playerId: 'noah', line: 'Invited · held until Thu, Dec 3 at 5 PM', inviteLink: '/b/bkg_noah1' }]
    const html = panel(['noah'], { invites })
    expect(html).toContain('Invited · held until Thu, Dec 3 at 5 PM')
    expect(html).toContain('Review invite')
    expect(html).toContain('/b/bkg_noah1')
    expect(html).not.toContain('To pay')
    expect(html).not.toContain('>Next<')
    const other = panel(['leo'], { invites })
    expect(other).toContain('To pay')
    expect(other).toContain('>Next<')
  })
  it('books a free class at once', () => {
    const html = renderToStaticMarkup(createElement(BookPanel, {
      session: session({ priceCents: 0 }), signedIn: true, family: people, picked: ['noah'], credits: 0,
      full: false, payOptions: [], suggestedMethod: null, noun: 'class', perLesson: false, plan: null,
    }))
    expect(html).toContain('Free')
    expect(html).not.toContain('To pay')
    expect(html).toContain('Book</span></button>')
  })
})
