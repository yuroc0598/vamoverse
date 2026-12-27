import { readdirSync, readFileSync, statSync } from 'fs'
import { join } from 'path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement, type ReactElement } from 'react'
import { createSession } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider, makeUser } from '../helpers/factories'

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
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/settings',
  notFound: () => { throw new Error('NEXT_NOT_FOUND') },
  redirect: (to: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { target: to }) },
}))

beforeEach(resetDb)

function clientComponentNames(): Set<string> {
  const names = new Set<string>()
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      const path = join(dir, entry)
      if (statSync(path).isDirectory()) { walk(path); continue }
      if (!/\.tsx$/.test(entry)) continue
      const source = readFileSync(path, 'utf8')
      if (!/^\s*["']use client["']/.test(source)) continue
      for (const m of source.matchAll(/export (?:default )?(?:async )?function ([A-Z]\w*)|export const ([A-Z]\w*) =/g)) names.add(m[1] ?? m[2])
    }
  }
  walk('src')
  return names
}
const CLIENT = clientComponentNames()

function functionPath(value: unknown, path = '', seen = new Set<unknown>()): string | null {
  if (typeof value === 'function') return path || '(value)'
  if (!value || typeof value !== 'object' || seen.has(value)) return null
  seen.add(value)
  if (Array.isArray(value)) {
    for (const [i, item] of value.entries()) { const hit = functionPath(item, `${path}[${i}]`, seen); if (hit) return hit }
    return null
  }
  if ('$$typeof' in value) return value.$$typeof === Symbol.for('react.transitional.element') || value.$$typeof === Symbol.for('react.element') ? null : path || '(value)'
  for (const [key, item] of Object.entries(value)) { const hit = functionPath(item, path ? `${path}.${key}` : key, seen); if (hit) return hit }
  return null
}

async function clientElements(node: unknown, out: ReactElement<Record<string, unknown>>[] = []): Promise<ReactElement<Record<string, unknown>>[]> {
  if (Array.isArray(node)) { for (const child of node) await clientElements(child, out); return out }
  if (!node || typeof node !== 'object' || !('props' in node)) return out
  const element = node as ReactElement<Record<string, unknown>>
  const type = element.type
  const props = element.props ?? {}
  if (typeof type === 'function' && CLIENT.has(type.name)) {
    out.push(element)
    await clientElements(props.children, out)
    return out
  }
  if (typeof type === 'function') {
    try {
      await clientElements(await (type as (p: unknown) => unknown)(props), out)
    } catch {
      await clientElements(props.children, out)
    }
    return out
  }
  if (typeof type === 'string' && Object.entries(props).some(([key, value]) => key !== 'children' && functionPath(value))) out.push(element)
  await clientElements(props.children, out)
  return out
}

const nameOf = (element: ReactElement) => (typeof element.type === 'string' ? `<${element.type}>` : (element.type as { name: string }).name)

async function crossings(node: unknown): Promise<string[]> {
  const found: string[] = []
  for (const element of await clientElements(node)) {
    for (const [key, value] of Object.entries(element.props)) {
      if (key === 'children') continue
      const hit = functionPath(value, key)
      if (hit) found.push(`${nameOf(element)} receives a function in props.${hit}`)
    }
  }
  return found
}

async function tree(userId: string, component: unknown, searchParams: Record<string, string> = {}): Promise<unknown> {
  const s = await createSession(db, userId, 'web')
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
  return (component as (p: unknown) => Promise<unknown>)({ searchParams: Promise.resolve(searchParams) })
}

