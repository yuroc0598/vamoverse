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
vi.mock('@/web/ask', async (original) => {
  const mod = await original<typeof import('@/web/ask')>()
  const { getAccount } = await import('@/api/sdk.gen')
  return {
    ...mod,
    ask: ((operation: unknown, wish?: unknown) => {
      if (operation !== getAccount) return (mod.ask as (op: unknown, w?: unknown) => Promise<unknown>)(operation, wish)
      if (request.failAccount) return Promise.reject(new Error('offline'))
      return (mod.ask as (op: unknown, w?: unknown) => Promise<Record<string, unknown>>)(operation, wish).then((a) => {
        if (request.mode === 'pass') return a
        const { showNameInNewGroups: _real, ...rest } = a
        void _real
        return request.mode === 'missing' ? rest : { ...rest, showNameInNewGroups: request.flag }
      })
    }) as typeof mod.ask,
  }
})

const { default: SettingsPage } = await import('@/app/(app)/settings/page')
const { default: PrivacyPage } = await import('@/app/(app)/settings/privacy/page')

beforeEach(async () => { request.mode = 'pass'; request.flag = undefined; request.failAccount = false; request.failMe = false; await resetDb() })

const serve = (flag: unknown) => { request.mode = 'value'; request.flag = flag }
const omit = () => { request.mode = 'missing'; request.flag = undefined }

async function render(userId: string, page: () => Promise<unknown>): Promise<string> {
  const s = await createSession(db, userId, 'web')
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
  return renderToStaticMarkup((await page()) as ReactElement)
}
const settings = (userId: string) => render(userId, SettingsPage as () => Promise<unknown>)
const privacy = (userId: string) => render(userId, PrivacyPage as () => Promise<unknown>)
const section = (html: string, label: string) => new RegExp(`<section aria-label="${label}"[^>]*>(.*?)</section>`, 's').exec(html)?.[1] ?? ''
type El = { type: unknown; key: string | null; props: Record<string, unknown> }
function elements(node: unknown, out: El[] = [], seen = new Set<object>()): El[] {
  if (Array.isArray(node)) { node.forEach((n) => elements(n, out, seen)); return out }
  if (node && typeof node === 'object' && 'type' in node) {
    const el = node as El
    if (seen.has(el)) return out
    seen.add(el)
    out.push(el)
    if (typeof el.type === 'function' && (el.type as { name: string }).name !== 'GroupNameSwitch' && (el.type as { name: string }).name !== 'FindBySwitches') {
      try { elements((el.type as (p: unknown) => unknown)(el.props), out, seen) } catch { /* async or hook components render elsewhere */ }
    }
    elements(el.props?.children, out, seen)
  }
  return out
}
const labelsInOrder = (html: string) => [...html.matchAll(/<section aria-label="([^"]+)"[^>]*>/g)].map((m) => m[1])
const switchFor = (html: string, log: string) => new RegExp(`data-log="${log}"[\\s\\S]*?<button([^>]*)>`, 's').exec(html)?.[1] ?? ''

