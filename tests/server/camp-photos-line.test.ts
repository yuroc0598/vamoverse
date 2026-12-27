import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
import { createSession } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { db } from '@/server/db'
import { daysFromToday } from '@/lib/time'
import { TIME_ZONE_COOKIE } from '@/lib/time-zone-cookie'
import { resetDb } from '../helpers/db'
import { makeProvider, makeUser, verifySafety } from '../helpers/factories'
import type { ProviderActor } from '@/server/commands/define'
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

const { default: RegistrationPage } = await import('@/app/(app)/r/[id]/page')

beforeEach(resetDb)

const y = new Date().getUTCFullYear()

async function page(userId: string, id: string) {
  const s = await createSession(db, userId, 'web')
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}; ${TIME_ZONE_COOKIE}=America/Los_Angeles` })
  const tree = (await RegistrationPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve({}) } as never)) as ReactElement
  const out: string[] = []
  const walk = (node: unknown): void => {
    if (typeof node === 'string' || typeof node === 'number') out.push(String(node))
    else if (Array.isArray(node)) node.forEach(walk)
    else if (node && typeof node === 'object' && 'props' in node) walk((node as { props: { children?: unknown } }).props.children)
  }
  walk(tree)
  return out.join('')
}

async function freeCamp(coach: ProviderActor) {
  await verifySafety(coach)
  const made = await as(coach)('events.create', {
    title: 'Winter Junior Camp', audience: 'juniors', methods: [], capacity: 10, ageMin: 8, ageMax: 14,
    schedule: { startDate: daysFromToday(20), endDate: daysFromToday(22), startTime: '09:00', endTime: '12:00' },
    refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Whole camp', priceCents: 0 }],
  } as never)
  await as(coach)('events.publish', { eventId: made.event.id })
  return { eventId: made.event.id, optionId: (await as(coach)('events.get', { eventId: made.event.id })).options[0].id }
}

describe('the sign-up page names whose photo answer it shows', () => {
  it('two kids on one bill: each page names its own child', async () => {
    const coach = await makeProvider('Alex Rivera')
    const { eventId, optionId } = await freeCamp(coach)
    const dave = await makeUser('Dave Kim')
    const noah = (await as(dave)('family.addJunior', { displayName: 'Noah Kim', birthDate: `${y - 11}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
    const leo = (await as(dave)('family.addJunior', { displayName: 'Leo Kim', birthDate: `${y - 12}-05-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
    const signed = await as(dave)('events.register', { eventId, photoConsent: true, entries: [{ playerId: noah, optionId }, { playerId: leo, optionId }] })
    expect(signed.order).toMatchObject({ playersText: 'Noah and Leo' })
    await db.query(`UPDATE event_registrations SET photo_consent = false WHERE id = $1`, [signed.registrations.find((r: { playerName: string }) => r.playerName === 'Leo Kim')!.id])
    const [noahReg, leoReg] = signed.registrations as { id: string; playerName: string }[]
    expect(noahReg.playerName).toBe('Noah Kim')
    expect(await page(dave.userId, noahReg.id)).toContain('Photos for Noah: allowed')
    expect(await page(dave.userId, leoReg.id)).toContain('Photos for Leo: no photos')
  })

  it('one child: as today, no name', async () => {
    const coach = await makeProvider('Alex Rivera')
    const { eventId, optionId } = await freeCamp(coach)
    const dave = await makeUser('Dave Kim')
    const noah = (await as(dave)('family.addJunior', { displayName: 'Noah Kim', birthDate: `${y - 11}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
    const signed = await as(dave)('events.register', { eventId, optionId, playerId: noah, photoConsent: true })
    const text = await page(dave.userId, signed.registration.id)
    expect(text).toContain('Photos: allowed')
    expect(text).not.toContain('Photos for')
  })
})
