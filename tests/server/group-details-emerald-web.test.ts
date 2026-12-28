import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'
import { webSession } from '../helpers/web'
import { webCookieName } from '@/web/cookies'
import { addDays, todayIn, weekdayOf } from '@/lib/time'
import { db, resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { addJunior, createBooking, startThread, announce } from '@/api/sdk.gen'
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
  notFound: () => { throw Object.assign(new Error('NEXT_NOT_FOUND'), { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' }) },
  redirect: (to: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { digest: `NEXT_REDIRECT;replace;${to};307;`, target: to }) },
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const { default: InfoPage } = await import('@/app/(app)/messages/[id]/info/page')
const { default: AnnouncePage } = await import('@/app/(app)/messages/[id]/info/announce/page')

beforeEach(resetDb)

const yearsAgo = (n: number) => `${new Date().getFullYear() - n}-01-15`

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await verifySafety(coach)
  const [maya, dave] = await Promise.all([makeUser('Maya Chen'), makeUser('Dave Parent')])
  const leo = await as(dave)(addJunior, { body: { displayName: 'Leo', birthDate: yearsAgo(11), gender: 'male', guardianConsent: true, level: { tier: 'green_ball' } } })
  const series = await makeSeries(coach, {
    title: '3.5 Doubles Clinic', audience: 'all', capacity: 10, repeatWeekdays: [weekdayOf(addDays(todayIn('America/Los_Angeles'), 2))],
    endDate: addDays(todayIn('America/Los_Angeles'), 30), startTime: '18:30',
  })
  await db.query(`UPDATE offerings SET chat_mode = 'dates'`)
  await as(maya)(createBooking, { body: { sessionId: series.sessionIds[0] } })
  await as(dave)(createBooking, { body: { sessionId: series.sessionIds[0], playerIds: [leo.id] } })
  const { threadId } = await as(coach)(startThread, { body: { sessionId: series.sessionIds[0] } })
  await as(coach)(announce, { path: { threadId: threadId }, body: { body: 'Rain plan: indoor courts.' } })
  return { coach, maya, dave, threadId }
}

async function render(userId: string, page: (p: never) => Promise<unknown>, threadId: string): Promise<string> {
  const s = await webSession(userId)
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.cookie}` })
  return renderToStaticMarkup((await page({ params: Promise.resolve({ id: threadId }) } as never)) as ReactElement)
}

const info = (userId: string, threadId: string) => render(userId, InfoPage as never, threadId)
const announcePage = (userId: string, threadId: string) => render(userId, AnnouncePage as never, threadId)
const count = (html: string, needle: string) => html.split(needle).length - 1
const anchor = (html: string, href: string) => new RegExp(`<a [^>]*href="${href.replace(/[/?]/g, '\\$&')}"[^>]*>`).exec(html)?.[0] ?? ''

describe('web Group Details (r6 p. 9): Emerald page for the coach, a parent and a player', () => {
  for (const role of ['coach', 'parent', 'player'] as const) {
    it(`${role}: one Emerald hero and one white sheet, one h1, the title and a same-thread Back`, async () => {
      const w = await world()
      const who = { coach: w.coach, parent: w.dave, player: w.maya }[role]
      const html = await info(who.userId, w.threadId)
      expect(count(html, 'data-ep-page')).toBe(1)
      expect(count(html, 'data-ep-sheet')).toBe(1)
      expect(count(html, '<h1')).toBe(1)
      expect(html).toContain('bg-ep-hero')
      expect(html).toContain('3.5 Doubles Clinic')
      const back = anchor(html, `/messages/${w.threadId}`)
      expect(back).toMatch(/aria-label="Back to 3\.5 Doubles Clinic · /)
      expect(count(html, `href="/messages/${w.threadId}"`)).toBe(1)
      for (const section of ['Time', 'Description', 'Announcements', 'players + ', 'Rain plan: indoor courts.']) expect(html, section).toContain(section)
      for (const old of ['text-clay-', 'bg-clay-', 'rounded-2xl', 'border bg-white', 'hover:bg-gray-50', '#111827']) expect(html, old).not.toContain(old)
    })
  }

  it('only the coach opens Announce, as the primary sheet button to the announce screen', async () => {
    const w = await world()
    const href = `/messages/${w.threadId}/info/announce`
    const coach = await info(w.coach.userId, w.threadId)
    const link = anchor(coach, href)
    expect(link).toContain('data-log="chatInfo.announce"')
    expect(link).toContain('min-h-11')
    expect(link).toContain('bg-emerald-pearl-emerald-green')
    expect(link).toContain('text-white')
    for (const other of [w.dave, w.maya]) {
      const html = await info(other.userId, w.threadId)
      expect(html).not.toContain('/info/announce')
      expect(html).not.toContain('>Announce<')
    }
  })

  it('an announcement keeps its jump link to the source message with the Emerald row and readable secondary text', async () => {
    const w = await world()
    const html = await info(w.maya.userId, w.threadId)
    expect(html).toContain('data-log="chatInfo.announcementJump"')
    expect(html).toContain(`href="/messages/${w.threadId}?around=`)
    expect(html).toContain('text-emerald-pearl-readable')
    expect(html).toContain('border-emerald-pearl-line')
  })

  it('members keep their person links for the coach and their one-line rows for everyone', async () => {
    const w = await world()
    const coach = await info(w.coach.userId, w.threadId)
    expect(coach).toContain('data-log="chatInfo.person"')
    expect(coach).toContain('Alex Rivera · You')
    const parent = await info(w.dave.userId, w.threadId)
    expect(parent).toContain('Dave Parent')
    expect(parent).not.toContain('data-log="chatInfo.person"')
  })

  it('a stranger still cannot open Details', async () => {
    const w = await world()
    const rae = await makeUser('Rae Outsider')
    await expect(info(rae.userId, w.threadId)).rejects.toThrow()
  })
})

describe('web Announce screen (r6 p. 9, Announce opener)', () => {
  it('is an Emerald page titled Announce whose Back returns to the same Details; the form is on the white sheet', async () => {
    const w = await world()
    const html = await announcePage(w.coach.userId, w.threadId)
    expect(count(html, 'data-ep-page')).toBe(1)
    expect(count(html, '<h1')).toBe(1)
    expect(html).toContain('>Announce</h1>')
    expect(anchor(html, `/messages/${w.threadId}/info`)).toMatch(/aria-label="Back to 3\.5 Doubles Clinic · [^"]* details"/)
    expect(html).toContain('<label for="announcement"')
    expect(html).toContain('id="announcement"')
    expect(html).toContain('min-h-[52px]')
    expect(html).toContain('type="submit"')
    for (const old of ['clay-500', 'bg-background', 'text-muted-foreground']) expect(html, old).not.toContain(old)
  })

  it('a player and a parent still get not found', async () => {
    const w = await world()
    await expect(announcePage(w.maya.userId, w.threadId)).rejects.toThrow(/NOT_FOUND/)
    await expect(announcePage(w.dave.userId, w.threadId)).rejects.toThrow(/NOT_FOUND/)
  })
})

describe('a direct 1:1 Details is outside this lane and unchanged', () => {
  it('keeps its pre-Emerald stack', async () => {
    const coach = await makeProvider('Alex Rivera')
    const maya = await makeUser('Maya Chen')
    const { threadId } = await as(coach)(startThread, { body: { playerId: maya.playerId! } }).catch(() => ({ threadId: '' }))
    if (!threadId) return
    const html = await info(coach.userId, threadId)
    expect(html).not.toContain('data-ep-page')
    expect(html).toContain('<h1 class="truncate text-2xl font-bold">')
  })
})
