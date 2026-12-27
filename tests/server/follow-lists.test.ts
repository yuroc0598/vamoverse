import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'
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
vi.mock('next/image', () => ({ default: () => null }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  notFound: () => { throw new Error('NEXT_NOT_FOUND') },
  redirect: (to: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { target: to }) },
}))

const { default: FollowingPage } = await import('@/app/(app)/me/following/page')
const { default: FollowersPage } = await import('@/app/(app)/me/followers/page')
const { default: ConnectedPage } = await import('@/app/(app)/me/connected/page')
const { MeHeader } = await import('@/app/(app)/me/me-header')

beforeEach(resetDb)

async function signIn(userId: string) {
  const s = await createSession(db, userId, 'web')
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
}
async function render(userId: string, component: unknown, props: Record<string, unknown> = {}): Promise<string> {
  await signIn(userId)
  return renderToStaticMarkup((await (component as (p: unknown) => Promise<unknown>)({ searchParams: Promise.resolve({}), ...props })) as ReactElement)
}
async function follow(followerId: string, followedId: string) {
  await db.query(`INSERT INTO follows(follower_user_id, followed_user_id, source) VALUES ($1, $2, 'tap') ON CONFLICT DO NOTHING`, [followerId, followedId])
}
async function connect(a: string, b: string) {
  await db.query(`INSERT INTO connections(user_a, user_b, source) VALUES (LEAST($1, $2), GREATEST($1, $2), 'follow') ON CONFLICT DO NOTHING`, [a, b])
}

describe('Following', () => {
  it('lists who the viewer follows by name, with Following or Connected pills that open the person', async () => {
    const alex = await makeUser('Alex Rivera')
    const zoe = await makeUser('Zoe Adams')
    const maya = await makeUser('Maya Chen')
    await follow(alex.userId, zoe.userId)
    await follow(alex.userId, maya.userId)
    await follow(maya.userId, alex.userId)
    await connect(alex.userId, maya.userId)
    const html = await render(alex.userId, FollowingPage)
    expect(html.indexOf('Maya Chen')).toBeLessThan(html.indexOf('Zoe Adams'))
    expect(html).toContain('>Following<')
    expect(html).toContain('>Connected<')
    expect(html).toContain(`/players/${maya.userId}?from=%2Fme%2Ffollowing`)
    expect(html).toContain('data-log="follow.tab.following"')
    expect(html).toContain('>Following 2<')
    expect(html).toContain('bg-[#4F7463]')
    expect(html).toContain('bg-[#ECEEED]')
    expect(html).not.toContain('follow-search')
  })

  it('filters by name, says No matches, and names the empty list', async () => {
    const alex = await makeUser('Alex Rivera')
    for (let i = 0; i < 11; i++) {
      const fan = await makeUser(`Fan Person${i}`)
      await follow(alex.userId, fan.userId)
    }
    const maya = await makeUser('Maya Chen')
    await follow(alex.userId, maya.userId)
    const filtered = await render(alex.userId, FollowingPage, { searchParams: Promise.resolve({ q: 'maya' }) })
    expect(filtered).toContain('follow-search')
    expect(filtered).toContain('Maya Chen')
    expect(filtered).not.toContain('Fan Person0')
    const missed = await render(alex.userId, FollowingPage, { searchParams: Promise.resolve({ q: 'zoe' }) })
    expect(missed).toContain('No matches.')
    const empty = await render(maya.userId, FollowingPage)
    expect(empty).toContain('Not following anyone yet.')
    expect(empty).not.toContain('follow-search')
  })

  it('adds the @username only while two people share a name', async () => {
    const alex = await makeUser('Alex Rivera')
    const sam1 = await makeUser('Sam Lee')
    const sam2 = await makeUser('Sam Lee')
    const maya = await makeUser('Maya Chen')
    await follow(alex.userId, sam1.userId)
    await follow(alex.userId, sam2.userId)
    await follow(alex.userId, maya.userId)
    const html = await render(alex.userId, FollowingPage)
    expect(html).toContain('>Sam Lee<')
    expect(html).toMatch(/Player · [^<]*@samlee\d*/)
    expect(html).not.toContain('Sam Lee (@')
    expect(html).not.toContain('Maya Chen (@')
    expect(html.match(/@samlee\d*/g)).toHaveLength(2)
  })
})

describe('Followers', () => {
  it('puts who the viewer can follow back on top, then by name, with Follow back or Connected pills', async () => {
    const alex = await makeUser('Alex Rivera')
    const zed = await makeUser('Zed Cole')
    const amy = await makeUser('Amy Pond')
    await follow(zed.userId, alex.userId)
    await follow(amy.userId, alex.userId)
    await follow(alex.userId, zed.userId)
    await connect(alex.userId, zed.userId)
    const html = await render(alex.userId, FollowersPage)
    expect(html.indexOf('Amy Pond')).toBeLessThan(html.indexOf('Zed Cole'))
    expect(html).toContain('>Follow back<')
    expect(html).toContain('>Connected<')
    expect(html).toContain('aria-label="New"')
  })

  it('marks new followers until they are seen, and names the empty list', async () => {
    const alex = await makeUser('Alex Rivera')
    const maya = await makeUser('Maya Chen')
    await follow(maya.userId, alex.userId)
    const html = await render(alex.userId, FollowersPage)
    expect(html).toContain('aria-label="New"')
    const [row] = await db.query<{ seen: string | null }>(`SELECT followers_seen_at AS seen FROM users WHERE id = $1`, [alex.userId])
    expect(row.seen).not.toBeNull()
    const empty = await render(maya.userId, FollowersPage)
    expect(empty).toContain('No followers yet.')
  })

  it('puts a new follower on top of seen ones, whatever the name', async () => {
    const alex = await makeUser('Alex Rivera')
    const jordan = await makeUser('Jordan Park')
    const priya = await makeUser('Priya Nair')
    await follow(jordan.userId, alex.userId)
    await render(alex.userId, FollowersPage)
    await follow(priya.userId, alex.userId)
    const html = await render(alex.userId, FollowersPage)
    expect(html.indexOf('Priya Nair')).toBeLessThan(html.indexOf('Jordan Park'))
  })
})

describe('Connected', () => {
  it('lists only mutual follows with Connected pills, and names the empty list', async () => {
    const alex = await makeUser('Alex Rivera')
    const maya = await makeUser('Maya Chen')
    const zoe = await makeUser('Zoe Adams')
    await follow(alex.userId, maya.userId)
    await follow(maya.userId, alex.userId)
    await connect(alex.userId, maya.userId)
    await follow(alex.userId, zoe.userId)
    const html = await render(alex.userId, ConnectedPage)
    expect(html).toContain('Maya Chen')
    expect(html).not.toContain('Zoe Adams')
    expect(html).toContain('>Connected<')
    expect(html).toContain('You follow each other.')
    const empty = await render(zoe.userId, ConnectedPage)
    expect(empty).toContain('No connections yet.')
  })
})

describe('Me counts open the lists', () => {
  it('links Following, Followers and Connected to their list with a 44px tap area', () => {
    const html = renderToStaticMarkup(createElement(MeHeader, {
      name: 'Alex Rivera', username: 'alexrivera', photoUrl: null, intro: null, addIntroHref: '/x', labels: [], tiles: [],
      counts: { following: 1, followers: 2, connected: 1, newFollowers: 0 },
    }))
    expect(html).toContain('href="/me/following"')
    expect(html).toContain('href="/me/followers"')
    expect(html).toContain('href="/me/connected"')
    expect(html).toContain('min-h-11')
  })
})
