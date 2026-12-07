import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { createElement, type ReactElement } from 'react'
import { LogOut } from 'lucide-react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createSession } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'
import { serializeErrors } from '../helpers/rsc-serialize'

const request = vi.hoisted(() => ({ headers: new Headers() }))
vi.mock('next/headers', () => ({
  headers: async () => request.headers,
  cookies: async () => {
    const pairs = (request.headers.get('cookie') ?? '').split(';').map((c) => c.trim().split('=')).filter(([k]) => k)
    const jar = new Map(pairs.map(([k, ...v]) => [k, v.join('=')]))
    return { get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined), getAll: () => [...jar].map(([name, value]) => ({ name, value })) }
  },
}))
vi.mock('next/image', () => ({ default: () => null }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/settings',
  notFound: () => { throw new Error('NEXT_NOT_FOUND') },
  redirect: (to: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { target: to }) },
}))

const { default: SettingsPage } = await import('@/app/(app)/settings/page')
const { SignOutButton } = await import('@/app/(app)/me/sign-out-button')

beforeEach(resetDb)

// Client Components are the functions exported from "use client" files; next/link is one too.
function clientNames(): Set<string> {
  const names = new Set<string>(['Link', 'LinkComponent'])
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      const path = join(dir, entry)
      if (statSync(path).isDirectory()) { walk(path); continue }
      if (!/\.tsx$/.test(entry) || !/^\s*["']use client["']/.test(readFileSync(path, 'utf8'))) continue
      for (const m of readFileSync(path, 'utf8').matchAll(/export (?:default )?(?:async )?function ([A-Z]\w*)|export const ([A-Z]\w*) =/g)) names.add(m[1] ?? m[2])
    }
  }
  walk('src')
  return names
}
const client = { client: clientNames() }

async function settingsTree(userId: string): Promise<ReactElement> {
  const s = await createSession(db, userId, 'web')
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
  return (await (SettingsPage as () => Promise<ReactElement>)())
}

describe('/settings crosses the real RSC serializer', () => {
  it('the serializer check itself rejects a component passed as a prop (the failure seen on the route), so it is not vacuous', async () => {
    const errors = await serializeErrors(createElement('div', null, createElement(SignOutButton, { label: 'Sign out', icon: LogOut } as never)), client)
    expect(errors.join('\n')).toContain('Functions cannot be passed directly to Client Components')
  })

  it('and accepts the same button with a plain label', async () => {
    expect(await serializeErrors(createElement('div', null, createElement(SignOutButton, { label: 'Sign out' })), client)).toEqual([])
  })

  it.each([
    ['a coach', () => makeProvider('Alex Rivera')],
    ['a player', () => makeUser('Maya Chen')],
    ['a parent with a child', async () => {
      const dave = await makeUser('Dave Kim')
      await as(dave)('family.addJunior', { displayName: 'Noah Kim', birthDate: `${new Date().getUTCFullYear() - 10}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } } as never)
      return dave
    }],
    ['a paid hitter', () => makeProvider('Sam Shultz', { coaching: false, hitting: true })],
  ] as const)('serializes the Settings index for %s with no error and with Sign out as a client reference', async (_who, make) => {
    const actor = await make()
    const errors = await serializeErrors(await settingsTree(actor.userId), client)
    expect(errors).toEqual([])
  })

  it.each(['settings/profile', 'settings/notifications', 'settings/privacy', 'settings/password', 'settings/delete', 'settings/legal', 'settings/calendar', 'help'])('serializes the %s page a Settings row opens, with no error', async (path) => {
    const actor = await makeUser('Maya Chen')
    const s = await createSession(db, actor.userId, 'web')
    request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
    const { default: page } = await import(/* @vite-ignore */ `@/app/(app)/${path}/page`)
    expect(await serializeErrors(await page({ searchParams: Promise.resolve({}) }), client)).toEqual([])
  })
})
