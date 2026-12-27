import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'
import { createSession } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { connectPayouts, forceBooking, makeProvider, makeSeries, makeUser, moveSessionSoon } from '../helpers/factories'
import { as } from '../helpers/run'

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

const { default: ProfilePage } = await import('@/app/(app)/settings/profile/page')
const { default: MePage } = await import('@/app/(app)/me/page')
const { default: PlayerPage } = await import('@/app/(app)/players/[userId]/page')
const { ProviderView } = await import('@/app/(public)/p/[slug]/provider-view')

beforeEach(resetDb)

async function signIn(userId: string) {
  const s = await createSession(db, userId, 'web')
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
}

async function editProfile(userId: string): Promise<string> {
  await signIn(userId)
  return renderToStaticMarkup((await ProfilePage({ searchParams: Promise.resolve({}) })) as ReactElement)
}

async function me(userId: string): Promise<string> {
  await signIn(userId)
  return renderToStaticMarkup((await MePage()) as ReactElement)
}

async function person(viewerId: string, userId: string): Promise<string> {
  await signIn(viewerId)
  return renderToStaticMarkup((await PlayerPage({ params: Promise.resolve({ userId }) })) as ReactElement)
}

async function coachPage(viewerId: string, slug: string): Promise<string> {
  await signIn(viewerId)
  return renderToStaticMarkup((await ProviderView({ slug, invite: null, from: null })) as ReactElement)
}

async function setLine(ownerId: string, line: string, visible: boolean) {
  await db.query(`INSERT INTO profile_line_visibility (owner_user_id, line, visible, updated_at) VALUES ($1, $2, $3, now())
    ON CONFLICT (owner_user_id, line) DO UPDATE SET visible = $3, updated_at = now()`, [ownerId, line, visible])
}

async function seedMaya() {
  const maya = await makeUser('Maya Chen')
  await as(maya)('account.update', { city: 'Fremont', aboutMe: '3.5 player, always up for doubles.' } as never)
  await db.query(`UPDATE players SET ntrp = 3.5 WHERE id = $1`, [maya.playerId])
  return maya
}

