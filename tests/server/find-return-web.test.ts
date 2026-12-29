import { joinCoach, inviteToSession, createBooking } from '@/api/sdk.gen'
import { beforeEach, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Actor } from '../helpers/factories'
import { webSession } from '../helpers/web'
import { webCookieName } from '@/web/cookies'
import { resetDb } from '../helpers/db'
import { inviteCode, makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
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
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => '/s/lesson', useSearchParams: () => new URLSearchParams() }))

const { default: SessionPage } = await import('@/app/(public)/s/[id]/page')

beforeEach(resetDb)

type From = string | string[] | undefined

async function fixture() {
  const coach = await makeProvider('Alex', { hitting: true })
  await verifySafety(coach)
  const sessionId = (await makeSeries(coach, { kind: 'hitting', startTime: '10:00', audience: 'adults', capacity: 4, priceCents: 4000, methods: ['cash'] })).sessionIds[0]
  return { coach, sessionId }
}

async function html(actor: Actor | null, id: string, from?: From) {
  request.headers = actor
    ? new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${(await webSession(actor.userId)).cookie}` })
    : new Headers({ host: 'localhost:3000' })
  return renderToStaticMarkup(await SessionPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve(from === undefined ? {} : { from }) }))
}

const findBacks = (m: string) => m.match(/<a [^>]*href="\/find"[^>]*>/g) ?? []

it('shows one Find return in the header, same with or without the marker', async () => {
  const { sessionId } = await fixture()
  const plain = await html(null, sessionId)
  const fromFind = await html(null, sessionId, '/find')
  expect(findBacks(plain)).toHaveLength(1)
  expect(fromFind).toBe(plain)
  const backs = plain.match(/<a [^>]*href="\/find"[^>]*>.*?<\/a>/g) ?? []
  expect(backs).toHaveLength(1)
  expect(backs[0]).toContain('aria-label="Find"')
  expect(plain.indexOf('href="/find"')).toBeLessThan(plain.indexOf('href="/p/'))
})

it('keeps the provider link and the booking controls exactly as they were, signed in or not', async () => {
  const { sessionId } = await fixture()
  const viewer = await makeUser('Dave')
  for (const actor of [null, viewer]) {
    const plain = await html(actor, sessionId)
    const fromFind = await html(actor, sessionId, '/find')
    expect(fromFind).toContain('href="/p/')
    expect(fromFind).toContain(`from=%2Fs%2F${sessionId}`)
    expect(fromFind.match(/<form|<button|type="radio"|type="checkbox"/g)).toEqual(plain.match(/<form|<button|type="radio"|type="checkbox"/g))
    expect(plain).toContain(actor ? 'See booking options' : '/login?next=')
  }
})

it('falls back to Find for unsafe origins and sends safe ones back', async () => {
  const { sessionId } = await fixture()
  const plain = await html(null, sessionId)
  for (const from of ['/find/', '//evil.example', 'https://evil.example/find', 'find', '', ['/find', '/find'], ['/find', '/money'], ['/money', '/find'], ['/money']] as From[]) {
    const m = await html(null, sessionId, from)
    expect(findBacks(m), JSON.stringify(from)).toHaveLength(1)
    expect(m, JSON.stringify(from)).toBe(plain)
  }
  for (const [from, href] of [['/calendar', '/calendar'], ['/money', '/money'], ['/lessons', '/lessons'], ['/sessions/ses_1', '/sessions/ses_1'], ['/find?x=1', '/find?x=1'], ['/findx', '/findx'], ['/Find', '/Find']] as [string, string][]) {
    const m = await html(null, sessionId, from)
    expect(m, from).toContain(`href="${href}"`)
    expect(findBacks(m), from).toHaveLength(0)
  }
})

it('leaves the owner view and its Manage link alone when opened from Find', async () => {
  const { coach, sessionId } = await fixture()
  const owner = await html(coach as unknown as Actor, sessionId, '/find')
  expect(findBacks(owner)).toHaveLength(1)
  expect(owner).toContain(`/sessions/${sessionId}?from=%2Fs%2F${sessionId}`)
})

it('an invited player sees Review invite on the row to the invite', async () => {
  const coach = await makeProvider('Alex Rivera', { coaching: true })
  await verifySafety(coach)
  const { sessionIds: [sessionId] } = await makeSeries(coach, { capacity: 4, startTime: '09:00', audience: 'all' })
  const maya = await makeUser('Maya Chen')
  await as(maya)(joinCoach, { body: { code: await inviteCode(coach) } })
  const done = await as(coach)(inviteToSession, { path: { sessionId }, body: { playerId: (maya as unknown as { playerId: string }).playerId } }) as { bookingId: string }
  const page = await html(maya, sessionId, '/find')
  expect(page).toContain('Review invite')
  expect(page).toContain(`/b/${done.bookingId}`)
})

it('says which class it is above the card, with its ages, to everybody without a coming booking in it', async () => {
  const coach = await makeProvider('Alex Rivera', { coaching: true, hitting: true })
  await verifySafety(coach)
  const heading = (name: string) => `<h2 className="mb-2 text-sm font-semibold">${name}</h2>`.replace('className', 'class')
  const clinic = (await makeSeries(coach, { title: '3.5 Doubles Clinic', capacity: 4, priceCents: 4000, startTime: '09:00', audience: 'all', methods: ['cash'] })).sessionIds[0]
  const juniors = (await makeSeries(coach, { title: 'Junior Development', capacity: 4, priceCents: 3500, startTime: '11:00', audience: 'all', ageMin: 10, ageMax: 14, methods: ['cash'] })).sessionIds[0]
  const hitting = (await makeSeries(coach, { title: 'Paid hitting', kind: 'hitting', priceCents: 6000, startTime: '13:00', audience: 'adults', capacity: 1, methods: ['cash'] })).sessionIds[0]
  const priya = await makeUser('Priya')
  for (const actor of [null, priya]) {
    expect(await html(actor, clinic)).toContain(heading('3.5 Doubles Clinic'))
    expect(await html(actor, juniors)).toContain(heading('Junior Development (10–14)'))
    expect(await html(actor, hitting)).toContain(heading('Paid hitting'))
  }
  await as(priya)(joinCoach, { body: { code: await inviteCode(coach) } })
  await as(priya)(createBooking, { body: { sessionId: clinic, method: 'cash' } })
  const booked = await html(priya, clinic)
  expect(booked).not.toContain(heading('3.5 Doubles Clinic'))
  expect(booked.match(/>3\.5 Doubles Clinic</g)).toHaveLength(1)
})
