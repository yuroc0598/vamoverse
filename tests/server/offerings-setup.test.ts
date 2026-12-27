import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { createSession } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider } from '../helpers/factories'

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

vi.mock('next/server', async (load) => ({ ...(await load<typeof import('next/server')>()) , after: () => undefined }))
const { default: BusinessPage } = await import('@/app/(app)/settings/business/page')
const { default: OnboardingPage } = await import('@/app/onboarding/page')

beforeEach(resetDb)

async function coach(opts: { coaching?: boolean; hitting?: boolean } = {}) {
  const actor = await makeProvider('Coach Casey', { coaching: opts.coaching ?? true, hitting: opts.hitting ?? false })
  const s = await createSession(db, actor.userId, 'web')
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
  return actor
}

const business = async (query: Record<string, string>) =>
  renderToStaticMarkup(await BusinessPage({ searchParams: Promise.resolve(query) }))

describe('setup flow 2', () => {
  it('one role gets start setup and skip', async () => {
    await coach()
    const html = await business({ welcome: '1' })
    expect(html).toContain('Offerings, courts, availability')
    expect(html).toContain('Five steps. You can edit them later.')
    expect(html).toContain('Start setup')
    expect(html).toContain('>Skip<')
  })

  it('both roles get one button each', async () => {
    await coach({ hitting: true })
    const html = await business({ welcome: '1' })
    expect(html).toContain('Two offerings, same 5 steps each')
    expect(html).toContain('Set up coaching')
    expect(html).toContain('Set up paid hitting')
  })

  it('step 1 asks the lesson length, the price and groups', async () => {
    await coach()
    const html = await business({ welcome: '1', for: 'coach', step: 'offer' })
    expect(html).toContain('Step 1 of 5')
    expect(html).toContain('Private lesson')
    expect(html).toContain('Group lessons')
    expect(html).toContain('>Next<')
  })

  it('step 1 for hitting asks the session length without groups', async () => {
    await coach({ hitting: true })
    const html = await business({ welcome: '1', for: 'hitter', step: 'offer' })
    expect(html).toContain('Paid hitting')
    expect(html).not.toContain('Group lessons')
  })

  it('step 2 asks hours, courts and the gap', async () => {
    await coach()
    const html = await business({ welcome: '1', for: 'coach', step: 'hours' })
    expect(html).toContain('Step 2 of 5')
    expect(html).toContain('Tap or drag to mark your bookable hours.')
    expect(html).toContain('Weekdays 3–8 PM')
    expect(html).toContain('Courts')
    expect(html).toContain('Time between lessons')
    expect(html).toContain('>Next<')
  })

  it('step 3 asks for one way to get paid', async () => {
    await coach()
    const html = await business({ welcome: '1', for: 'coach', step: 'pay' })
    expect(html).toContain('Step 3 of 5')
    expect(html).toContain('Pick at least one.')
    expect(html).toContain('Venmo')
    expect(html).toContain('Cash at court')
    expect(html).toContain('>Next<')
  })

  it('step 4 asks the cancel rule and can be skipped', async () => {
    await coach()
    const html = await business({ welcome: '1', for: 'coach', step: 'cancel' })
    expect(html).toContain('Step 4 of 5')
    expect(html).toContain('Free to cancel until')
    expect(html).toContain('After that, or a no-show')
    expect(html).toContain('>Next<')
    expect(html).toContain('Skip for now')
  })

  it('step 5 asks photo, bio and certifications and can be skipped', async () => {
    await coach()
    const html = await business({ welcome: '1', for: 'coach', step: 'page' })
    expect(html).toContain('Step 5 of 5')
    expect(html).toContain('Add a photo so people know who they’re meeting.')
    expect(html).toContain('Certifications')
    expect(html).toContain('Skip for now')
  })

  it('next steps for a coach offers finish setup and sharing', async () => {
    const actor = await coach()
    await db.query(`UPDATE users SET setup_open = true, setup_data = '{"offersCoaching":true}' WHERE id = $1`, [actor.userId])
    const html = renderToStaticMarkup(await OnboardingPage({ searchParams: Promise.resolve({ step: 'next' }) }))
    expect(html).toContain('Finish setup')
    expect(html).toContain('Add your rates, courts and availability.')
    expect(html).toContain('Share my profile')
    expect(html).toContain('Open Chat')
    expect(html).not.toContain('Find coaches')
  })
})
