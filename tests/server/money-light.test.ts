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
  it('a payer sees the shared page title beside a Back chevron to Me, with no raised card', async () => {
    const payer = await makeUser('Maya Chen')
    await signIn(payer.userId)
    const html = renderToStaticMarkup((await MoneyPage({ searchParams: Promise.resolve({}) })) as ReactElement)
    expect(html).toMatch(/<a aria-label="Me"[^>]*href="\/me"/)
    expect(html).toContain('text-[clamp(1.5rem,3.4vw,2.15rem)] font-[760] leading-[1.12] tracking-[-0.045em] min-w-0')
    expect(html).not.toContain('text-[17px]')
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

  it('a payer gets the shared page title at every width and one local full-width mobile header divider, with Back, money.back and the row unchanged', async () => {
    const payer = await makeUser('Maya Chen')
    await signIn(payer.userId)
    const html = renderToStaticMarkup((await MoneyPage({ searchParams: Promise.resolve({}) })) as ReactElement)
    const header = /<div class="flex min-h-11 items-center gap-1\.5[^"]*">.*?<\/h1><\/div>/.exec(html)?.[0] ?? ''
    expect(header).toContain('max-md:-mx-4 max-md:border-b max-md:border-[#e3e3e6] max-md:px-4')
    expect(header).toContain('<h1 class="text-[clamp(1.5rem,3.4vw,2.15rem)] font-[760] leading-[1.12] tracking-[-0.045em] min-w-0">Money</h1>')
    expect(header).toMatch(/<a aria-label="Me" data-log="money\.back" class="flex h-11 w-9 shrink-0 items-center justify-center text-clay-600 hover:text-clay-700" href="\/me"/)
    expect((html.match(/data-log="money\.back"/g) ?? []).length).toBe(1)
    expect((html.match(/<h1/g) ?? []).length).toBe(1)
    expect((html.match(/border-\[#e3e3e6\]/g) ?? []).length).toBe(1)
    expect(html).not.toMatch(/text-\[17px\]|font-bold|max-md:text-|max-md:font-|max-md:leading|max-md:tracking|(?<!max-)md:text-|truncate/)
    expect(html).toContain('>Completed<')
    expect(html).toContain('>Pending<')
  })

  it('the provider keeps the same header with the How I get paid entry and the ledger after it, and the report view keeps its old header', async () => {
    const coach = await makeProvider('Alex Rivera')
    await signIn(coach.userId)
    type Node = { type?: unknown; props?: { className?: string; children?: unknown; title?: string } } | null | undefined | false | string
    const flat = (node: unknown, out: Node[] = []): Node[] => {
      if (Array.isArray(node)) { node.forEach((n) => flat(n, out)); return out }
      if (node && typeof node === 'object') { out.push(node as Node); flat((node as { props?: { children?: unknown } }).props?.children, out) }
      return out
    }
    const name = (n: Node) => (n && typeof n === 'object' && typeof n.type === 'function' ? (n.type as { name: string }).name : n && typeof n === 'object' ? String(n.type) : '')
    const tree = flat(await MoneyPage({ searchParams: Promise.resolve({}) }))
    const names = tree.map(name)
    const title = tree.find((n) => n && typeof n === 'object' && typeof n.type === 'function' && (n.type as { name: string }).name === 'PageTitle') as { props: { className: string; children: string } }
    expect(title.props.className).toBe('min-w-0')
    expect(title.props.children).toBe('Money')
    expect(names.indexOf('PageTitle')).toBeLessThan(names.indexOf('HowIGetPaidRow'))
    expect(names.indexOf('HowIGetPaidRow')).toBeLessThan(names.indexOf('MoneyLedgerScreen'))
    const reportTree = flat(await MoneyPage({ searchParams: Promise.resolve({ month: '2026-12' }) }))
    const reportNames = reportTree.map(name)
    expect(reportNames).toContain('PageHeader')
    expect(reportNames).not.toContain('MoneyLedgerScreen')
    expect(reportTree.some((n) => n && typeof n === 'object' && typeof n.type === 'function' && (n.type as { name: string }).name === 'PageTitle')).toBe(false)
    expect(JSON.stringify(reportTree.map((n) => (n && typeof n === 'object' ? n.props?.className ?? '' : '')))).not.toContain('max-md:')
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
