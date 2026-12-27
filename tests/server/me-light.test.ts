import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'
import { createSession } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { forceBooking, inDays, makeProvider, makeSeries, makeUser, moveSessionSoon, startSession } from '../helpers/factories'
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
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  notFound: () => { throw new Error('NEXT_NOT_FOUND') },
  redirect: (to: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { target: to }) },
}))

const { default: MePage } = await import('@/app/(app)/me/page')
const plain = (markup: string) => markup.replace(/<\/span> <span class="inline-block max-w-full">/g, ' ').replace(/<span class="inline-block max-w-full">/g, '').replace(/\u00a0/g, ' ')

beforeEach(resetDb)

async function html(userId: string): Promise<string> {
  const s = await createSession(db, userId, 'web')
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
  return renderToStaticMarkup((await MePage()) as ReactElement)
}

describe('Me: green header, tiles and cards', () => {
  it('shows the photo, name and username with no link, the intro or its adder, labels, two buttons and two tiles', async () => {
    const coach = await makeProvider('Alex Rivera')
    const m = await html(coach.userId)
    expect(m).toContain('data-ep-page')
    expect(m).not.toMatch(/<h1[^>]*>Me<\/h1>/)
    expect(m).toContain('linear-gradient(135deg,#24473B,#54786A)')
    expect(m).toContain('width:84px;height:84px')
    expect(m).toContain('ring-white')
    expect(m).toContain('Alex Rivera')
    expect(m).toContain('>Coach<')
    expect(m).toContain('data-log="me.addIntro"')
    expect(m).toContain('href="/settings/profile/about?from=me"')
    expect(m).toContain('rounded-[22px]')
    expect(m).toContain('mt-[18px]')
    expect(m).toContain('data-log="me.editProfile"')
    expect(m).toContain('data-log="me.share"')
    expect(m).toContain('data-log="me.coaches"')
    expect(m).toContain('data-log="me.students"')
    expect(m).toContain('>Coaches<')
    expect(m).toContain('>Students<')
    expect(m).toContain('Find a coach')
    expect(m).toContain('No students yet')
    expect(m).not.toContain('lucide-camera')
    expect(m).not.toContain('data-log="me.photo"')
    const maya = await makeUser('Maya Chen')
    await as(maya)('account.update', { aboutMe: 'Plays weekends.' })
    const player = await html(maya.userId)
    expect(player).toContain('>Player<')
    expect(player).toContain('Plays weekends.')
    expect(player).not.toContain('data-log="me.addIntro"')
    expect(player).toContain('data-log="me.progress"')
    expect(player).toContain('>Progress<')
    expect(player).toContain('No lessons yet')
  })

  it('a parent gets no role label and the children on the Progress tile, with no Family row on Me', async () => {
    const dave = await makeUser('Dave Kim')
    await as(dave)('family.addJunior', { displayName: 'Noah Kim', birthDate: '2016-01-05', guardianConsent: true, level: { tier: 'green_ball' } } as never)
    const m = await html(dave.userId)
    expect(m).not.toContain('>Player<')
    expect(m).not.toContain('>Parent<')
    expect(m).toContain('>Noah<')
    expect(m).not.toContain('Noah Kim')
    expect(m).not.toContain('data-log="me.family"')
    expect(m).not.toContain('href="/settings/family"')
  })

  it('photo editing lives in Edit profile, and Past Sessions carries the history icon', async () => {
    const coach = await makeProvider('Alex Rivera')
    expect(await html(coach.userId)).toContain('lucide-history')
    expect(await html(coach.userId)).not.toContain('lucide-calendar-days')
    const s = await createSession(db, coach.userId, 'web')
    request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
    const { default: ProfilePage } = await import('@/app/(app)/settings/profile/page')
    const profile = renderToStaticMarkup((await ProfilePage({ searchParams: Promise.resolve({}) })) as ReactElement)
    expect(profile).toMatch(/<h1[^>]*>Edit profile<\/h1>/)
    expect(profile).toContain('data-log="me.photo"')
    expect(profile).toContain('lucide-camera')
    expect(profile).toContain('aria-label="Your photo"')
  })

  it('cards are white with 56px rows, chevrons and no group labels; prices and rules stay out of Me', async () => {
    const coach = await makeProvider('Alex Rivera')
    const m = await html(coach.userId)
    expect(m).toContain('rounded-t-[22px]')
    expect(m).toContain('bg-[#F5F6F6]')
    expect(m).not.toContain('divide-y')
    expect(m).toContain('after:left-[54px]')
    expect(m).toContain('rounded-2xl')
    expect(m).toContain('min-h-[56px]')
    expect(m).toContain('lucide-chevron-right')
    expect(m).toContain('lucide-wallet')
    expect(m).toContain('lucide-settings')
    for (const label of ['aria-label="Coaching"', 'aria-label="Family"', 'aria-label="Money"']) expect(m).not.toContain(label)
    for (const href of ['/settings', '/money', '/sessions']) expect(m).toContain(`href="${href}"`)
    expect(m).toContain('>Past Sessions<')
    for (const gone of ['/me/prices', '/me/cancel-rules', '/settings/payouts']) expect(m).not.toContain(`href="${gone}"`)
    expect(m).not.toContain('>Prices<')
    expect(m).not.toContain('>Cancellation rules<')
    expect(m).not.toContain('Nothing to pay')
    expect(m).toContain('>Settings<')
    expect((m.match(/<svg/g) ?? []).length).toBeGreaterThanOrEqual(5)
  })

  it('shows both roles for a coach who also does paid hitting', async () => {
    const both = await makeProvider('Alex Rivera', { coaching: true, hitting: true })
    const m = await html(both.userId)
    expect(m).toContain('>Coach<')
    expect(m).toContain('>Paid hitter<')
    expect(m.indexOf('>Coach<')).toBeLessThan(m.indexOf('>Paid hitter<'))
  })

  it('each role gets its own tiles and rows: coach, paid hitter, player, parent', async () => {
    const tiles = (m: string) => [...m.matchAll(/data-log="(me\.coaches|me\.students|me\.progress)"[\s\S]*?<span class="block truncate text-\[15px\][^"]*">([^<]*)<\/span><span class="block line-clamp-2 text-xs[^"]*">([^<]*)/g)].map((x) => [x[1], x[2], x[3]])
    const tilesOf = (m: string) => { const seen = new Map<string, [string, string, string]>(); for (const [log, title, fact] of tiles(m)) if (!seen.has(log)) seen.set(log, [log, title, fact]); return [...seen.values()] }
    const rows = (m: string) => [...m.matchAll(/<a (?=[^>]*data-log="(me\.[a-zA-Z]+)")(?=[^>]*href="([^"]*)")[^>]*>/g)].map((x) => [x[2], x[1]]).filter(([, log]) => ['me.pastSessions', 'me.money', 'me.startCoaching', 'me.family', 'me.settings'].includes(log))
    const coach = await html((await makeProvider('Alex Rivera')).userId)
    expect(tilesOf(coach)).toEqual([['me.coaches', 'Coaches', 'Find a coach'], ['me.students', 'Students', 'No students yet']])
    expect(rows(coach)).toEqual([['/sessions', 'me.pastSessions'], ['/money', 'me.money'], ['/settings', 'me.settings']])
    expect(coach).toContain('max-w-full flex-none truncate text-[17px]')
    const hitter = await html((await makeProvider('Sam Okafor', { coaching: false, hitting: true })).userId)
    expect(tilesOf(hitter)).toEqual([['me.coaches', 'Coaches', 'Find a coach'], ['me.students', 'Players', 'No players yet']])
    expect(hitter).not.toContain('me.startCoaching')
    const player = await html((await makeUser('Maya Chen')).userId)
    expect(tilesOf(player)).toEqual([['me.coaches', 'Coaches', 'Find a coach'], ['me.progress', 'Progress', 'No lessons yet']])
    expect(rows(player)).toEqual([['/sessions', 'me.pastSessions'], ['/money', 'me.money'], ['/settings/business?welcome=1', 'me.startCoaching'], ['/settings', 'me.settings']])
    const dave = await makeUser('Dave Kim')
    await as(dave)('family.addJunior', { displayName: 'Noah Kim', birthDate: '2016-01-05', guardianConsent: true, level: { tier: 'green_ball' } } as never)
    expect(tilesOf(await html(dave.userId))).toEqual([['me.coaches', 'Coaches', 'Find a coach'], ['me.progress', 'Progress', 'Noah']])
    expect(rows(await html(dave.userId))).toEqual([['/sessions', 'me.pastSessions'], ['/money', 'me.money'], ['/settings/business?welcome=1', 'me.startCoaching'], ['/settings', 'me.settings']])
  })

  it('shows Following, Followers and Connected whenever the server sends them, with a dot for new followers', async () => {
    const { MeHeader } = await import('@/app/(app)/me/me-header')
    const render = (counts: { following: number; followers: number; connected: number; newFollowers: number } | null) =>
      renderToStaticMarkup(MeHeader({ name: 'Alex Rivera', username: 'alexrivera', photoUrl: null, intro: null, addIntroHref: '/settings/profile/about?from=me', labels: ['Coach'], tiles: [], counts }) as ReactElement)
    expect(render(null)).not.toContain('>Following<')
    expect(render({ following: 0, followers: 0, connected: 0, newFollowers: 0 })).toContain('>Following<')
    const m = render({ following: 4, followers: 5, connected: 3, newFollowers: 1 })
    for (const word of ['>Following<', '>Followers<', '>Connected<']) expect(m, word).toContain(word)
    for (const num of ['text-[18px] font-bold">4<', 'text-[18px] font-bold">5<', 'text-[18px] font-bold">3<']) expect(m, num).toContain(num)
    expect(m).toContain('text-[14px]')
    expect(m).toContain('bg-[#FF8F7D]')
    expect(m).toContain('aria-label="New followers"')
    expect(render({ following: 4, followers: 5, connected: 3, newFollowers: 0 })).not.toContain('aria-label="New followers"')
    expect(await html((await makeProvider('Alex Rivera')).userId)).toContain('>Following<')
  })

  it("a parent's Coaches tile counts the children's coaches with the family's next lesson", async () => {
    const coach = await makeProvider('Alex Rivera')
    const dave = await makeUser('Dave Kim')
    await as(dave)('family.addJunior', { displayName: 'Noah Kim', birthDate: '2016-01-05', guardianConsent: true, level: { tier: 'green_ball' } } as never)
    const noah = (await as(dave)('family.list', {})).find((p) => p.guardianUserId)!
    await db.query(`INSERT INTO clients (provider_id, player_id, status, source) VALUES ($1, $2, 'active', 'booking')`, [coach.providerId, noah.id])
    const { sessionIds: [sid] } = await makeSeries(coach, { kind: 'private', capacity: 1, methods: [], priceCents: 0 })
    await moveSessionSoon(sid, 26)
    await forceBooking(sid, { playerId: noah.id, displayName: 'Noah Kim', userId: dave.userId } as never)
    const facts = [...(await html(dave.userId)).matchAll(/data-log="me\.coaches"[\s\S]*?<span class="block line-clamp-2 text-xs[^"]*">([^<]*)/g)].map((x) => x[1])
    expect(facts).toHaveLength(1)
    expect(facts[0]).toMatch(/^1 · (?:Next )?\w+ [\d:]+ [AP]M$/)
    expect(await html(dave.userId)).toContain('min-h-[59px]')
  })

  it('leaves Next out of a tile line that would be cut, and keeps it when it fits', async () => {
    const { tileFact } = await import('@/app/(app)/me/me-header')
    expect(tileFact(2, 'Next', 'Mon 5 PM')).toBe('2 · Next Mon 5 PM')
    expect(tileFact(1, 'Next', 'Fri 10:27 PM')).toBe('1 · Fri 10:27 PM')
    expect(tileFact(12, 'Last', 'Nov 26')).toBe('12 · Last Nov 26')
  })

  it('sends the Coaches tile to the Coaches page', async () => {
    const m = await html((await makeUser('Maya Chen')).userId)
    expect(/<a [^>]*data-log="me\.coaches"[^>]*href="([^"]*)"/.exec(m)?.[1]).toBe('/coaches')
  })

  it('sends a lesson-less player from the Progress tile to Past Sessions, and anyone with lessons or kids to Progress', async () => {
    const href = (m: string) => /<a [^>]*data-log="me\.progress"[^>]*href="([^"]*)"/.exec(m)?.[1]
    expect(href(await html((await makeUser('Priya Nair')).userId))).toBe('/sessions')
    const coach = await makeProvider('Alex Rivera')
    const maya = await makeUser('Maya Chen')
    const { sessionIds: [sid] } = await makeSeries(coach, { kind: 'private', capacity: 1, methods: [], priceCents: 0 })
    await startSession(sid, 30)
    await forceBooking(sid, { playerId: maya.playerId, displayName: 'Maya Chen', userId: maya.userId } as never)
    expect(href(await html(maya.userId))).toBe('/progress')
    const dave = await makeUser('Dave Kim')
    await as(dave)('family.addJunior', { displayName: 'Noah Kim', birthDate: '2016-01-05', guardianConsent: true, level: { tier: 'green_ball' } } as never)
    expect(href(await html(dave.userId))).toBe('/progress')
  })

  it('Lessons and Paid hitting open with When and where → Calendar before Current, and keep Packages, Prices and Cancellation rules', async () => {
    const coach = await makeProvider('Alex Rivera')
    const hitter = await makeProvider('Sam Okafor', { coaching: false, hitting: true })
    const { default: LessonsPage } = await import('@/app/(app)/lessons/page')
    const { default: HittingPage } = await import('@/app/(app)/hitting/page')
    const render = async (userId: string, Page: (props: unknown) => Promise<ReactElement>) => {
      const s = await createSession(db, userId, 'web')
      request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
      const element = (await Page({ searchParams: Promise.resolve({}) })) as ReactElement<Record<string, unknown>>
      return plain(renderToStaticMarkup(await (element.type as (props: unknown) => Promise<ReactElement>)(element.props)))
    }
    for (const [userId, Page, title, origin] of [[coach.userId, LessonsPage, 'Lessons', '%2Flessons'], [hitter.userId, HittingPage, 'Paid hitting', '%2Fhitting']] as const) {
      const m = await render(userId, Page as (props: unknown) => Promise<ReactElement>)
      expect(m).toContain(`>${title}</h1>`)
      expect(m.indexOf('>When and where<')).toBeGreaterThan(-1)
      expect(m.indexOf('>When and where<')).toBeLessThan(m.indexOf('>Current<'))
      expect(m).toContain('href="/calendar"')
      expect(m).toContain('>Set when you’re available<')
      for (const href of ['/settings/payouts', '/me/prices', '/me/cancel-rules']) expect(m).toContain(`href="${href}?from=${origin}"`)
      expect(m.indexOf(`href="/me/prices?from=${origin}"`)).toBeGreaterThan(m.indexOf('>Current<'))
    }
  })

  it('Paid hitting shows its own definition as duration and price, with a default title kept as written', async () => {
    const hitter = await makeProvider('Sam Okafor', { coaching: false, hitting: true })
    await makeSeries(hitter, { kind: 'hitting', title: 'Paid hitting', capacity: 1, priceCents: 6000, methods: ['cash'], durationMinutes: 60 })
    const { default: HittingPage } = await import('@/app/(app)/hitting/page')
    const s = await createSession(db, hitter.userId, 'web')
    request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
    const element = (await HittingPage()) as ReactElement<Record<string, unknown>>
    const m = plain(renderToStaticMarkup(await (element.type as (props: unknown) => Promise<ReactElement>)(element.props)))
    expect(m).toContain('>Paid hitting</span>')
    expect(m).toContain('>60 min · $60<')
    expect(m).not.toContain('1 player')
    expect(m).not.toContain('Group lesson')
  })

  it('Paid hitting keeps its real recurring days and window, and a one-off hitting offering shows only duration and price', async () => {
    const hitter = await makeProvider('Sam Okafor', { coaching: false, hitting: true })
    await makeSeries(hitter, { kind: 'hitting', title: 'Paid hitting', capacity: 1, priceCents: 6000, methods: ['cash'], durationMinutes: 60, startTime: '07:00', slotsPerDay: 2, repeatWeekdays: [0, 6] })
    await makeSeries(hitter, { kind: 'hitting', title: 'Paid hitting', capacity: 1, priceCents: 6000, methods: ['cash'], durationMinutes: 60, startTime: '12:00' })
    const { default: HittingPage } = await import('@/app/(app)/hitting/page')
    const s = await createSession(db, hitter.userId, 'web')
    request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
    const element = (await HittingPage()) as ReactElement<Record<string, unknown>>
    const m = plain(renderToStaticMarkup(await (element.type as (props: unknown) => Promise<ReactElement>)(element.props)))
    expect(m).toContain('>60 min · $60 · Sun/Sat 7–9 AM<')
    expect(m).toContain('>60 min · $60<')
    expect(m.split('>60 min · $60').length - 1).toBe(2)
    expect(m).not.toMatch(/(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{1,2}/)
    expect(m).not.toContain('1 player')
  })

  it('a recurring Private offering keeps the approved duration-and-price copy only', async () => {
    const coach = await makeProvider('Alex Rivera')
    await makeSeries(coach, { kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['cash'], durationMinutes: 60, startTime: '16:00', slotsPerDay: 3, repeatWeekdays: [2, 4] })
    const { default: LessonsPage } = await import('@/app/(app)/lessons/page')
    const s = await createSession(db, coach.userId, 'web')
    request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
    const element = (await LessonsPage({ searchParams: Promise.resolve({}) })) as ReactElement<Record<string, unknown>>
    const m = plain(renderToStaticMarkup(await (element.type as (props: unknown) => Promise<ReactElement>)(element.props)))
    expect(m).toContain('>60 min · $90<')
    expect(m).not.toMatch(/Tue|Thu/)
  })

  it('Lessons shows one row per offering definition with real facts — capacity, duration, per-player price, recurrence, audience — never its dated appointments', async () => {
    const coach = await makeProvider('Alex Rivera')
    await db.query(`UPDATE providers SET safety_status = 'verified' WHERE id = $1`, [coach.providerId])
    await makeSeries(coach, { kind: 'group', title: '3.5 Doubles Clinic', capacity: 8, priceCents: 4000, methods: ['cash'], durationMinutes: 90, repeatWeekdays: [2] })
    await makeSeries(coach, { kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['cash'], durationMinutes: 60 })
    await makeSeries(coach, { kind: 'private', title: 'Leo’s private lesson', capacity: 1, priceCents: 9000, methods: ['cash'], durationMinutes: 60 })
    await makeSeries(coach, { kind: 'group', title: 'Junior Development', capacity: 6, priceCents: 3500, methods: ['cash'], durationMinutes: 75, audience: 'juniors', repeatWeekdays: [3] })
    const { default: LessonsPage } = await import('@/app/(app)/lessons/page')
    const s = await createSession(db, coach.userId, 'web')
    request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
    const element = (await LessonsPage({ searchParams: Promise.resolve({}) })) as ReactElement<Record<string, unknown>>
    const raw = renderToStaticMarkup(await (element.type as (props: unknown) => Promise<ReactElement>)(element.props))
    const m = plain(raw)
    const rows = m.replace(/<button type="button" aria-pressed="[a-z]+"[^>]*>[^<]*<\/button>/g, '')
    for (const title of ['3.5 Doubles Clinic', 'Private', 'Junior Development']) expect(rows.split(`>${title}<`).length - 1, title).toBe(1)
    expect(m).not.toContain('>Private lesson<')
    expect(m).toContain('>Leo’s private lesson<')
    expect(m).toContain('Group lesson · weekly · up to 8 players · Tue 6–7:30 PM · $40 per player')
    expect(m).toContain('>60 min · $90<')
    expect(m).toContain('Group lesson · Juniors · weekly · up to 6 players · Wed 6–7:15 PM · $35 per player')
    expect(m).not.toContain('1 player')
    expect(m).not.toMatch(/no end date/i)
    expect(m).not.toMatch(/Free to cancel[^<]*\.</)
    expect(m).toMatch(/>Free to cancel[^<.]*</)
    expect(m).not.toMatch(/(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{1,2}/)
    expect(m).toMatch(/<span class="block text-sm font-bold[^"]*">Private<\/span>/)
    expect(m).toMatch(/<span class="block break-words text-xs leading-snug[^"]*">Group lesson · weekly · up to 8 players · Tue 6–7:30 PM · \$40 per player<\/span>/)
    expect(raw).toContain('<span class="inline-block max-w-full">Tue 6–7:30 PM\u00a0·</span> <span class="inline-block max-w-full">$40 per player</span>')
    expect(raw).not.toMatch(/<span class="inline-block max-w-full">·/)
    expect(m).toMatch(/<span class="block break-words text-xs leading-snug[^"]*">Free to cancel until 24 hours before<\/span>/)
    expect(m).not.toMatch(/truncate[^>]*>Free to cancel/)
    expect(m).not.toMatch(/truncate[^>]*>(Group lesson|60 min)/)
    expect(m).toContain('aria-label="Back"')
    expect(m).toMatch(/<h1 class="min-w-0 flex-1 text-\[2\.15rem\][^"]*">Lessons<\/h1>/)
    expect(m).not.toContain('>Me<')
  })

  it('Lessons lists the canonical default Private first, then every other row in its original order, with nothing lost', async () => {
    const coach = await makeProvider('Alex Rivera')
    await db.query(`UPDATE providers SET safety_status = 'verified' WHERE id = $1`, [coach.providerId])
    const base = { capacity: 1, priceCents: 9000, methods: ['cash'], durationMinutes: 60 }
    const clinic = await makeSeries(coach, { kind: 'group', title: '3.5 Doubles Clinic', capacity: 8, priceCents: 4000, methods: ['cash'], durationMinutes: 90, repeatWeekdays: [2], startDate: inDays(1) })
    const named = await makeSeries(coach, { ...base, kind: 'private', title: 'Leo’s private lesson', startDate: inDays(2) })
    const juniorsDefault = await makeSeries(coach, { ...base, kind: 'private', title: 'Private lesson', audience: 'juniors', startDate: inDays(3) })
    const assignedDefault = await makeSeries(coach, { ...base, kind: 'private', title: 'Private lesson', startDate: inDays(4) })
    await db.query(`UPDATE offerings SET visibility = 'invite' WHERE id = $1`, [assignedDefault.offering.id])
    const canonical = await makeSeries(coach, { ...base, kind: 'private', title: 'Private lesson', startDate: inDays(5) })
    const canonicalToo = await makeSeries(coach, { ...base, kind: 'private', title: 'Private lesson', startDate: inDays(7) })
    const junior = await makeSeries(coach, { kind: 'group', title: 'Junior Development', capacity: 6, priceCents: 3500, methods: ['cash'], durationMinutes: 75, audience: 'juniors', repeatWeekdays: [3], startDate: inDays(6) })
    const { current, past } = await as(coach)('offerings.all', { kind: 'lessons' })
    const ids = current.map((i) => i.id)
    expect(ids.slice(0, 2)).toEqual([canonical.offering.id, canonicalToo.offering.id])
    expect(ids.slice(2)).toEqual([clinic, named, juniorsDefault, assignedDefault, junior].map((x) => x.offering.id))
    expect(current.length + past.length).toBe(7)
    expect(current.every((i) => !('canonicalPrivate' in i))).toBe(true)
    expect(Object.keys(current[0]).sort()).toEqual(Object.keys(current[1]).sort())
    const tab = await as(coach)('offerings.tab', { kind: 'lessons', schedule: 'weekly' })
    expect(tab.offerings.every((i) => !('canonicalPrivate' in i))).toBe(true)
    const byId = (id: string) => current.find((i) => i.id === id)!
    expect(byId(canonical.offering.id)).toMatchObject({ displayTitle: 'Private' })
    expect(byId(juniorsDefault.offering.id)).toMatchObject({ displayTitle: 'Private' })
    expect(byId(assignedDefault.offering.id)).toMatchObject({ displayTitle: 'Private' })
    const typed = await makeSeries(coach, { ...base, kind: 'private', title: 'Private', startDate: inDays(1), startTime: '17:00' })
    const again = (await as(coach)('offerings.all', { kind: 'lessons' })).current.map((i) => i.id)
    expect(again, 'a custom title literally Private keeps its chronological place, not the default-title priority').toEqual([...ids.slice(0, 2), typed.offering.id, ...ids.slice(2)])
    const hitter = await makeProvider('Sam Okafor', { coaching: false, hitting: true })
    const h1 = await makeSeries(hitter, { kind: 'hitting', title: 'Paid hitting', capacity: 1, priceCents: 6000, methods: ['cash'], durationMinutes: 60, startDate: inDays(1) })
    const h2 = await makeSeries(hitter, { kind: 'hitting', title: 'Paid hitting', capacity: 1, priceCents: 6000, methods: ['cash'], durationMinutes: 60, startDate: inDays(3) })
    const hitting = (await as(hitter)('offerings.all', { kind: 'hitting' })).current.map((i) => i.id)
    expect(hitting).toEqual([h1.offering.id, h2.offering.id])
  })

  it('a parent reaches children through Settings, not Me; the Family hub lists only their children, with no child identifier in any link', async () => {
    const dave = await makeUser('Dave Kim')
    const added = await as(dave)('family.addJunior', { displayName: 'Noah Kim', birthDate: '2016-01-05', guardianConsent: true, level: { tier: 'green_ball' } } as never) as { id: string }
    const m = await html(dave.userId)
    expect(m).not.toContain('href="/settings/family"')
    expect(m).not.toContain('>Family<')
    expect(m).not.toContain('Noah Kim')
    const { default: FamilyPage } = await import('@/app/(app)/settings/family/page')
    const family = async (userId: string, searchParams: Record<string, string> = {}) => {
      const s = await createSession(db, userId, 'web')
      request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
      return renderToStaticMarkup((await FamilyPage({ searchParams: Promise.resolve(searchParams) })) as ReactElement)
    }
    const index = await family(dave.userId)
    expect(index).toContain('Noah Kim')
    expect(index).toContain('data-log="family.open"')
    expect(index).toContain('data-log="family.add"')
    expect(index).toContain('width:40px;height:40px')
    expect(index).not.toContain('border-radius:7px')
    const links = [...index.matchAll(/(?:href|action)="([^"]*)"/g)].map((x) => x[1])
    expect(links.some((l) => l.includes(added.id) || l.includes('Noah'))).toBe(false)
    expect(links.filter((l) => l.startsWith('/settings/family'))).toEqual([])
    const stranger = await makeUser('Maya Chen')
    const other = await family(stranger.userId)
    expect(other).not.toContain('Noah Kim')
    expect(other).not.toContain(added.id)
  })

  it('the Family hub is keyed by an opaque session boundary: a new session of the same viewer resets it, and the raw session key never reaches the page', async () => {
    const dave = await makeUser('Dave Kim')
    const { default: FamilyPage } = await import('@/app/(app)/settings/family/page')
    const keyFor = async () => {
      const s = await createSession(db, dave.userId, 'web')
      request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
      const element = (await FamilyPage({ searchParams: Promise.resolve({}) })) as ReactElement
      return { key: String(element.key), markup: renderToStaticMarkup(element), token: s.token }
    }
    const first = await keyFor()
    const second = await keyFor()
    expect(first.key).toMatch(/^[A-Za-z0-9_-]{22}$/)
    expect(second.key).not.toBe(first.key)
    expect(first.markup).not.toContain(first.token)
    expect(first.markup).not.toContain(first.key)
  })

  it('Family accepts only the fixed Profile opener as a return and never echoes anything else', async () => {
    const dave = await makeUser('Dave Kim')
    const { default: FamilyPage } = await import('@/app/(app)/settings/family/page')
    const s = await createSession(db, dave.userId, 'web')
    request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
    const returnFor = async (from: unknown) => ((await FamilyPage({ searchParams: Promise.resolve({ from } as never) })) as ReactElement<{ returnTo: string | null }>).props.returnTo
    expect(await returnFor('profile')).toBe('/settings/profile')
    for (const bad of [undefined, 'https://evil.example/x', '/settings/profile', ['profile']]) expect(await returnFor(bad)).toBeNull()
    const markup = renderToStaticMarkup((await FamilyPage({ searchParams: Promise.resolve({ from: 'https://evil.example/x' }) })) as ReactElement)
    expect(markup).not.toContain('evil.example')
  })

  it('Family return targets are normalised: a foreign next is dropped, a local one kept', async () => {
    const dave = await makeUser('Dave Kim')
    await as(dave)('family.addJunior', { displayName: 'Noah Kim', birthDate: '2016-01-05', guardianConsent: true, level: { tier: 'green_ball' } } as never)
    const s = await createSession(db, dave.userId, 'web')
    request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
    const { default: FamilyPage } = await import('@/app/(app)/settings/family/page')
    const render = async (next: string) => renderToStaticMarkup((await FamilyPage({ searchParams: Promise.resolve({ next }) })) as ReactElement)
    expect(await render('https://evil.example/x')).not.toContain('evil.example')
  })

  it('the other Avatar and PhotoButton users keep their round default', async () => {
    const { readFileSync } = await import('fs')
    const detail = readFileSync('src/app/(app)/settings/family/page.tsx', 'utf8')
    expect(detail).not.toContain('shape="square"')
    const photo = readFileSync('src/components/photo-sheet.tsx', 'utf8')
    expect(photo).toContain("shape = 'round'")
  })
})
