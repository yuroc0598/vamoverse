import { beforeAll, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'
import { createSession } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { loadActor, type Actor } from '@/server/modules/users/accounts'
import { db } from '@/server/db'
import { seed } from '../../scripts/seed-data'
import { resetDb } from '../helpers/db'
import { as } from '../helpers/run'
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

const { default: PlayerPage } = await import('@/app/(app)/players/[userId]/page')

const byPhone = async (phone: string): Promise<Actor> => {
  const [u] = await db.query<{ id: string }>(`SELECT id FROM users WHERE phone = $1`, [phone])
  return (await loadActor(db, u.id))!
}

let maya: Actor, sarah: Actor, alex: Actor, dave: Actor, ken: Actor

async function open(viewer: Actor | null, userId: string): Promise<string> {
  if (viewer) {
    const s = await createSession(db, viewer.userId, 'web')
    request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
  } else request.headers = new Headers({ host: 'localhost:3000' })
  return renderToStaticMarkup((await PlayerPage({ params: Promise.resolve({ userId }) })) as ReactElement)
}

const code = async (promise: Promise<unknown>) => promise.then(() => 'ok', (e: { digest?: string; message?: string }) => e.digest ?? e.message ?? 'error')

beforeAll(async () => {
  await resetDb()
  expect(await seed()).toBe(true)
  ;[maya, sarah, alex, dave, ken] = await Promise.all(['+14155550103', '+14155550104', '+14155550101', '+14155550105', '+14155550107'].map(byPhone))
}, 120_000)

describe('the adult profile page', () => {
  it('shows the green header with the name, @username, two numbers, the intro, labels, Follow and Message', async () => {
    const found = (await as(maya)('players.search', { query: 'Sarah', adultOnly: true })).results.find((r) => r.name === 'Sarah Patel')!
    expect(found.target).toEqual({ kind: 'adult', slug: null, userId: sarah.userId, href: `/players/${sarah.userId}` })
    const html = await open(maya, sarah.userId)
    expect(html).toContain('Sarah Patel')
    expect(html).toContain('@sarahpatel')
    expect(html).toContain('linear-gradient(135deg,#24473B,#54786A)')
    expect(html).toContain('>Following<')
    expect(html).toContain('>Followers<')
    expect(html).not.toContain('>Connected<')
    expect(html).toContain('>Follow<')
    expect(html).toContain('>Message<')
    expect(html).toContain('data-log="person.photo"')
    expect(html).toContain('href="/find"')
    expect(html).toContain('Player')
  })

  it('never carries a contact or a booking action, and names a child only to the coach who teaches them', async () => {
    const html = await open(maya, sarah.userId)
    for (const bad of ['ply_', 'playerId', 'tel:', 'mailto:', 'Add<', 'Book<', 'Invite<']) expect(html).not.toContain(bad)
    expect(await code(open(maya, dave.userId))).toBe('ok')
    const parentView = await open(maya, dave.userId)
    expect(parentView).toContain('Dave Kim')
    for (const bad of ['ply_', 'playerId', 'tel:', 'mailto:'] as const) expect(parentView).not.toContain(bad)
    const coachView = await open(alex, dave.userId)
    expect(coachView).toContain('Dave Kim')
    expect(coachView).toContain('>Children<')
    for (const kid of ['Leo', 'Mia']) expect(coachView).toContain(kid)
    expect(coachView).toContain('data-log="person.child"')
  })

  it('says Follow back, Following or Connected for the state, and shows only Follow after a block', async () => {
    const sam = await makeUser('Sam Cole')
    const stranger = await makeUser('Zed Fox')
    const button = (html: string): string | undefined => /<button[^>]*data-log="person\.follow"[^>]*>([^<]*)</.exec(html)?.[1]
    const message = (html: string): string | undefined => /<button[^>]*data-log="person\.message"[^>]*class="([^"]*)"/.exec(html)?.[1]
    expect(button(await open(maya, stranger.userId))).toBe('Follow')
    await db.query(`INSERT INTO follows(follower_user_id, followed_user_id, source) VALUES ($1, $2, 'tap')`, [sam.userId, maya.userId])
    expect(button(await open(maya, sam.userId))).toBe('Follow back')
    await db.query(`INSERT INTO follows(follower_user_id, followed_user_id, source) VALUES ($1, $2, 'tap')`, [maya.userId, stranger.userId])
    const following = await open(maya, stranger.userId)
    expect(button(following)).toBe('Following')
    expect(message(following)).toContain('bg-white ')
    expect(message(following)).not.toContain('bg-white/15')
    expect(following).toContain('bg-white/15')
    await db.query(`INSERT INTO follows(follower_user_id, followed_user_id, source) VALUES ($1, $2, 'tap')`, [maya.userId, sam.userId])
    await db.query(`INSERT INTO connections(user_a, user_b, source) VALUES (LEAST($1, $2), GREATEST($1, $2), 'follow')`, [maya.userId, sam.userId])
    expect(button(await open(maya, sam.userId))).toBe('Connected')
    await db.query(`INSERT INTO user_blocks(blocker_user_id, blocked_user_id) VALUES ($1, $2)`, [maya.userId, stranger.userId])
    await db.query(`DELETE FROM follows WHERE (follower_user_id = $1 AND followed_user_id = $2) OR (follower_user_id = $2 AND followed_user_id = $1)`, [maya.userId, stranger.userId])
    const blocked = await open(maya, stranger.userId)
    expect(blocked).toContain('Zed Fox')
    expect(button(blocked)).toBe('Follow')
    expect(blocked).not.toContain('person.message')
    await db.query(`DELETE FROM user_blocks WHERE blocker_user_id = $1`, [maya.userId])
  })

  it('sends the back arrow to the page the viewer came from', async () => {
    const s = await createSession(db, maya.userId, 'web')
    request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
    const html = renderToStaticMarkup((await PlayerPage({ params: Promise.resolve({ userId: sarah.userId }), searchParams: Promise.resolve({ from: '/me/followers' }) })) as ReactElement)
    expect(html).toContain('href="/me/followers"')
  })

  it('a provider’s id sends you to their page, and a stranger id or a guest is not found or sent to sign in', async () => {
    expect(await code(open(maya, alex.userId))).toContain('/p/alex-rivera')
    expect(await code(open(maya, 'usr_does_not_exist'))).toBe('NEXT_HTTP_ERROR_FALLBACK;404')
    expect(await code(open(null, sarah.userId))).toMatch(/NEXT_REDIRECT.*login/)
  })

  it('shows no Children block for an adult without children, even with an invite row', async () => {
    const stranger = await makeUser('Noa Hale')
    const html = await open(alex, stranger.userId)
    expect(html).toContain('Noa Hale')
    expect(html).not.toContain('>Children<')
    expect(html).not.toContain('person.child')
  })

  it('shows a coach Message and Invite to a session on a parent’s page', async () => {    const { forceBooking } = await import('../helpers/factories')
    const juniors = await as(dave)('family.list', {}) as Array<{ id: string; displayName: string; guardianUserId: string | null }>
    let junior = juniors.find((p) => p.guardianUserId && p.displayName.startsWith('Noah'))
    if (!junior) {
      await as(dave)('family.addJunior', { displayName: 'Noah Kim', birthDate: '2016-01-05', guardianConsent: true, level: { tier: 'green_ball' } } as never)
      junior = (await as(dave)('family.list', {}) as Array<{ id: string; displayName: string; guardianUserId: string | null }>).find((p) => p.guardianUserId && p.displayName.startsWith('Noah'))!
    }
    const [session] = await db.query<{ id: string }>(`SELECT s.id FROM sessions s WHERE s.provider_id = $1 ORDER BY s.starts_at LIMIT 1`, [(alex as unknown as { providerId: string }).providerId])
    await forceBooking(session.id, { playerId: junior.id, displayName: 'Noah Kim', userId: dave.userId } as never)
    const html = await open(alex, dave.userId)
    expect(html).toContain('>Message<')
    expect(html).toContain('>Invite to a session<')
    expect(html).toContain('data-log="people.inviteWho"')
    expect(html).toMatch(/bg-white\/15[^>]*>Invite to a session</)
    expect(html).not.toContain('person.follow')
    expect(html).toContain('>Children<')
    expect(html).toContain('>Noah<')
    expect(html).toContain('data-log="person.child"')
    expect(html).toContain(`/people/${junior.id}`)
  })

  it('your own page shows your profile with no Follow, Message or Block', async () => {
    const html = await open(maya, maya.userId)
    expect(html).toContain('Maya Chen')
    expect(html).toContain('>Follower<')
    expect(html).not.toContain('person.follow')
    expect(html).not.toContain('person.message')
    expect(html).not.toContain('person.photo')
    expect(html).not.toContain('>Block<')
  })

  it('a child is never reachable, and a person who hid from Find still opens by ID but stays out of search', async () => {
    const kenKid = (await as(ken)('family.list', {})).find((p) => p.guardianUserId)!
    expect(await code(open(maya, kenKid.id))).toBe('NEXT_HTTP_ERROR_FALLBACK;404')
    const stranger = await makeUser('Zed Stone')
    await db.query(`UPDATE users SET find_visibility = 'none', name_searchable = 'none', find_by_username = 'none' WHERE id = $1`, [sarah.userId])
    expect(await code(open(maya, sarah.userId))).toBe('ok')
    const hidden = await as(stranger)('players.search', { query: 'Sarah', adultOnly: true })
    expect(hidden.results.find((r) => r.name === 'Sarah Patel')).toBeUndefined()
    await db.query(`UPDATE users SET find_visibility = 'everyone', name_searchable = 'everyone', find_by_username = 'everyone' WHERE id = $1`, [sarah.userId])
    expect(await code(open(maya, sarah.userId))).toBe('ok')
    const found = await as(stranger)('players.search', { query: 'Sarah', adultOnly: true })
    expect(found.results.find((r) => r.name === 'Sarah Patel')).toBeDefined()
  })
})

