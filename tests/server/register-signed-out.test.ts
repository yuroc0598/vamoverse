import { createEvent, publishEvent, getHostedEvent, registerForEvent, cancelEventDay, getRegistration } from '@/api/sdk.gen'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { webSession } from '../helpers/web'
import { webCookieName } from '@/web/cookies'
import { db } from '../helpers/db'
import { daysFromToday } from '../helpers/days'
import { resetDb } from '../helpers/db'
import { makeProvider, makeUser, type Actor, type ProviderActor } from '../helpers/factories'
import { as } from '../helpers/run'

const request = vi.hoisted(() => ({ cookies: new Map<string, string>() }))
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ host: 'localhost:3000', cookie: [...request.cookies].map((pair) => pair.join('=')).join('; ') }),
  cookies: async () => ({
    get: (name: string) => (request.cookies.has(name) ? { name, value: request.cookies.get(name)! } : undefined),
    getAll: () => [...request.cookies].map(([name, value]) => ({ name, value })),
  }),
}))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/e/evt',
  useSearchParams: () => new URLSearchParams(),
  notFound: () => { throw Object.assign(new Error('NEXT_NOT_FOUND'), { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' }) },
}))

const { default: EventPage } = await import('@/app/(public)/e/[id]/page')

beforeEach(async () => {
  request.cookies.clear()
  await resetDb()
})

async function open(eventId: string, query: Record<string, string> = {}, who: Actor | null = null) {
  request.cookies.clear()
  if (who) request.cookies.set(webCookieName(), (await webSession(who.userId)).cookie)
  const html = renderToStaticMarkup(await EventPage({ params: Promise.resolve({ id: eventId }), searchParams: Promise.resolve(query) }))
  const link = html.match(/<a[^>]*href="\/login\?next=([^"]*)"[^>]*>([^<]*)<\/a>/)
  return { html, signIn: link && [link[2], decodeURIComponent(link[1])] }
}

async function published(coach: ProviderActor, event: Partial<Parameters<typeof createEvent>[0]['body']> & { title: string }) {
  const made = await as(coach)(createEvent, { body: { locationName: 'Rally Park', audience: 'adults', methods: [], capacity: 10, refund: { fullRefundDaysBefore: 7, lateRefundPct: 0 }, ...event } })
  await as(coach)(publishEvent, { path: { eventId: made.event.id } })
  return as(coach)(getHostedEvent, { path: { eventId: made.event.id } })
}

const camp = (coach: ProviderActor, capacity = 10) => published(coach, {
  title: 'Junior Camp', capacity, options: [{ label: 'All days', priceCents: 0 }],
  schedule: { startDate: daysFromToday(5), endDate: daysFromToday(6), startTime: '09:00', endTime: '12:00' },
})

const enter = (player: Actor, event: Awaited<ReturnType<typeof camp>>) =>
  as(player)(registerForEvent, { path: { eventId: event.event.id }, body: { optionId: event.options[0].id, playerId: player.playerId, photoConsent: true } })

async function cancelEveryDay(coach: ProviderActor, event: Awaited<ReturnType<typeof camp>>) {
  for (const day of event.days) await as(coach)(cancelEventDay, { path: { eventId: event.event.id, dayId: day.id }, body: { reasonKey: 'weather' } })
}

describe('a visitor who isn’t signed in', () => {
  it('gets Register while somebody can sign up, also for the waitlist of a full camp', async () => {
    const coach = await makeProvider()
    const event = await camp(coach, 1)
    const register = ['Register', `/e/${event.event.id}`]
    expect((await open(event.event.id)).signIn).toEqual(register)
    await enter(await makeUser('Dave Kim'), event)
    const full = await open(event.event.id)
    expect(full.html).toContain('Full: join the waitlist.')
    expect(full.signIn).toEqual(register)
  })

  it('gets no Register once every day is cancelled', async () => {
    const coach = await makeProvider()
    const event = await camp(coach)
    await cancelEveryDay(coach, event)
    const page = await open(event.event.id)
    expect(page.html).toContain('No days remain.')
    expect(page.signIn).toBeNull()
    expect(page.html).not.toContain('Register')
  })

  it('gets no Register once the last day to sign up is over', async () => {
    const event = await camp(await makeProvider())
    await db.query(`UPDATE events SET signup_deadline = now() - interval '1 hour' WHERE id = $1`, [event.event.id])
    expect((await open(event.event.id)).signIn).toBeNull()
  })
})

describe('a partner’s link', () => {
  it('goes along to the sign-in, and says nothing about registering once nobody can', async () => {
    const [coach, ann, ben] = [await makeProvider(), await makeUser('Ann Lee'), await makeUser('Ben Ray')]
    const event = await published(coach, {
      kind: 'match', title: 'Fall Open', capacity: 300, schedule: { startDate: daysFromToday(14), endDate: daysFromToday(15), startTime: '08:00', endTime: '18:00' },
      options: [{ label: 'Open doubles', priceCents: 0, capacity: 16, division: { format: 'doubles', gender: 'open', ageMin: null, ageMax: null, level: null } }],
    })
    const { registration } = await enter(ann, event)
    const partner = new URL((await as(ann)(getRegistration, { path: { registrationId: registration.id } })).partnerLink!).searchParams.get('partner')!
    const before = await open(event.event.id, { partner })
    expect(before.html).toContain('Register below and you’ll be paired.')
    expect(before.signIn).toEqual(['Register', `/e/${event.event.id}?partner=${partner}`])
    expect((await open(event.event.id, { partner }, ben)).html).toContain('Register below and you’ll be paired.')
    await cancelEveryDay(coach, event)
    for (const who of [null, ben]) {
      const after = await open(event.event.id, { partner }, who)
      expect(after.html).toContain('No days remain.')
      expect(after.signIn).toBeNull()
      expect(after.html).not.toMatch(/Register|register/)
    }
  })
})