describe('what a Server Component hands a Client Component must be serializable', () => {
  it('the check itself sees a function prop on a client component, so it is not vacuous', async () => {
    const { AutosaveText } = await import('@/app/(app)/settings/profile/autosave-text')
    const bad = createElement(AutosaveText, { label: 'x', initial: '', logKey: 'x', field: 'name', boundary: null, normalize: (t: string) => t } as never)
    expect(await crossings(bad)).toEqual(['AutosaveText receives a function in props.normalize'])
    expect(await crossings(createElement('div', null, bad))).toHaveLength(1)
    expect(await crossings(createElement('div', null, createElement('button', { onClick: () => undefined }, 'x')))).toEqual(['<button> receives a function in props.onClick'])
    const { LogOut } = await import('lucide-react')
    const { SignOutButton } = await import('@/app/(app)/me/sign-out-button')
    expect(functionPath({ icon: LogOut })).toBe('icon')
    expect(functionPath({ icon: createElement(LogOut) })).toBeNull()
    expect(await crossings(createElement(SignOutButton, { label: 'Sign out', icon: LogOut } as never))).toEqual(['SignOutButton receives a function in props.icon'])
    expect(await crossings(createElement(SignOutButton, { label: 'Sign out' }))).toEqual([])
    expect(functionPath({ a: [{ b: () => 1 }] })).toBe('a[0].b')
    expect(functionPath({ when: new Date(), list: [1, 'x', null] })).toBeNull()
    expect(CLIENT.has('AutosaveText')).toBe(true)
    expect(CLIENT.has('AccountPhoto')).toBe(true)
    expect(CLIENT.has('NotificationsForm')).toBe(true)
    expect(CLIENT.has('PlayerProfileAutosave')).toBe(true)
    expect(CLIENT.has('ProfileRows')).toBe(false)
  })

  it.each([
    ['Settings index', '@/app/(app)/settings/page', {}],
    ['Profile', '@/app/(app)/settings/profile/page', {}],
    ['Profile from My page', '@/app/(app)/settings/profile/page', { from: 'my-page' }],
    ['Player profile', '@/app/(app)/settings/profile/player/page', {}],
    ['Notifications', '@/app/(app)/settings/notifications/page', {}],
    ['Privacy', '@/app/(app)/settings/privacy/page', {}],
    ['Delete account', '@/app/(app)/settings/delete/page', {}],
    ['Account handoff', '@/app/(app)/settings/account/page', {}],
    ['Password', '@/app/(app)/settings/password/page', {}],
  ] as const)('%s hands only serializable props across to client components', async (_name, path, searchParams) => {
    const user = await makeUser('Maya Chen')
    const { default: page } = await import(/* @vite-ignore */ path)
    const rendered = await tree(user.userId, page, searchParams)
    expect(await crossings(rendered)).toEqual([])
  })

  it('the same holds for a coach, whose Settings index and Profile carry more rows', async () => {
    const coach = await makeProvider('Alex Rivera')
    for (const path of ['@/app/(app)/settings/page', '@/app/(app)/settings/profile/page', '@/app/(app)/settings/notifications/page']) {
      const { default: page } = await import(/* @vite-ignore */ path)
      expect(await crossings(await tree(coach.userId, page))).toEqual([])
    }
  })

  it('the Profile rows reach the client component with plain strings and the session boundary only', async () => {
    const maya = await makeUser('Maya Chen')
    const { default: page } = await import('@/app/(app)/settings/profile/page')
    const { default: leafPage } = await import('@/app/(app)/settings/profile/[field]/page')
    const index = (await clientElements(await tree(maya.userId, page))).filter((el) => nameOf(el) === 'AutosaveText')
    expect(index).toEqual([])
    const texts: Record<string, unknown>[] = []
    for (const field of ['name', 'username', 'city', 'email']) {
      const s = await createSession(db, maya.userId, 'web')
      request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
      const element = await (leafPage as (p: unknown) => Promise<unknown>)({ params: Promise.resolve({ field }), searchParams: Promise.resolve({}) })
      texts.push(...(await clientElements(element)).filter((el) => nameOf(el) === 'AutosaveText').map((el) => el.props))
    }
    expect(texts.map((p) => p.field)).toEqual(['name', 'username', 'city', 'email'])
    for (const props of texts) {
      expect(Object.keys(props).sort()).toEqual(expect.arrayContaining(['boundary', 'field', 'initial', 'label', 'logKey']))
      for (const value of Object.values(props)) expect(['string', 'boolean', 'undefined']).toContain(typeof value)
    }
  })
})
