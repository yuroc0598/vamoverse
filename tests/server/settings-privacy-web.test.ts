import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'
import { createSession } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'
import { chatBoundaryOf } from '@/server/auth/chat-boundary'
import { resolveAuth } from '@/server/auth/session'

const request = vi.hoisted(() => ({ headers: new Headers(), mode: 'pass' as 'pass' | 'value' | 'missing', flag: undefined as unknown, failAccount: false, failMe: false }))
vi.mock('@/server/commands/run', async (original) => {
  const real = await original<typeof import('@/server/commands/run')>()
  return {
    ...real,
    runAs: (actor: Parameters<typeof real.runAs>[0]) => {
      const run = real.runAs(actor) as (n: string, i: unknown) => Promise<unknown>
      return ((name: string, input: unknown) => {
        if (name === 'account.get' && request.failAccount) return Promise.reject(new Error('offline'))
        if (name === 'me.get' && request.failMe) return Promise.reject(new Error('offline'))
        if (name === 'account.get') {
          return run(name, input).then((a) => {
            if (request.mode === 'pass') return a
            const { showNameInNewGroups: _real, ...rest } = a as Record<string, unknown>
            void _real
            return request.mode === 'missing' ? rest : { ...rest, showNameInNewGroups: request.flag }
          })
        }
        return run(name, input)
      }) as typeof real.runAs extends (a: never) => infer R ? R : never
    },
  }
})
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
  notFound: () => { throw new Error('NEXT_NOT_FOUND') },
  redirect: (to: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { target: to }) },
}))

const { default: SettingsPage } = await import('@/app/(app)/settings/page')

beforeEach(async () => { request.mode = 'pass'; request.flag = undefined; request.failAccount = false; request.failMe = false; await resetDb() })

const serve = (flag: unknown) => { request.mode = 'value'; request.flag = flag }
const omit = () => { request.mode = 'missing'; request.flag = undefined }

async function settings(userId: string): Promise<string> {
  const s = await createSession(db, userId, 'web')
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
  return renderToStaticMarkup((await SettingsPage()) as ReactElement)
}
const section = (html: string, label: string) => new RegExp(`<section aria-label="${label}">(.*?)</section>`, 's').exec(html)?.[1] ?? ''
type El = { type: unknown; key: string | null; props: Record<string, unknown> }
function elements(node: unknown, out: El[] = [], seen = new Set<object>()): El[] {
  if (Array.isArray(node)) { node.forEach((n) => elements(n, out, seen)); return out }
  if (node && typeof node === 'object' && 'type' in node) {
    const el = node as El
    if (seen.has(el)) return out
    seen.add(el)
    out.push(el)
    if (typeof el.type === 'function' && (el.type as { name: string }).name !== 'NewGroupNameRow') {
      try { elements((el.type as (p: unknown) => unknown)(el.props), out, seen) } catch { /* async or hook components render elsewhere */ }
    }
    elements(el.props?.children, out, seen)
  }
  return out
}
const labelsInOrder = (html: string) => [...html.matchAll(/<section aria-label="([^"]+)">/g)].map((m) => m[1])
const switchHtml = (html: string) => /<button[^>]*data-log="me\.newGroupName"[^>]*>.*?<\/button>/s.exec(html)?.[0] ?? ''

