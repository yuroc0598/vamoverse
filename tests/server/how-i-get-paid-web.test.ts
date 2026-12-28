import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'
import { webCookieName } from '@/web/cookies'
import { webSession } from '../helpers/web'
import { resetDb } from '../helpers/db'
import { makeProvider } from '../helpers/factories'
import { connectPayouts } from '@/api/sdk.gen'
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
    await as(coach)(connectPayouts)
    const session = await webSession(coach.userId)
    request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${session.cookie}` })
    expect(await open({})).toContain('Payouts not connected')
    expect(await open({ returned: '1' })).toContain('Payouts connected')
    expect(await open({})).toContain('Payouts connected')
  })
})
