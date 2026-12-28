import { getClient, joinCoach } from '@/api/sdk.gen'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { webSession } from '../helpers/web'
import { webCookieName } from '@/web/cookies'
import { db } from '../helpers/db'
import { loadActor, type Actor } from '../helpers/factories'
import { seedDemo } from '../helpers/seed'
import { resetDb } from '../helpers/db'
import { inviteCode, makeProvider, makeUser } from '../helpers/factories'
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

const { default: PersonPage } = await import('@/app/(app)/people/[playerId]/page')
const { compactRange, historyKindLabel, paymentWhen, shortDate } = await import('@/app/(app)/people/[playerId]/rows')
const { default: UpcomingPage } = await import('@/app/(app)/people/[playerId]/upcoming/page')
const { default: HistoryPage } = await import('@/app/(app)/people/[playerId]/history/page')
const { default: InvitePrivatePage } = await import('@/app/(app)/people/[playerId]/invite/private/page')
const { default: InviteSendPage } = await import('@/app/(app)/people/[playerId]/invite/send/page')

let alex: Actor

async function pageOf(actor: Actor, component: unknown, playerId: string, query: Record<string, string> = {}): Promise<string> {
  const s = await webSession(actor.userId)
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.cookie}` })
  return renderToStaticMarkup((await (component as (p: unknown) => Promise<unknown>)({ params: Promise.resolve({ playerId }), searchParams: Promise.resolve(query) })) as ReactElement)
}

async function playerIdOf(displayName: string): Promise<string> {
  const [p] = await db.query<{ id: string }>(`SELECT id FROM players WHERE display_name = $1`, [displayName])
  return p.id
}

beforeAll(async () => {
  await resetDb()
  expect(seedDemo()).toBe(true)
  const [u] = await db.query<{ id: string }>(`SELECT id FROM users WHERE phone = $1`, ['+14155550101'])
  alex = await loadActor(u.id)
}, 120_000)

describe('a student’s page', () => {
  it('never reads All paid when the page cannot load', async () => {
    await expect(pageOf(alex, PersonPage, 'ply_missing')).rejects.toThrow()
  })

  it('shows the green header with the name and username, Message and Invite to a session, and no Book or paid line', async () => {
    const html = await pageOf(alex, PersonPage, await playerIdOf('Maya Chen'))
    expect(html).toContain('bg-[linear-gradient(135deg,#24473B,#54786A)]')
    expect(html).toContain('data-ep-page')
    expect(html).toContain('>Maya Chen<')
    expect(html).toContain('@maya')
    expect(html).toContain('>Player<')
    expect(html).toContain('>Fremont<')
    expect(html).toContain('>Connected<')
    expect(html).toContain('>Following<')
    expect(html).toMatch(/>Followers?</)
    expect(html).toContain('>Message<')
    expect(html).toContain('>Invite to a session<')
    expect(html).toContain('bg-white/15')
    expect(html).not.toContain('>Book<')
    expect(html).not.toContain('>Invite to a lesson<')
    expect(html).not.toContain('>Coming up<')
  })

  it('shows Prepaid, Camps and Groups from the client answer', async () => {
    const html = await pageOf(alex, PersonPage, await playerIdOf('Maya Chen'))
    expect(html).toContain('>Prepaid<')
    expect(html).toContain('Private lessons · 60 min')
    expect(html).toContain('10 of 10 left')
    expect(html).toContain('Camps and tournaments')
    expect(html).toContain('Fremont Open · Open doubles')
    expect(html).toContain('>Groups<')
    expect(html).toContain('3.5 Doubles Clinic')
    expect(html).toContain('/offerings/off_')
  })

  it('shows Progress with the levels line and Edit, and Payments with the open rows', async () => {
    const maya = await playerIdOf('Maya Chen')
    const client = await as(alex)(getClient, { path: { playerId: maya } })
    const owed = client.notPaid!.rows.find((r) => r.title === 'Private lesson')!
    const html = await pageOf(alex, PersonPage, maya)
    expect(html).toContain('>Progress<')
    expect(html).toContain('Levels show here after the first lesson.')
    expect(html).toContain('>Edit<')
    expect(html).toContain('>Payments<')
    expect(html).toContain('>Private lesson<')
    expect(html).toContain(`${paymentWhen(owed.whenText)} · Not paid`)
    expect(html).not.toContain('4:00 PM')
    expect(html).toContain('$90')
    expect(html).toContain('Mark paid')
    expect(html).not.toContain('>All paid.<')
  })

  it('lists Upcoming and History with See all into the full lists', async () => {
    const maya = await playerIdOf('Maya Chen')
    const client = await as(alex)(getClient, { path: { playerId: maya } })
    const clinic = client.lessons.find((r) => r.title === '3.5 Doubles Clinic')!
    const [lastDone] = client.history
    const [{ startsAt }] = await db.query<{ startsAt: string }>(`SELECT starts_at AS "startsAt" FROM sessions WHERE id = $1`, [lastDone.sessionId])
    const year = (at: Date | string) => new Date(at).toLocaleDateString('en-US', { timeZone: 'America/Los_Angeles', year: 'numeric' })
    const lastDay = `${shortDate(lastDone.dateText)}${year(startsAt) === year(new Date()) ? '' : `, ${year(startsAt)}`}`
    const html = await pageOf(alex, PersonPage, maya)
    expect(html).toContain('>Upcoming<')
    expect(html).not.toContain('>Coming up<')
    expect(html).toContain(compactRange(clinic.whenText))
    expect(html).not.toContain('6:30 PM – 8:00 PM')
    expect(html).toContain('>History<')
    expect(html).toContain(`>${lastDay} · ${historyKindLabel(lastDone.kind)}<`)
    expect(html).not.toContain('>Came<')
    expect(html).toContain('Only you can see these.')
    expect(html).toContain(`/people/${maya}/upcoming`)
    expect(html).not.toContain(`/people/${maya}/history`)
    const upcoming = await pageOf(alex, UpcomingPage, maya)
    expect(upcoming).toContain('>Upcoming<')
    expect(upcoming).toContain('>Maya Chen<')
    const history = await pageOf(alex, HistoryPage, maya)
    expect(history).toContain('>Lesson history<')
  })

  it('a child header reads Age, rating and Parent with no username', async () => {
    const html = await pageOf(alex, PersonPage, await playerIdOf('Leo Kim'))
    expect(html).toContain('>Leo Kim<')
    expect(html).toContain('Age ')
    expect(html).toContain('Parent: Dave Kim')
    expect(html).not.toContain('@dave')
  })

  it('a junior and an adult both invite straight to a session', async () => {
    const leo = await pageOf(alex, PersonPage, await playerIdOf('Leo Kim'))
    expect(leo).toContain('data-log="chat.inviteTo"')
    expect(leo).not.toContain('data-log="people.inviteWho"')
    const maya = await pageOf(alex, PersonPage, await playerIdOf('Maya Chen'))
    expect(maya).toContain('data-log="chat.inviteTo"')
    expect(maya).not.toContain('data-log="people.inviteWho"')
  })

  it('a paid hitter with nobody booked reads No sessions yet and Nothing coming up', async () => {
    const hitter = await makeProvider('Sam Lee', { coaching: false, hitting: true })
    const person = await makeUser('Ken Ito')
    await as(person)(joinCoach, { body: { code: await inviteCode(hitter) } })
    const html = await pageOf(hitter, PersonPage, person.playerId)
    expect(html).toContain('>Ken Ito<')
    expect(html).toContain('No sessions yet.')
    expect(html).toContain('Nothing coming up.')
    expect(html).toContain('>Payments<')
    expect(html).toContain('All paid.')
    expect(html).not.toContain('No lessons yet.')
    expect(html).not.toMatch(/lesson/i)
    const history = await pageOf(hitter, HistoryPage, person.playerId)
    expect(history).toContain('>Session history<')
    expect(history).not.toContain('>Lesson history<')
  })

  it('links the parent label to the parent page and shows no siblings list', async () => {
    const html = await pageOf(alex, PersonPage, await playerIdOf('Leo Kim'))
    expect(html).toContain('/players/usr_')
    expect(html).toContain('Parent: Dave Kim')
    expect(html).not.toContain('>Mia Kim<')
  })

  it('paints kind chips on sessions and camps, and offers Add to a group when connected', async () => {
    const maya = await playerIdOf('Maya Chen')
    const html = await pageOf(alex, PersonPage, maya)
    expect(html).toContain('bg-[#F0EAFA]')
    expect(html).toContain('bg-[#F7E8F6]')
    expect(html).toContain('+ Add to a group')
  })

  it('lists camps and tournaments in Groups after the classes, opening the camp', async () => {
    const html = await pageOf(alex, PersonPage, await playerIdOf('Leo Kim'))
    const groups = html.split('>Groups<')[1]
    expect(groups).toContain('Junior Development (10–14)')
    expect(groups).toContain('Junior Camp')
    expect(groups).toContain('Fremont Open')
    expect(groups).not.toContain('Whole week')
    expect(groups).not.toContain('Boys 14U singles')
    expect(groups.indexOf('Junior Development (10–14)')).toBeLessThan(groups.indexOf('Junior Camp'))
    expect(groups.indexOf('Junior Camp')).toBeLessThan(groups.indexOf('Fremont Open'))
    expect(groups).toContain('/events/evt_')
  })

  it('hides Invite and Add while the family is blocked, keeps Message, restores both after', async () => {
    const [dave] = await db.query<{ id: string }>(`SELECT id FROM users WHERE phone = $1`, ['+14155550105'])
    const leo = await playerIdOf('Leo Kim')
    await db.query(`INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [alex.userId, dave.id])
    const blocked = await pageOf(alex, PersonPage, leo)
    expect(blocked).not.toContain('Invite to a session')
    expect(blocked).not.toContain('+ Add to a group')
    expect(blocked).toContain('>Message<')
    expect(blocked).toContain('>Upcoming<')
    expect(blocked).not.toContain('<section aria-label="Progress"')
    await db.query(`DELETE FROM user_blocks WHERE blocker_user_id = $1 AND blocked_user_id = $2`, [alex.userId, dave.id])
    const back = await pageOf(alex, PersonPage, leo)
    expect(back).toContain('<section aria-label="Progress"')
    expect(back).toContain('Invite to a session')
    expect(back).toContain('+ Add to a group')
  })

  it('hides Invite and Add on an adult page after a block, keeps Message, lessons and payments', async () => {
    const [mayaUser] = await db.query<{ id: string }>(`SELECT id FROM users WHERE phone = $1`, ['+14155550103'])
    const maya = await playerIdOf('Maya Chen')
    await db.query(`INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [alex.userId, mayaUser.id])
    const blocked = await pageOf(alex, PersonPage, maya)
    expect(blocked).toContain('>Message<')
    expect(blocked).not.toContain('Invite to a session')
    expect(blocked).not.toContain('+ Add to a group')
    expect(blocked).toContain('>Upcoming<')
    expect(blocked).toContain('>Payments<')
    expect(blocked).toContain('Mark paid')
    await db.query(`DELETE FROM user_blocks WHERE blocker_user_id = $1 AND blocked_user_id = $2`, [alex.userId, mayaUser.id])
    const back = await pageOf(alex, PersonPage, maya)
    expect(back).toContain('>Message<')
    expect(back).toContain('Invite to a session')
  })

  it('shows the private invite list, or the empty line when the coach has no open times', async () => {
    const html = await pageOf(alex, InvitePrivatePage, await playerIdOf('Maya Chen'))
    expect(html).toContain('Back')
    expect(html.includes('No open times this day.') || html.includes('Availability')).toBe(true)
  })

  it('shows the Send invite page with For, When, Length, Price, Court and who decides', async () => {
    const html = await pageOf(alex, InviteSendPage, await playerIdOf('Leo Kim'), {
      starts: '2026-12-04T18:00:00-08:00', ends: '2026-12-04T19:00:00-08:00', price: '4500', courtId: 'court_1', court: 'Fremont Tennis Center',
    })
    expect(html).toContain('>Send invite<')
    expect(html).toContain('Leo Kim · Dave Kim')
    expect(html).toContain('60 min')
    expect(html).toContain('$45')
    expect(html).toContain('Fremont Tennis Center')
    expect(html).toContain('Dave Kim can accept or decline the invitation.')
  })
})
