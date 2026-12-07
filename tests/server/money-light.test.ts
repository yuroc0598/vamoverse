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

describe('Money: r6 Emerald header and white sheet', () => {
  it('a payer sees the shared page title beside a Back chevron to Me on the green header, with the segmented control on green and no raised card', async () => {
    const payer = await makeUser('Maya Chen')
    await signIn(payer.userId)
    const html = renderToStaticMarkup((await MoneyPage({ searchParams: Promise.resolve({}) })) as ReactElement)
    expect(html).toContain('data-ep-page="true"')
    expect(html).toMatch(/<a aria-label="Me"[^>]*href="\/me"/)
    expect(html).toContain('min-w-0 flex-1 text-[clamp(1.5rem,3.4vw,2.15rem)] font-[760] leading-[1.12] tracking-[-0.045em]')
    expect(html).not.toContain('text-[17px]')
    expect(html).toContain('>Money</h1>')
    expect(html).not.toContain('text-2xl')
    expect(html).not.toContain('rounded-2xl')
    expect(html).not.toContain('How I get paid')
    const controls = html.slice(html.indexOf('data-ep-controls'), html.indexOf('data-ep-sheet'))
    expect(controls).toContain('>Completed<')
    expect(controls).toContain('>Pending<')
    expect(html.indexOf('data-ep-controls')).toBeGreaterThan(html.indexOf('>Money</h1>'))
    expect(html.indexOf('data-ep-sheet')).toBeGreaterThan(html.indexOf('>Pending<'))
    expect(html).not.toContain('href="/settings/payments"')
    expect(html).not.toContain('Last 30 days')
    expect(html).not.toContain('>Receipts<')
  })

  it('a payer gets one header with Back and money.back, the title once, and none of the old mobile divider', async () => {
    const payer = await makeUser('Maya Chen')
    await signIn(payer.userId)
    const html = renderToStaticMarkup((await MoneyPage({ searchParams: Promise.resolve({}) })) as ReactElement)
    const header = /<header data-ep-header[^>]*>.*?<\/header>/.exec(html)?.[0] ?? ''
    expect(header).toMatch(/<a aria-label="Me" data-log="money\.back" class="[^"]*text-emerald-pearl-text-on-green[^"]*" href="\/me"/)
    expect(header).toContain('>Money</h1>')
    expect((html.match(/data-log="money\.back"/g) ?? []).length).toBe(1)
    expect((html.match(/<h1/g) ?? []).length).toBe(1)
    expect(html).not.toContain('border-[#e3e3e6]')
    expect(html).not.toMatch(/max-md:/)
  })

  it('the provider keeps How I get paid and the ledger inside the sheet after the title, and the report view keeps its old header', async () => {
    const coach = await makeProvider('Alex Rivera')
    await signIn(coach.userId)
    type Node = { type?: unknown; props?: { className?: string; children?: unknown; title?: string; howIGetPaid?: { type?: { name?: string } } | null } } | null | undefined | false | string
    const flat = (node: unknown, out: Node[] = []): Node[] => {
      if (Array.isArray(node)) { node.forEach((n) => flat(n, out)); return out }
      if (node && typeof node === 'object') { out.push(node as Node); flat((node as { props?: { children?: unknown } }).props?.children, out) }
      return out
    }
    const name = (n: Node) => (n && typeof n === 'object' && typeof n.type === 'function' ? (n.type as { name: string }).name : n && typeof n === 'object' ? String(n.type) : '')
    const tree = flat(await MoneyPage({ searchParams: Promise.resolve({}) }))
    const screen = tree.find((n) => name(n) === 'MoneyLedgerScreen') as { props: { howIGetPaid: { type: { name: string } } | null; isProvider: boolean } }
    expect(screen.props.isProvider).toBe(true)
    expect(screen.props.howIGetPaid?.type.name).toBe('HowIGetPaidRow')
    expect(tree.map(name)).toContain('LegacyHowForward')
    const payer = await makeUser('Maya Chen')
    await signIn(payer.userId)
    const payerScreen = flat(await MoneyPage({ searchParams: Promise.resolve({}) })).find((n) => name(n) === 'MoneyLedgerScreen') as { props: { howIGetPaid: unknown } }
    expect(payerScreen.props.howIGetPaid).toBeNull()
    await signIn(coach.userId)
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