describe('Settings → Privacy', () => {
  it('opens Privacy from Security as one link to its own page, not as an inline section', async () => {
    const maya = await makeUser('Maya Chen')
    serve(false)
    const html = await settings(maya.userId)
    expect(labelsInOrder(html)).toEqual(['security', 'services', 'help', 'session'])
    expect(html).not.toContain('Who can find you')
    expect(html).not.toContain('me.newGroupName')
    expect(html).toMatch(/<a [^>]*href="\/settings\/privacy"[^>]*>/)
    const security = section(html, 'security')
    expect(security.indexOf('>Password<')).toBeLessThan(security.indexOf('Privacy'))
    expect(security.indexOf('Privacy')).toBeLessThan(security.indexOf('Parental controls'))
    expect((security.match(/<li/g) ?? []).length).toBe(3)
    expect(security).toMatch(/<a [^>]*href="\/settings\/password"[^>]*>/)
    const services = section(html, 'services')
    expect(services).toContain('Calendar sync')
    expect(services).toContain('Connect AI agents')
    expect((services.match(/<li/g) ?? []).length).toBe(3)
  })

  it('puts Who can find you first, the group switch second and the per-detail switches after, under its own header with Back to Settings', async () => {
    const maya = await makeUser('Maya Chen')
    serve(false)
    const html = await privacy(maya.userId)
    expect(labelsInOrder(html)).toEqual(['Privacy', 'Show your name and photo in new groups', 'How people can find you'])
    expect(html.indexOf('Who can find you')).toBeLessThan(html.indexOf('Show your name and photo in new groups'))
    expect(html.indexOf('Show your name and photo in new groups')).toBeLessThan(html.indexOf('How people can find you'))
    expect(html.indexOf('How people can find you')).toBeLessThan(html.indexOf('Phone number'))
    expect((section(html, 'Privacy').match(/<li/g) ?? []).length).toBe(1)
    expect((section(html, 'How people can find you').match(/<li/g) ?? []).length).toBe(4)
    expect(html).toMatch(/<h1[^>]*>Privacy<\/h1>/)
    expect(html).toMatch(/<a[^>]*href="\/settings"[^>]*aria-label="Settings"|<a aria-label="Settings"[^>]*href="\/settings"/)
    expect(html).not.toContain('aria-label="Me"')
  })

  it('leaves Services with Calendar sync plus the connector row for a player and a coach, with no Start coaching row', async () => {
    const maya = await makeUser('Maya Chen')
    serve(false)
    const services = section(await settings(maya.userId), 'services')
    expect(services).not.toContain('Start coaching')
    expect(services).not.toContain('/settings/business')
    expect(services).toContain('Connect AI agents')
    expect((services.match(/<li/g) ?? []).length).toBe(3)
    const coach = await makeProvider('Alex Rivera')
    const coachServices = section(await settings(coach.userId), 'services')
    expect(coachServices).not.toContain('Start coaching')
    expect(coachServices).toBe(services)
  })

  it('renders the confirmed value, Off included, as a real switch with no icon and no busy state', async () => {
    const maya = await makeUser('Maya Chen')
    for (const [flag, checked] of [[false, 'false'], [true, 'true']] as const) {
      serve(flag)
      const html = await privacy(maya.userId)
      expect(switchFor(html, 'privacy.showNameInNewGroups')).toContain(`role="switch" aria-checked="${checked}"`)
      expect(html).toContain('Show your name and photo in new groups')
      expect(switchFor(html, 'privacy.showNameInNewGroups')).not.toMatch(/aria-busy=|disabled/)
    }
    serve(false)
    const html = await privacy(maya.userId)
    expect(html).not.toContain('Applies only to')
    expect(html).not.toContain('each group')
  })

  it('follows the real account read untouched: Off when the server says false, nothing when the server has no such field', async () => {
    const maya = await makeUser('Maya Chen')
    const real = (await as(maya)('account.get', {})) as unknown as Record<string, unknown>
    request.mode = 'pass'
    const html = await privacy(maya.userId)
    if (typeof real.showNameInNewGroups === 'boolean') {
      expect(switchFor(html, 'privacy.showNameInNewGroups')).toContain(`aria-checked="${real.showNameInNewGroups}"`)
    } else {
      expect(html).not.toContain('privacy.showNameInNewGroups')
    }
    expect(section(html, 'Privacy')).toContain('Who can find you')
  })

  it('removing the property from an otherwise real read is a missing key, distinct from an explicit false and from a pass-through', async () => {
    const maya = await makeUser('Maya Chen')
    omit()
    const missing = await privacy(maya.userId)
    expect(missing).not.toContain('privacy.showNameInNewGroups')
    expect(section(missing, 'Privacy')).toContain('Who can find you')
    serve(false)
    expect(switchFor(await privacy(maya.userId), 'privacy.showNameInNewGroups')).toContain('aria-checked="false"')
  })

  it('omits only the group switch when the value is missing, null or not a boolean, and never shows it as Off', async () => {
    const maya = await makeUser('Maya Chen')
    for (const served of [omit, () => serve(null), () => serve('false'), () => serve(0), () => serve([]), () => serve({})]) {
      served()
      const html = await privacy(maya.userId)
      expect(html, String(request.flag)).not.toContain('privacy.showNameInNewGroups')
      expect(html).not.toContain('Show your name and photo in new groups')
      expect(section(html, 'Privacy')).toContain('Who can find you')
      expect(labelsInOrder(html)).toEqual(['Privacy', 'How people can find you'])
      expect((section(html, 'Privacy').match(/<li/g) ?? []).length).toBe(1)
    }
  })

  it('drops all controls only because the account read failed, and the index still renders all its cards', async () => {
    const maya = await makeUser('Maya Chen')
    serve(true)
    request.failAccount = true
    const html = await privacy(maya.userId)
    expect(html).not.toContain('Who can find you')
    expect(html).not.toContain('privacy.showNameInNewGroups')
    expect((section(html, 'Privacy').match(/<li/g) ?? []).length).toBe(0)
    const index = await settings(maya.userId)
    expect(labelsInOrder(index)).toEqual(['security', 'services', 'help', 'session'])
    expect(index).toContain('Notifications')
  })

  it('does not depend on me.get for either Privacy control', async () => {
    const maya = await makeUser('Maya Chen')
    serve(true)
    request.failMe = true
    const html = await privacy(maya.userId)
    expect(section(html, 'Privacy')).toContain('Who can find you')
    expect(switchFor(html, 'privacy.showNameInNewGroups')).toContain('aria-checked="true"')
    expect(html).not.toContain('Start coaching')
  })

  it('hands the switches the rendered cookie-session boundary and omits them for a bearer request, which has none', async () => {
    const maya = await makeUser('Maya Chen')
    serve(true)
    const s = await createSession(db, maya.userId, 'web')
    request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
    const auth = await resolveAuth()
    expect(auth).toMatchObject({ kind: 'web', via: 'cookie' })
    const tree = elements((await PrivacyPage()) as ReactElement)
    const group = tree.filter((n) => typeof n.type === 'function' && (n.type as { name: string }).name === 'GroupNameSwitch')
    const by = tree.filter((n) => typeof n.type === 'function' && (n.type as { name: string }).name === 'FindBySwitches')
    expect(group).toHaveLength(1)
    expect(by).toHaveLength(1)
    expect(group[0].props).toMatchObject({ boundary: chatBoundaryOf((auth as { authSessionKey: string }).authSessionKey), initial: true })
    request.headers = new Headers({ host: 'localhost:3000', authorization: `Bearer ${s.token}` })
    const bearer = renderToStaticMarkup((await PrivacyPage()) as ReactElement)
    expect(bearer).not.toContain('privacy.showNameInNewGroups')
    expect(bearer).not.toContain('privacy.findByPhone')
    expect(section(bearer, 'Privacy')).toContain('Who can find you')
    expect((section(bearer, 'Privacy').match(/<li/g) ?? []).length).toBe(1)
  })

  it('shows the same Privacy layout to a provider, with the Find row linking to its chooser page', async () => {
    const coach = await makeProvider('Alex Rivera')
    serve(false)
    const html = await privacy(coach.userId)
    expect(labelsInOrder(html)).toEqual(['Privacy', 'Show your name and photo in new groups', 'How people can find you'])
    expect(section(html, 'Privacy')).toMatch(/<a [^>]*href="\/settings\/privacy\/find"[^>]*>/)
    expect(section(html, 'Privacy')).toContain('>Everyone</span>')
  })
})
