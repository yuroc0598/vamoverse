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
  notFound: () => { throw new Error('NEXT_NOT_FOUND') },
  redirect: (to: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { target: to }) },
}))

const { default: MoneyPage } = await import('@/app/(app)/money/page')
const { HowIGetPaidRow } = await import('@/app/(app)/money/how-i-get-paid-row')

beforeEach(resetDb)

async function signIn(userId: string) {
  const s = await createSession(db, userId, 'web')
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
}

describe('Money: r4 compact header and flat provider entry', () => {
  it('a payer sees a compact Money title beside a Back chevron to Me, with no large heading and no raised card', async () => {
    const payer = await makeUser('Maya Chen')
    await signIn(payer.userId)
    const html = renderToStaticMarkup((await MoneyPage({ searchParams: Promise.resolve({}) })) as ReactElement)
    expect(html).toMatch(/<a aria-label="Me"[^>]*href="\/me"/)
    expect(html).toContain('text-[17px] font-bold')
    expect(html).toContain('>Money<')
    expect(html).not.toContain('text-2xl')
    expect(html).not.toContain('rounded-2xl')
    expect(html).not.toContain('How I get paid')
    expect(html).toContain('>Completed<')
    expect(html).toContain('>Pending<')
    expect(html).not.toContain('href="/settings/payments"')
    expect(html).not.toContain('Last 30 days')
    expect(html).not.toContain('>Receipts<')
  })

  it('the provider entry is a flat 55px row with a hairline, linking to the existing How I get paid page', async () => {
    const coach = await makeProvider('Alex Rivera')
    const html = renderToStaticMarkup((await HowIGetPaidRow({ actor: coach })) as ReactElement)
    expect(html).toContain('href="/money/how-i-get-paid"')
    expect(html).toContain('min-h-[55px]')
    expect(html).toContain('border-b')
    expect(html).toContain('How I get paid')
    expect(html).not.toContain('rounded-2xl')
    expect(html).not.toContain('bg-white')
  })
})
