import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'
import { createSession } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider, makeUser } from '../helpers/factories'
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

const { default: SettingsPage } = await import('@/app/(app)/settings/page')
const { default: ProfilePage } = await import('@/app/(app)/settings/profile/page')
const { default: PrivacyPage } = await import('@/app/(app)/settings/privacy/page')
const { default: FindYouPage } = await import('@/app/(app)/settings/privacy/find/page')

beforeEach(resetDb)

async function html(userId: string, page: typeof SettingsPage | typeof ProfilePage | typeof PrivacyPage | typeof FindYouPage = SettingsPage): Promise<string> {
  const s = await createSession(db, userId, 'web')
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
  if (page === ProfilePage) return renderToStaticMarkup((await ProfilePage({ searchParams: Promise.resolve({}) })) as ReactElement)
  return renderToStaticMarkup((await (page as typeof SettingsPage)()) as ReactElement)
}

describe('the Family line on Profile opens Parental controls', () => {
  it('a coach and a player with no children reach Parental controls from Profile, and Settings itself lists no Add screen', async () => {
    const coach = await makeProvider('Alex Rivera')
    const player = await makeUser('Maya Chen')
    for (const who of [coach, player]) {
      const settings = await html(who.userId)
      expect(settings).not.toContain('/settings/family#add')
      expect(settings).not.toContain('/settings/family?from=profile')
      const profile = await html(who.userId, ProfilePage)
      expect(profile).toContain('data-log="profile.family"')
      expect(profile).toContain('href="/settings/family"')
      expect(profile).toContain('>Family<')
      expect(profile).not.toContain('href="/settings/family?from=profile#add"')
      expect(profile).not.toContain('>Add your child<')
    }
  })

  it('an adult who has not confirmed adulthood still sees the Family line, and no Add screen link anywhere', async () => {
    const player = await makeUser('Maya Chen')
    expect(await html(player.userId, ProfilePage)).toContain('>Family<')
    await db.query(`UPDATE users SET adult_confirmed_at = NULL WHERE id = $1`, [player.userId])
    const profile = await html(player.userId, ProfilePage)
    expect(profile).toContain('>Family<')
    expect(profile).toContain('href="/settings/family"')
    expect(profile).not.toContain('/settings/family#add')
    expect(profile).not.toContain('/settings/family?from=profile')
    expect(profile).not.toContain('Add your child')
  })

  it('a parent with a child sees no Add your child link in Settings or Profile', async () => {
    const dave = await makeUser('Dave Kim')
    await as(dave)('family.addJunior', { displayName: 'Noah Kim', birthDate: `${new Date().getUTCFullYear() - 10}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } } as never)
    for (const page of [await html(dave.userId), await html(dave.userId, ProfilePage)]) {
      expect(page).not.toContain('/settings/family#add')
      expect(page).not.toContain('/settings/family?from=profile')
    }
  })

  it('shows Who can find you with its value linking to the chooser page, plus the group-name and per-detail switches', async () => {
    const coach = await makeProvider('Alex Rivera')
    const page = await html(coach.userId, PrivacyPage)
    expect(page).toContain('Who can find you')
    expect(page).toContain('href="/settings/privacy/find"')
    expect(page).toContain('>Everyone</span>')
    expect(page).toContain('Show your name and photo in new groups')
    expect(page).toContain('When off, other members see a random nickname like Calm Otter')
    expect(page).toContain('How people can find you')
    for (const label of ['Phone number', 'Name', 'Username', 'Email']) expect(page, label).toContain(`>${label}<`)
    expect(page).toContain('When a switch is off, searching for that detail won’t find you')
  })

  it('offers Everyone, Connections and No one with the picked line, plus the Find line for a coach', async () => {
    const coach = await makeProvider('Alex Rivera')
    const player = await makeUser('Maya Chen')
    const coachPage = await html(coach.userId, FindYouPage)
    expect(coachPage).toContain('Who can find you')
    for (const choice of ['Everyone', 'Connections', 'No one']) expect(coachPage, choice).toContain(`>${choice}<`)
    expect(coachPage).toContain('Anyone on Vamoverse can find you.')
    expect(coachPage).not.toContain('Lessons and classes you offer stay in Find.')
    await db.query(`UPDATE users SET find_visibility = 'connections' WHERE id = $1`, [coach.userId])
    expect(await html(coach.userId, FindYouPage)).toContain('Only people you’re connected with can find you. Lessons and classes you offer stay in Find.')
    const playerPage = await html(player.userId, FindYouPage)
    expect(playerPage).not.toContain('Lessons and classes you offer stay in Find.')
  })
})