describe('the coach redirect to a student page', () => {
  const mayaPlayer = async (): Promise<string> => {
    const [p] = await db.query<{ id: string }>(`SELECT id FROM players WHERE user_id = $1 AND guardian_user_id IS NULL`, [maya.userId])
    return p.id
  }
  const openFrom = async (viewer: Actor, userId: string, from?: string): Promise<string> => {
    const s = await createSession(db, viewer.userId, 'web')
    request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
    return renderToStaticMarkup((await PlayerPage({ params: Promise.resolve({ userId }), searchParams: Promise.resolve({ from }) })) as ReactElement)
  }

  it('a current student goes to /people/<playerId>, with from handed on or /find', async () => {
    const playerId = await mayaPlayer()
    expect(await code(open(alex, maya.userId))).toBe(`NEXT_REDIRECT;replace;/people/${playerId}?from=%2Ffind;307;`)
    expect(await code(openFrom(alex, maya.userId, '/find?tab=players&q=may'))).toBe(`NEXT_REDIRECT;replace;/people/${playerId}?from=%2Ffind%3Ftab%3Dplayers%26q%3Dmay;307;`)
  })

  it('a former student and a blocked one stay on the page', async () => {
    const playerId = await mayaPlayer()
    const [alexProvider] = await db.query<{ id: string }>(`SELECT id FROM providers WHERE user_id = $1`, [alex.userId])
    await db.query(`UPDATE clients SET status = 'archived' WHERE provider_id = $1 AND player_id = $2`, [alexProvider.id, playerId])
    expect(await code(open(alex, maya.userId))).toBe('ok')
    await db.query(`UPDATE clients SET status = 'active' WHERE provider_id = $1 AND player_id = $2`, [alexProvider.id, playerId])
    await db.query(`INSERT INTO user_blocks(blocker_user_id, blocked_user_id) VALUES ($1, $2)`, [alex.userId, maya.userId])
    expect(await code(open(alex, maya.userId))).toBe('ok')
    await db.query(`DELETE FROM user_blocks WHERE blocker_user_id = $1 AND blocked_user_id = $2`, [alex.userId, maya.userId])
    expect(await code(open(alex, maya.userId))).toContain(`/people/${playerId}`)
  })

  it('a grown-up whose only student is their child stays on the grown-up page', async () => {
    expect(await code(open(alex, dave.userId))).toBe('ok')
  })

  it('your own page and a non-coach viewer stay where they are', async () => {
    expect(await code(open(maya, maya.userId))).toBe('ok')
    expect(await code(open(dave, maya.userId))).toBe('ok')
  })
})

describe('source pins for the profile route', () => {
  it('the page is dynamic, reads getPerson plus invite targets for the invite row, and is registered as a Web page', async () => {
    const { readFileSync } = await import('fs')
    const page = readFileSync('src/app/(app)/players/[userId]/page.tsx', 'utf8')
    expect(page).toContain("dynamic = 'force-dynamic'")
    expect(page).toContain('ask(getPerson, { path: { userId } })')
    expect(page).toContain('inviteTargets')
    expect(page).not.toMatch(/connections\.|messages\.|can\./)
    expect(readFileSync('src/lib/app-routes.ts', 'utf8')).toContain("'/players/:userId'")
  })
})
