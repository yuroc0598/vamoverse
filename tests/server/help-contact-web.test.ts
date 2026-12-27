import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'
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
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  notFound: () => { throw Object.assign(new Error('NEXT_NOT_FOUND'), { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' }) },
  redirect: (to: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { digest: `NEXT_REDIRECT;replace;${to};307;`, target: to }) },
}))

const { default: HelpPage } = await import('@/app/(app)/help/page')
const { default: ContactPage } = await import('@/app/(app)/help/contact/page')
const { default: SettingsPage } = await import('@/app/(app)/settings/page')

beforeEach(resetDb)

async function render(page: () => Promise<unknown>, userId: string | null): Promise<string> {
  const jar = userId ? `${webCookieName()}=${(await createSession(db, userId, 'web')).token}` : ''
  request.headers = new Headers({ host: 'localhost:3000', ...(jar ? { cookie: jar } : {}) })
  return renderToStaticMarkup((await page()) as ReactElement)
}

const FORBIDDEN = ['<form', '<input', '<textarea', '<select', '<button', 'mailto:', 'target="_blank"', 'type="submit"', 'tel:']

describe('Help & support and Contact us on Web', () => {
  it('Settings has one Help & support row ahead of Terms and Privacy and keeps every other row', async () => {
    const user = await makeUser('Maya Chen')
    const m = await render(() => SettingsPage(), user.userId)
    expect(m).toContain('href="/help"')
    expect(m).toContain('>Help &amp; support<')
    expect(m.match(/href="\/help"/g)).toHaveLength(1)
    expect(m.indexOf('href="/help"')).toBeLessThan(m.indexOf('href="/terms?from=settings"'))
    expect(m.indexOf('href="/terms?from=settings"')).toBeLessThan(m.indexOf('href="/privacy?from=settings"'))
    for (const href of ['/settings/notifications', '/settings/privacy', '/settings/password', '/settings/calendar', '/settings/delete']) expect(m).toContain(`href="${href}"`)
    expect(m).toContain('>Terms of Service<')
    expect(m).toContain('>Privacy Policy<')
    expect(m).not.toContain('/settings/legal')
  })

  it('Help & support shows the two existing topics and one Contact us row, nothing else to act on', async () => {
    const user = await makeUser('Maya Chen')
    const m = await render(() => HelpPage(), user.userId)
    expect(m).toContain('>Help &amp; support<')
    expect(m).toContain('>Bookings<')
    expect(m).toContain('Find lessons on Calendar. Open a lesson for changes and cancellations.')
    expect(m).toContain('>Payments<')
    expect(m).toContain('Find money paid and received in Me → Money.')
    expect(m.match(/href="\/help\/contact"/g)).toHaveLength(1)
    expect((m.match(/<section /g) ?? []).length).toBe(2)
    expect(m).toContain('>Contact us<')
    for (const bad of FORBIDDEN) expect(m, bad).not.toContain(bad)
    expect((m.match(/<a /g) ?? []).length).toBe(2)
  })

  it('Contact us opens the Send-a-message form with the field, the hint, and Send off while empty', async () => {
    const user = await makeUser('Maya Chen')
    const m = await render(() => ContactPage(), user.userId)
    expect(m).toContain('<h1 class="px-1 text-3xl font-bold">Send a message</h1>')
    expect(m).toContain('>Message<')
    expect(m).toContain('placeholder="How can we help?"')
    expect(m).toContain('<textarea')
    expect(m).toMatch(/<button[^>]*type="submit"[^>]*disabled/)
    expect(m).toContain('>Send<')
    for (const bad of ['mailto:', 'target="_blank"', 'tel:']) expect(m, bad).not.toContain(bad)
    expect((m.match(/<a /g) ?? []).length).toBe(1)
    expect(m.match(/href="[^"]*"/g)).toEqual(['href="/help"'])
    expect(m).not.toMatch(/(href|src|action)="https?:/)
  })

  it('a coach sees the same screens, and signed-out visitors are sent to sign in', async () => {
    const coach = await makeProvider('Alex Rivera')
    expect(await render(() => ContactPage(), coach.userId)).toContain('placeholder="How can we help?"')
    await expect(render(() => HelpPage(), null)).rejects.toThrow(/REDIRECT/)
    await expect(render(() => ContactPage(), null)).rejects.toThrow(/REDIRECT/)
  })

  it('source: the copy comes from one constant block shared with iOS wording and the pages are web-only routes', async () => {
    const { readFileSync } = await import('fs')
    const routes = readFileSync('src/lib/app-routes.ts', 'utf8')
    expect(routes).toContain("'/help', '/help/contact'")
    const fmt = readFileSync('src/lib/format.ts', 'utf8')
    expect(fmt).toContain("contactTitle: 'Contact us'")
    expect(fmt).toContain("contactFormTitle: 'Send a message'")
    expect(fmt).toContain("contactMessageHint: 'How can we help?'")
    expect(fmt).toContain("contactSent: 'Message sent.'")
    const form = readFileSync('src/app/(app)/help/contact/contact-form.tsx', 'utf8')
    expect(form).toContain('sendSupportMessage')
    expect(form).toContain("router.push('/help')")
  })
})
