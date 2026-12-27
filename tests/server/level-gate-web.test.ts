import { beforeEach, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Actor } from '@/server/modules/users/accounts'
import { ensureActor, loadActor } from '@/server/modules/users/accounts'
import { newId } from '@/server/ids'
import { createSession } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifyMobile } from '../helpers/factories'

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
  redirect: (to: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { target: to }) },
}))

const { default: LevelPage } = await import('@/app/level/page')

beforeEach(resetDb)

async function unleveled(name = 'Nico'): Promise<Actor> {
  const a = await verifyMobile(await ensureActor(db, { id: newId('usr'), email: `${name.toLowerCase()}@example.com`, name }), '+14155550177')
  await db.query(`UPDATE users SET onboarded_at = now(), adult_confirmed_at = now() WHERE id = $1`, [a.userId])
  return (await loadActor(db, a.userId))!
}

async function html(actor: Actor, next: string, add?: string): Promise<string> {
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${(await createSession(db, actor.userId, 'web')).token}` })
  return renderToStaticMarkup(await LevelPage({ searchParams: Promise.resolve({ next, add }) }))
}

it('names the class and its range when the return path is a session', async () => {
  const coach = await makeProvider('Alex')
  const { sessionIds: [sessionId] } = await makeSeries(coach, { title: '3.5 Doubles Clinic', levelSystem: 'ntrp', levelMin: 3, levelMax: 4 })
  const out = await html(await unleveled(), `/s/${sessionId}`)
  expect(out).toContain('3.5 Doubles Clinic is for NTRP 3.0–4.0. What’s your level?')
})

it('names the series when the return path is a series page', async () => {
  const coach = await makeProvider('Alex')
  const { offering } = await makeSeries(coach, { title: '3.5 Doubles Clinic', levelSystem: 'ntrp', levelMin: 3, levelMax: 4 })
  const out = await html(await unleveled(), `/series/${offering.id}`)
  expect(out).toContain('3.5 Doubles Clinic is for NTRP 3.0–4.0. What’s your level?')
})

it('keeps the generic reason anywhere else, and sends a leveled player on', async () => {
  const out = await html(await unleveled(), '/calendar')
  expect(out).toContain('Coaches use your rating')
  const maya = await makeUser('Maya Chen')
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${(await createSession(db, maya.userId, 'web')).token}` })
  await expect(LevelPage({ searchParams: Promise.resolve({ next: '/calendar' }) })).rejects.toMatchObject({ target: '/calendar' })
})

it('opens for somebody who said they don’t play once they ask to add their level, and has a way back', async () => {
  const coach = await unleveled('Nina')
  await db.query(`UPDATE users SET plays_tennis = false WHERE id = $1`, [coach.userId])
  await expect(html(coach, '/e/evt_1')).rejects.toMatchObject({ target: '/e/evt_1' })
  const out = await html(coach, '/e/evt_1', '1')
  expect(out).toContain('Your level')
  expect(out).not.toContain('I don’t play')
  expect(out).toMatch(/<a [^>]*href="\/e\/evt_1"[^>]*>Back<\/a>/)
  await expect(html(await makeUser('Maya Chen'), '/e/evt_1', '1')).rejects.toMatchObject({ target: '/e/evt_1' })
})