describe('Settings → Privacy', () => {
  it('puts Privacy right after Account and before General, with Who can find me first and the new switch second', async () => {
    const maya = await makeUser('Maya Chen')
    serve(false)
    const html = await settings(maya.userId)
    expect(labelsInOrder(html)).toEqual(['Account', 'Privacy', 'General', 'Help'])
    const privacy = section(html, 'Privacy')
    expect(privacy.indexOf('Who can find me')).toBeGreaterThan(-1)
    expect(privacy.indexOf('Who can find me')).toBeLessThan(privacy.indexOf('Show my name and photo in new groups'))
    expect((privacy.match(/<li/g) ?? []).length).toBe(2)
    expect(section(html, 'General')).not.toContain('Who can find me')
  })

  it('leaves General with Start coaching (legacy, untouched for a player), Notifications and Calendar sync in the same order', async () => {
    const maya = await makeUser('Maya Chen')
    serve(false)
    const general = section(await settings(maya.userId), 'General')
    expect(general.indexOf('Start coaching')).toBeLessThan(general.indexOf('Notifications'))
    expect(general.indexOf('Notifications')).toBeLessThan(general.indexOf('Calendar sync'))
    expect(general).toContain('href="/settings/business?welcome=1"')
    expect((general.match(/<li/g) ?? []).length).toBe(3)
    const coach = await makeProvider('Alex Rivera')
    const coachGeneral = section(await settings(coach.userId), 'General')
    expect(coachGeneral).not.toContain('Start coaching')
    expect((coachGeneral.match(/<li/g) ?? []).length).toBe(2)
  })

  it('renders the confirmed value, Off included, as a real switch with no icon, helper or footer', async () => {
    const maya = await makeUser('Maya Chen')
    for (const [flag, checked] of [[false, 'false'], [true, 'true']] as const) {
      serve(flag)
      const sw = switchHtml(await settings(maya.userId))
      expect(sw).toContain(`role="switch" aria-checked="${checked}"`)
      expect(sw).toContain('Show my name and photo in new groups')
      expect(sw).not.toContain('<svg')
      expect(sw).not.toMatch(/ aria-busy=/)
      expect(sw).not.toMatch(/ aria-disabled=/)
    }
    serve(false)
    const html = await settings(maya.userId)
    expect(html).not.toContain('Applies only to')
    expect(html).not.toContain('each group')
  })

  it('follows the real account read untouched: Off when the server says false, nothing when the server has no such field', async () => {
    const maya = await makeUser('Maya Chen')
    const real = (await as(maya)('account.get', {})) as unknown as Record<string, unknown>
    request.mode = 'pass'
    const html = await settings(maya.userId)
    if (typeof real.showNameInNewGroups === 'boolean') {
      expect(switchHtml(html)).toContain(`aria-checked="${real.showNameInNewGroups}"`)
    } else {
      expect(html).not.toContain('me.newGroupName')
    }
    expect(section(html, 'Privacy')).toContain('Who can find me')
  })

  it('removing the property from an otherwise real read is a missing key, distinct from an explicit false and from a pass-through', async () => {
    const maya = await makeUser('Maya Chen')
    omit()
    const missing = await settings(maya.userId)
    expect(missing).not.toContain('me.newGroupName')
    expect(section(missing, 'Privacy')).toContain('Who can find me')
    serve(false)
    expect(switchHtml(await settings(maya.userId))).toContain('aria-checked="false"')
  })

  it('omits only the new switch when the value is missing, null or not a boolean, and never shows it as Off', async () => {
    const maya = await makeUser('Maya Chen')
    for (const served of [omit, () => serve(null), () => serve('false'), () => serve(0), () => serve([]), () => serve({})]) {
      served()
      const html = await settings(maya.userId)
      expect(html, String(request.flag)).not.toContain('me.newGroupName')
      expect(html).not.toContain('Show my name and photo in new groups')
      expect(section(html, 'Privacy')).toContain('Who can find me')
      expect((section(html, 'Privacy').match(/<li/g) ?? []).length).toBe(1)
    }
  })

  it('drops both controls only because the account read failed, and keeps the other sections', async () => {
    const maya = await makeUser('Maya Chen')
    serve(true)
    request.failAccount = true
    const html = await settings(maya.userId)
    expect(html).not.toContain('Who can find me')
    expect(html).not.toContain('me.newGroupName')
    expect(labelsInOrder(html)).toEqual(['Account', 'General', 'Help'])
    expect(html).toContain('Notifications')
  })

  it('does not depend on me.get for either Privacy control', async () => {
    const maya = await makeUser('Maya Chen')
    serve(true)
    request.failMe = true
    const html = await settings(maya.userId)
    expect(section(html, 'Privacy')).toContain('Who can find me')
    expect(switchHtml(html)).toContain('aria-checked="true"')
    expect(section(html, 'General')).not.toContain('Start coaching')
  })

  it('hands the switch the rendered cookie-session boundary and omits it for a bearer request, which has none', async () => {
    const maya = await makeUser('Maya Chen')
    serve(true)
    const s = await createSession(db, maya.userId, 'web')
    request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
    const auth = await resolveAuth()
    expect(auth).toMatchObject({ kind: 'web', via: 'cookie' })
    const tree = elements((await SettingsPage()) as ReactElement)
    const rows = tree.filter((n) => typeof n.type === 'function' && (n.type as { name: string }).name === 'NewGroupNameRow')
    expect(rows).toHaveLength(1)
    expect(rows[0].props).toMatchObject({ value: true, viewer: maya.userId, chatBoundary: chatBoundaryOf((auth as { authSessionKey: string }).authSessionKey) })
    expect(rows[0].key).toBe(`${maya.userId}:${chatBoundaryOf((auth as { authSessionKey: string }).authSessionKey)}`)
    request.headers = new Headers({ host: 'localhost:3000', authorization: `Bearer ${s.token}` })
    const bearer = renderToStaticMarkup((await SettingsPage()) as ReactElement)
    expect(bearer).not.toContain('me.newGroupName')
    expect(section(bearer, 'Privacy')).toContain('Who can find me')
  })

  it('shows the same Privacy layout to a provider, with the Find me row unchanged', async () => {
    const coach = await makeProvider('Alex Rivera')
    serve(false)
    const html = await settings(coach.userId)
    expect(labelsInOrder(html)).toEqual(['Account', 'Privacy', 'General', 'Help'])
    const find = /<button[^>]*class="[^"]*"[^>]*><svg[^>]*lucide-eye[^>]*>.*?Who can find me.*?<\/button>/s.exec(section(html, 'Privacy'))?.[0] ?? ''
    expect(find).toContain('<span class="sr-only">')
    expect(find).toContain('lucide-chevron-right')
  })
})
