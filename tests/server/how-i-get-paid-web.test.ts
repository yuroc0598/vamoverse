import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'
import { MONEY_PAGE_COPY } from '@/lib/format'
import { createSession } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider } from '../helpers/factories'
import { as } from '../helpers/run'

const request = vi.hoisted(() => ({ headers: new Headers() }))
vi.mock('next/headers', () => ({ headers: async () => request.headers }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  notFound: () => { throw new Error('NEXT_NOT_FOUND') },
  redirect: (to: string) => { throw new Error(`NEXT_REDIRECT ${to}`) },
}))

const { default: HowIGetPaidPage } = await import('@/app/(app)/money/how-i-get-paid/page')

beforeEach(resetDb)

const open = async (params: { returned?: string }) => renderToStaticMarkup((await HowIGetPaidPage({ searchParams: Promise.resolve(params) })) as ReactElement)

describe('How I get paid, after the coach set up payouts at Stripe', () => {
  it('asks Stripe again when the coach comes back, and says cards work now', async () => {
    const coach = await makeProvider('Alex Rivera')
    await as(coach)('payouts.connect', {})
    const session = await createSession(db, coach.userId, 'web')
    request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${session.token}` })
    expect(await open({})).toContain(MONEY_PAGE_COPY.cardUnfinished)
    expect(await open({ returned: '1' })).toContain(MONEY_PAGE_COPY.cardOn)
    expect(await open({})).toContain(MONEY_PAGE_COPY.cardOn)
  })
})
