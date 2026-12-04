import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'
import { createSession } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider, makeUser } from '../helpers/factories'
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
  notFound: () => { throw new Error('NEXT_NOT_FOUND') },
  redirect: (to: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { target: to }) },
}))

const { default: SettingsPage } = await import('@/app/(app)/settings/page')

beforeEach(resetDb)

async function html(userId: string): Promise<string> {
  const s = await createSession(db, userId, 'web')
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
  return renderToStaticMarkup((await SettingsPage()) as ReactElement)
}

describe('Settings keeps the way to add a first child until another Family entry exists', () => {
  it('a coach with no children and a no-child player both still see Add child in Settings', async () => {
    const coach = await makeProvider('Alex Rivera')
    const player = await makeUser('Maya Chen')
    for (const who of [coach, player]) expect(await html(who.userId)).toContain('href="/settings/family#add"')
  })

  it('a parent with a child keeps it in the Family block only, not in Settings', async () => {
    const dave = await makeUser('Dave Kim')
    await as(dave)('family.addJunior', { displayName: 'Noah Kim', birthDate: `${new Date().getUTCFullYear() - 10}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } } as never)
    expect(await html(dave.userId)).not.toContain('/settings/family#add')
  })

  it('shows Who can find me with no visible value while the chooser and its checked state stay', async () => {
    const coach = await makeProvider('Alex Rivera')
    const page = await html(coach.userId)
    expect(page).toContain('Who can find me')
    expect(page).toMatch(/<span class="sr-only">Everyone<\/span>/)
    expect(page).not.toContain('text-[13px] font-normal text-[#66676c]')
  })
})