describe('profile switches (115, 297)', () => {
  it('shows the sentence and one switch per set line, switch-only for Following and followers, none for Add', async () => {
    const maya = await seedMaya()
    const html = await editProfile(maya.userId)
    expect(html).toContain('Everyone can see your profile. Turn off what you don’t want to show.')
    for (const key of ['aboutMe', 'city', 'rating', 'followCounts']) expect(html).toContain(`data-log="profile.switch.${key}"`)
    expect(html).toContain('aria-checked="true"')
    expect(html).not.toContain('data-log="profile.switch.family"')
    expect(html).toContain('>Following and followers<')
  })

  it('a parent’s Family line counts the children and starts switched off', async () => {
    const dave = await makeUser('Dave Kim')
    await as(dave)('family.addJunior', { displayName: 'Noah Kim', birthDate: '2016-01-05', guardianConsent: true, level: { tier: 'green_ball' } } as never)
    const html = await editProfile(dave.userId)
    expect(html).toContain('1 child')
    expect(html).toContain('data-log="profile.switch.family"')
    expect(html).toContain('aria-checked="false"')
  })

  it('rating off drops it from Me and a stranger’s profile, but the coach still sees it and Edit profile says so', async () => {
    const maya = await seedMaya()
    const alex = await makeProvider('Alex Rivera')
    const { sessionIds: [sid] } = await makeSeries(alex, { kind: 'private', capacity: 1, methods: [], priceCents: 0 })
    await moveSessionSoon(sid, 26)
    await forceBooking(sid, { playerId: maya.playerId, displayName: 'Maya Chen', userId: maya.userId } as never)
    await setLine(maya.userId, 'rating', false)
    expect(await me(maya.userId)).not.toContain('NTRP 3.5')
    const stranger = await makeUser('Priya Nair')
    expect(await person(stranger.userId, maya.userId)).not.toContain('NTRP 3.5')
    expect(await person(alex.userId, maya.userId)).toContain('NTRP 3.5')
    expect(await editProfile(maya.userId)).toContain('Your coaches still see your rating.')
  })

  it('city off drops the label and the note, and about off drops the intro without an add link', async () => {
    const maya = await seedMaya()
    const stranger = await makeUser('Priya Nair')
    await setLine(maya.userId, 'city', false)
    await setLine(maya.userId, 'aboutMe', false)
    const mine = await me(maya.userId)
    expect(mine).not.toContain('>Fremont<')
    expect(mine).not.toContain('always up for doubles')
    expect(mine).not.toContain('me.addIntro')
    const theirs = await person(stranger.userId, maya.userId)
    expect(theirs).not.toContain('>Fremont<')
    expect(theirs).not.toContain('always up for doubles')
    expect(await editProfile(maya.userId)).toContain('Without a city you aren’t listed under players nearby.')
  })

  it('follow counts off hides the numbers for others but keeps them on Me', async () => {
    const maya = await seedMaya()
    const stranger = await makeUser('Priya Nair')
    await setLine(maya.userId, 'followCounts', false)
    const theirs = await person(stranger.userId, maya.userId)
    expect(theirs).not.toContain('>Following<')
    expect(theirs).not.toContain('>Followers<')
    const mine = await me(maya.userId)
    expect(mine).toContain('>Following<')
    expect(mine).toContain('>Followers<')
  })

  it('family on shows the count without names, and the names stay on your own Me', async () => {
    const dave = await makeUser('Dave Kim')
    await as(dave)('family.addJunior', { displayName: 'Noah Kim', birthDate: '2016-01-05', guardianConsent: true, level: { tier: 'green_ball' } } as never)
    const stranger = await makeUser('Priya Nair')
    expect(await person(stranger.userId, dave.userId)).not.toContain('1 child')
    await setLine(dave.userId, 'family', true)
    const theirs = await person(stranger.userId, dave.userId)
    expect(theirs).toContain('1 child')
    expect(theirs).not.toContain('Noah')
    expect(await me(dave.userId)).toContain('Noah')
  })

  it('each coach switch drops only its own card from the coach page', async () => {
    const alex = await makeProvider('Alex Rivera')
    await connectPayouts(alex)
    await as(alex)('provider.update', { ratePrivateCents: 9000 } as never)
    await as(alex)('courts.save', { name: 'Fremont Tennis Center' } as never)
    await as(alex)('certifications.save', { name: 'USPTA', yearEarned: 2019 } as never)
    await makeSeries(alex, { kind: 'group', title: 'Adult Advanced Group', capacity: 8, priceCents: 4500, methods: ['card'], repeatWeekdays: [6] })
    const [row] = await db.query<{ slug: string }>(`SELECT slug FROM providers WHERE id = $1`, [alex.providerId])
    const stranger = await makeUser('Priya Nair')
    const cases: Array<[string, string]> = [['prices', 'What Alex offers'], ['homeCourts', 'Where Alex teaches'], ['credentials', 'Credentials'], ['openClasses', 'Open classes']]
    for (const [line, gone] of cases) {
      await setLine(alex.userId, line, false)
      const html = await coachPage(stranger.userId, row.slug)
      expect(html, line).not.toContain(gone)
      expect(html).toContain('>Book<')
      expect(html).toContain('>Message<')
      await setLine(alex.userId, line, true)
    }
  })

  it('hiding one class drops it from the profile but keeps the card', async () => {
    const alex = await makeProvider('Alex Rivera')
    await connectPayouts(alex)
    const first = await makeSeries(alex, { kind: 'group', title: 'Adult Advanced Group', capacity: 8, priceCents: 4500, methods: ['card'], repeatWeekdays: [6] })
    const second = await makeSeries(alex, { kind: 'group', title: '3.5 Doubles Clinic', capacity: 4, priceCents: 4000, methods: ['card'], repeatWeekdays: [0] })
    await db.query(`INSERT INTO my_page_hidden_offerings (provider_id, offering_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [alex.providerId, (second.offering as { id: string }).id])
    const [row] = await db.query<{ slug: string }>(`SELECT slug FROM providers WHERE id = $1`, [alex.providerId])
    const stranger = await makeUser('Priya Nair')
    const html = await coachPage(stranger.userId, row.slug)
    expect(html).toContain('Adult Advanced Group')
    expect(html).toContain(`/s/${first.sessionIds[0]}?date=`)
    expect(html).not.toContain(`/s/${second.sessionIds[0]}?date=`)
  })
})

describe('name, username and details (256, 258)', () => {
  it('a taken or reserved username is refused with its reason, and the space never leaves the field', async () => {
    const maya = await seedMaya()
    const alex = await makeProvider('Alex Rivera')
    const [taken] = await db.query<{ username: string }>(`SELECT username FROM users WHERE id = $1`, [alex.userId])
    await expect(as(maya)('account.update', { username: taken.username } as never)).rejects.toThrow(`@${taken.username} is taken. Try another.`)
    await expect(as(maya)('account.update', { username: 'admin' } as never)).rejects.toThrow('That username isn’t available. Try another.')
    const { usernameProblem } = await import('@/lib/profile-fields')
    const { USERNAME_COPY } = await import('@/lib/format')
    expect(usernameProblem('a b')).toBe(USERNAME_COPY.invalid)
    const { readFileSync } = await import('fs')
    expect(readFileSync('src/app/(app)/settings/profile/autosave-text.tsx', 'utf8')).toContain('restoreOnReject: true')
  })

  it('city saves, stays, and may be emptied, with Updated under the field', async () => {
    const maya = await seedMaya()
    await as(maya)('account.update', { city: 'Oakland' } as never)
    const account = await as(maya)('account.get', {} as never) as { city: string | null }
    expect(account.city).toBe('Oakland')
    await as(maya)('account.update', { city: null } as never)
    const cleared = await as(maya)('account.get', {} as never) as { city: string | null }
    expect(cleared.city).toBeNull()
    const { readFileSync } = await import('fs')
    expect(readFileSync('src/app/(app)/settings/profile/autosave-text.tsx', 'utf8')).toContain('savedText={savedWord}')
    expect(await editProfile(maya.userId)).toContain('City')
  })
})
