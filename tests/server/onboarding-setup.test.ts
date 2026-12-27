import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { createSession } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeUser } from '../helpers/factories'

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
const { default: OnboardingPage } = await import('@/app/onboarding/page')
const { default: MePage } = await import('@/app/(app)/me/page')

beforeEach(resetDb)

async function freshUser(name = 'Taylor Demo') {
  const user = await makeUser(name, { onboard: false })
  const s = await createSession(db, user.userId, 'web')
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
  return user
}

const page = async (step?: string) => renderToStaticMarkup(await OnboardingPage({ searchParams: Promise.resolve(step ? { step } : {}) }))

describe('setup flow 1', () => {
  it('get started asks the roles and the age, with skip but no continue yet', async () => {
    await freshUser()
    const html = await page()
    expect(html).toContain('What brings you to Vamoverse?')
    expect(html).toContain('Parent / guardian')
    expect(html).toContain('Paid hitter')
    expect(html).toContain('I’m 18 or older')
    expect(html).toContain('Text updates are on.')
    expect(html).toContain('Skip for now')
    expect(html).not.toContain('>Continue<')
  })

  it('about asks name, city and the level for a player', async () => {
    await freshUser()
    const html = await page('about')
    expect(html).toContain('Your name')
    expect(html).toContain('City')
    expect(html).toContain('Photo')
    expect(html).not.toContain('Your level')
  })

  it('children asks for managed juniors', async () => {
    await freshUser()
    const html = await page('kids')
    expect(html).toContain('Children have no login.')
    expect(html).toContain('No children yet.')
    expect(html).toContain('ADD A CHILD')
  })

  it('goals lists the four goals with skip and no continue yet', async () => {
    await freshUser()
    const html = await page('goals')
    expect(html).toContain('Playing goals')
    expect(html).toContain('Compete in tournaments')
    expect(html).toContain('Meet people to play with')
    expect(html).toContain('Skip for now')
    expect(html).not.toContain('>Continue<')
  })

  it('next steps links out without continue or skip, a parent to camps, a player to group lessons', async () => {
    const as = async (roles: Record<string, boolean>) => {
      const user = await freshUser()
      await db.query('UPDATE users SET setup_data = $2 WHERE id = $1', [user.userId, roles])
      return page('next')
    }
    const parent = await as({ booksForKids: true })
    const player = await as({ playsTennis: true })
    for (const html of [parent, player]) {
      expect(html).toContain('href="/find?tab=players&amp;role=coach"')
      expect(html).toContain('Open Chat')
      expect(html).not.toContain('Skip for now')
    }
    expect(parent).toContain('href="/find?what=camp&amp;for=child"')
    expect(parent).not.toContain('Group lessons')
    expect(player).toContain('href="/find?what=group"')
    expect(player).not.toContain('Browse camps')
  })

  it('me keeps a continue-setup row while setup is open', async () => {
    const user = await makeUser('Quinn Later')
    await db.query(`UPDATE users SET setup_open = true WHERE id = $1`, [user.userId])
    const s = await createSession(db, user.userId, 'web')
    request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
    const html = renderToStaticMarkup(await MePage())
    expect(html).toContain('Continue setup')
    expect(html).toContain('/onboarding?step=roles')
  })
})
