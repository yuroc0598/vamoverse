import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'
import { webSession } from '../helpers/web'
import { webCookieName } from '@/web/cookies'
import { addDays, todayIn, weekdayOf } from '@/lib/time'
import { db, resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { createBooking, startThread, listThreadMembers, setThreadMode, listThreadDates } from '@/api/sdk.gen'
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
  usePathname: () => '/',
  notFound: () => { throw Object.assign(new Error('NEXT_NOT_FOUND'), { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' }) },
  redirect: (to: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { digest: `NEXT_REDIRECT;replace;${to};307;`, target: to }) },
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const { default: ThreadPage } = await import('@/app/(app)/messages/[id]/page')
const { default: InfoPage } = await import('@/app/(app)/messages/[id]/info/page')
const { default: SettingsPage } = await import('@/app/(app)/messages/[id]/settings/page')
const { default: NotificationsPage } = await import('@/app/(app)/messages/[id]/info/notifications/page')
const { default: PostingPage } = await import('@/app/(app)/messages/[id]/info/posting/page')
const { default: AnnouncePage } = await import('@/app/(app)/messages/[id]/info/announce/page')
const { default: ReportPage } = await import('@/app/(app)/messages/[id]/settings/report/page')

beforeEach(resetDb)

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await verifySafety(coach)
  const [maya, rae] = await Promise.all([makeUser('Maya Chen'), makeUser('Rae Outsider')])
  const series = await makeSeries(coach, {
    title: 'Clinic', audience: 'all', capacity: 10, repeatWeekdays: [weekdayOf(addDays(todayIn('America/Los_Angeles'), 2))],
    endDate: addDays(todayIn('America/Los_Angeles'), 30), startTime: '18:00',
  })
  await db.query(`UPDATE offerings SET chat_mode = 'dates'`)
  await as(maya)(createBooking, { body: { sessionId: series.sessionIds[0] } })
  const { threadId } = await as(coach)(startThread, { body: { sessionId: series.sessionIds[0] } })
  const direct = (await as(maya)(startThread, { body: { providerId: coach.providerId } })).threadId
  return { coach, maya, rae, threadId, direct }
}

async function render(userId: string | null, page: (p: never) => Promise<unknown>, props: Record<string, unknown>): Promise<string> {
  if (userId) {
    const s = await webSession(userId)
    request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.cookie}` })
  } else request.headers = new Headers({ host: 'localhost:3000' })
  return renderToStaticMarkup((await page(props as never)) as ReactElement)
}

const pageOf = (page: unknown) => (userId: string | null, id: string) => render(userId, page as never, { params: Promise.resolve({ id }), searchParams: Promise.resolve({}) })
const thread = pageOf(ThreadPage)
const info = pageOf(InfoPage)
const settings = pageOf(SettingsPage)
const notifications = pageOf(NotificationsPage)
const announce = pageOf(AnnouncePage)
const posting = pageOf(PostingPage)
const report = pageOf(ReportPage)

const menuHrefs = (html: string) => [...html.matchAll(/<a [^>]*data-log="(thread\.(?:search|details|settings))"[^>]*>/g)].map((m) => [m[1], m[0].match(/href="([^"]+)"/)![1]])

describe('group chat More menu: separate Details and Settings entries', () => {
  it('lists Search, Details then Settings with their own destinations', async () => {
    const w = await world()
    for (const who of [w.maya, w.coach]) {
      const html = await thread(who.userId, w.threadId)
      const detailsHref = who === w.coach ? expect.stringMatching(/^\/sessions\/ses_[0-9a-f]+\?from=%2Fmessages%2F/) : `/messages/${w.threadId}/info`
      expect(menuHrefs(html)).toEqual([['thread.search', `/messages/${w.threadId}/search`], ['thread.details', detailsHref], ['thread.settings', `/messages/${w.threadId}/settings`]])
      const panel = html.slice(html.indexOf('data-log="thread.more"'))
      expect(panel).toMatch(/>Search<\/a>/)
      expect(panel.indexOf('>Search<')).toBeLessThan(panel.indexOf('>Details<'))
      expect(panel).toMatch(/>Details<\/a>/)
      expect(panel).toMatch(/>Settings<\/a>/)
      expect(panel).not.toMatch(/>(Archive|Report)</)
    }
    const member = await thread(w.maya.userId, w.threadId)
    expect(member.slice(member.indexOf('data-log="thread.more"'))).toContain('data-log="thread.leave"')
    const host = await thread(w.coach.userId, w.threadId)
    expect(host.slice(host.indexOf('data-log="thread.more"'))).not.toContain('data-log="thread.leave"')
  })

  it('keeps the open date in the Details address (265)', async () => {
    const w = await world()
    const html = await render(w.coach.userId, ThreadPage as never, { params: Promise.resolve({ id: w.threadId }), searchParams: Promise.resolve({ date: '2026-12-02' }) })
    const day = addDays(todayIn('America/Los_Angeles'), 2)
    const details = menuHrefs(html).find(([log]) => log === 'thread.details')?.[1] ?? ''
    expect(details).toContain(`from=${encodeURIComponent(`/messages/${w.threadId}?date=${day}`)}`)
  })

  it('a 1:1 thread has a More menu with Search then its own Settings page only, and its title still opens the existing Info page', async () => {
    const w = await world()
    const html = await thread(w.maya.userId, w.direct)
    expect(html).toContain('data-log="thread.more"')
    expect(menuHrefs(html)).toEqual([['thread.search', `/messages/${w.direct}/search`], ['thread.settings', `/messages/${w.direct}/settings`]])
    expect(html).not.toContain('data-log="thread.details"')
    expect(html.slice(html.indexOf('data-log="thread.more"'))).not.toMatch(/>(Leave|Archive|Report|Block)</)
    expect(html).toMatch(new RegExp(`<a [^>]*data-log="chat.info"[^>]*href="/messages/${w.direct}/info"`))
  })
})

describe('Details (group): read-only facts, Announcements, Members; no Settings controls', () => {
  it('shows facts, Announcements and Members, and Announce only for the coach', async () => {
    const w = await world()
    const coach = await info(w.coach.userId, w.threadId)
    const member = await info(w.maya.userId, w.threadId)
    for (const html of [coach, member]) {
      expect(html).toContain('>Time<')
      expect(html).toContain('>Announcements<')
      expect(html).toMatch(/\d+ players? \+ /)
      for (const gone of ['chatInfo.notifications', 'chatInfo.showName', 'chatInfo.leave', 'chatInfo.mode', 'Who can post', '>Notifications<', 'chatInfo.mute', 'chatInfo.block', 'chatInfo.report', 'chatInfo.pinTop']) expect(html).not.toContain(gone)
    }
    expect(coach).toContain(`href="/messages/${w.threadId}/info/announce"`)
    expect(member).not.toContain('/info/announce')
  })

  it('a 1:1 Info page keeps Mute, Block and Report', async () => {
    const w = await world()
    const html = await info(w.maya.userId, w.direct)
    for (const kept of ['chatInfo.mute', 'chatInfo.block', 'chatInfo.report']) expect(html).toContain(kept)
  })

  it('denies signed-out visitors and non-members', async () => {
    const w = await world()
    await expect(info(null, w.threadId)).rejects.toThrow()
    await expect(info(w.rae.userId, w.threadId)).rejects.toThrow()
  })
})

describe('Settings (group): Notifications, Show name, Who can post, Leave', () => {
  it('a member sees Notifications, Show name and no Leave; Leave lives in the chat menu, none of the Details content', async () => {
    const w = await world()
    const html = await settings(w.maya.userId, w.threadId)
    const members = await as(w.maya)(listThreadMembers, { path: { threadId: w.threadId } })
    expect(html).toContain('>Settings<')
    expect(html).toContain(`href="/messages/${w.threadId}/info/notifications"`)
    expect(html).toContain('data-log="chatInfo.pinTop"')
    expect(html).toContain('data-log="chatInfo.showName"')
    expect(html).toMatch(/role="switch"[^>]*data-log="chatInfo\.showName"[^>]*>(<span[^>]*>)?(<svg[\s\S]*?<\/svg>)?Show my name and photo in this group</)
    expect(html).not.toContain('>Show your name and photo<')
    expect(html).not.toContain('chatInfo.mode')
    expect(html).not.toContain('chatInfo.mute"')
    expect(html).not.toContain('chatInfo.block')
    expect(html).not.toContain('data-log="chatInfo.report"')
    expect(members.canReportGroup).toBe(true)
    expect(html).toContain('data-log="chatInfo.reportGroup"')
    expect(html).not.toContain('data-log="chatInfo.leave"')
    if (members.leaveReason) expect(html).not.toContain(members.leaveReason)
    for (const detail of ['>Announcements<', 'Members ·', '>Time<', '/info/announce']) expect(html).not.toContain(detail)
    expect(html).toContain(`href="/messages/${w.threadId}"`)
  })

  it('the coach sees Who can post and no Show name', async () => {
    const w = await world()
    const html = await settings(w.coach.userId, w.threadId)
    expect(html).not.toContain('chatInfo.mode')
    expect(html).not.toContain('chatInfo.showName')
    expect(html).not.toContain('Show my name and photo in this group')
    const row = /<a [^>]*data-log="chatInfo\.posting"[^>]*><span[^>]*>(<svg[\s\S]*?<\/svg>)?Who can post<\/span><span class="contents"><span[^>]*>Everyone<\/span><svg/.exec(html)?.[0] ?? ''
    expect(row).toContain(`href="/messages/${w.threadId}/info/posting"`)
    expect(html.indexOf('data-log="chatInfo.notifications"')).toBeLessThan(html.indexOf('data-log="chatInfo.posting"'))
  })

  it('shows the current mode on the Who can post row, then offers Everyone before Only you on its own screen with Back to Settings', async () => {
    const w = await world()
    const page = await posting(w.coach.userId, w.threadId)
    expect(page).toContain('>Who can post<')
    expect(page).toContain(`href="/messages/${w.threadId}/settings"`)
    expect(page).toContain('role="radiogroup"')
    expect(page.indexOf('data-log="chatInfo.mode.chat"')).toBeLessThan(page.indexOf('data-log="chatInfo.mode.announcement"'))
    expect(page).toMatch(/role="radio" aria-checked="true"[^>]*data-log="chatInfo\.mode\.chat"[^>]*>.*?<svg[^>]*lucide-check[^>]*>.*?<span>Everyone<\/span><\/button>/)
    expect(page).toMatch(/role="radio" aria-checked="false"[^>]*data-log="chatInfo\.mode\.announcement"[^>]*><span[^>]*><\/span><span>Only you<\/span><\/button>/)
    await as(w.coach)(setThreadMode, { path: { threadId: w.threadId }, body: { mode: 'announcement' } })
    const after = await posting(w.coach.userId, w.threadId)
    expect(after).toMatch(/aria-checked="true"[^>]*data-log="chatInfo\.mode\.announcement"[^>]*>.*?<svg[^>]*lucide-check[^>]*>.*?<span>Only you<\/span><\/button>/)
    expect(after).toMatch(/aria-checked="false"[^>]*data-log="chatInfo\.mode\.chat"[^>]*><span[^>]*><\/span><span>Everyone<\/span><\/button>/)
    expect(await settings(w.coach.userId, w.threadId)).toMatch(/<a [^>]*data-log="chatInfo\.posting"[^>]*><span[^>]*>(<svg[\s\S]*?<\/svg>)?Who can post<\/span><span class="contents"><span[^>]*>Only you<\/span><svg/)
  })

  it('refuses the posting screen to a member, a stranger, a signed-out visitor and a 1:1', async () => {
    const w = await world()
    await expect(posting(w.maya.userId, w.threadId)).rejects.toThrow(/NOT_FOUND/)
    await expect(posting(w.rae.userId, w.threadId)).rejects.toThrow()
    await expect(posting(null, w.threadId)).rejects.toThrow()
    await expect(posting(w.coach.userId, w.direct)).rejects.toThrow(/NOT_FOUND/)
  })

  it('denies signed-out visitors and non-members, for groups and for a 1:1', async () => {
    const w = await world()
    await expect(settings(null, w.direct)).rejects.toThrow()
    await expect(settings(w.rae.userId, w.direct)).rejects.toThrow()
    await expect(settings(null, w.threadId)).rejects.toThrow()
    await expect(settings(w.rae.userId, w.threadId)).rejects.toThrow()
    await expect(notifications(null, w.threadId)).rejects.toThrow()
    await expect(notifications(w.rae.userId, w.threadId)).rejects.toThrow()
  })

  it('Notifications goes back to Settings, and Announce still goes back to Details', async () => {
    const w = await world()
    const n = await notifications(w.maya.userId, w.threadId)
    expect(n).toContain(`href="/messages/${w.threadId}/settings"`)
    expect(n).not.toContain(`href="/messages/${w.threadId}/info"`)
    const a = await announce(w.coach.userId, w.threadId)
    expect(a).toContain(`href="/messages/${w.threadId}/info"`)
    await expect(announce(w.maya.userId, w.threadId)).rejects.toThrow(/NOT_FOUND/)
  })

  it('gives the coach the Emerald page: one Back to the chat, Settings with the clinic subtitle on the mint header, and hairline rows with the value below the label', async () => {
    const w = await world()
    const html = await settings(w.coach.userId, w.threadId)
    expect(html).toContain('data-ep-page')
    expect(html).not.toMatch(/max-md:(border|space-y|text-|rounded|grid|contents)/)
    const back = [...html.matchAll(/<a aria-label="[^"]+"[^>]*href="\/messages\/([^"/]+)"[^>]*>/g)]
    expect(back).toHaveLength(1)
    expect(back[0][1]).toBe(w.threadId)
    expect(html).toMatch(/<h1[^>]*><span class="block">Settings<\/span><span class="[^"]*truncate[^"]*">[^<]+<\/span><\/h1>/)
    expect((html.match(/<h1/g) ?? []).length).toBe(1)
    const notifications = /<a [^>]*data-log="chatInfo\.notifications"[^>]*>.*?<\/a>/.exec(html)?.[0] ?? ''
    expect(notifications).toContain('grid-cols-[minmax(0,1fr)_auto]')
    expect(notifications).toContain('class="contents"')
    expect(notifications).toContain('col-start-1 row-start-2')
    expect(notifications).toContain('col-start-2 row-span-2 row-start-1')
    expect((notifications.match(/>All</g) ?? []).length).toBe(1)
    expect(html).toContain('border-b border-emerald-pearl-line')
    expect(html).not.toMatch(/\bclay-|text-red-700|bg-gray-/)
  })

  it('gives the member the same Emerald page with Back, the Show name switch and the existing Leave outcome', async () => {
    const w = await world()
    const html = await settings(w.maya.userId, w.threadId)
    expect(html).toContain('data-ep-page')
    expect(html).not.toMatch(/max-md:(border|space-y|text-|rounded|grid|contents)/)
    expect(html).toMatch(/<h1[^>]*><span class="block">Settings<\/span>/)
    expect(html).toMatch(/<a [^>]*data-log="chatInfo\.notifications"[^>]*>.*?Notifications<\/span><span class="contents"><span[^>]*>All<\/span><svg/)
    expect(html).toContain(`href="/messages/${w.threadId}"`)
    expect(html).not.toMatch(/\bclay-|text-red-700|bg-gray-/)
  })

  it('draws the posting screen on the Emerald page with one Back to Settings, the settled title, and Everyone then Only you as bordered rows with a leading circle and an emerald selected row', async () => {
    const w = await world()
    const page = await posting(w.coach.userId, w.threadId)
    expect(page).toContain('data-ep-page')
    expect(page).not.toMatch(/max-md:(border|space-y|text-|rounded|grid|contents)/)
    const back = [...page.matchAll(/<a aria-label="Settings"[^>]*href="[^"]+\/settings"[^>]*>/g)]
    expect(back).toHaveLength(1)
    expect(page).toMatch(/<h1[^>]*>Who can post<\/h1>/)
    expect((page.match(/rounded-full border-\[1\.5px\]/g) ?? []).length).toBe(2)
    expect((page.match(/border-emerald-pearl-emerald-green bg-emerald-pearl-pearl-white/g) ?? []).length).toBe(1)
    expect((page.match(/bg-emerald-pearl-emerald-green text-white/g) ?? []).length).toBe(1)
    expect((page.match(/<svg[^>]*lucide-check/g) ?? []).length).toBe(1)
    expect((page.match(/role="radio"/g) ?? []).length).toBe(2)
    expect((page.match(/aria-checked="true"/g) ?? []).length).toBe(1)
    expect(page).not.toMatch(/\bclay-|#c2410c|✓/)
    expect(page.indexOf('data-log="chatInfo.mode.chat"')).toBeLessThan(page.indexOf('data-log="chatInfo.mode.announcement"'))
  })
})

const redirectTarget = async (run: Promise<unknown>) => {
  const error = await run.then(() => null, (e: unknown) => e as { message: string; target?: string })
  expect(error?.message).toBe('NEXT_REDIRECT')
  return error!.target
}

describe('Settings (group): the Report row and its reason route', () => {
  it('a member sees one outlined Report link to the reason route, above Leave', async () => {
    const w = await world()
    const html = await settings(w.maya.userId, w.threadId)
    const link = html.match(/<a [^>]*data-log="chatInfo\.reportGroup"[^>]*>/)![0]
    expect(link).toContain(`href="/messages/${w.threadId}/settings/report"`)
    expect(link).toContain('border-emerald-pearl-line')
    expect(link).toContain('text-emerald-pearl-alert-red')
    expect(link).not.toContain('border-emerald-pearl-alert-red')
    expect(html.match(/chatInfo\.reportGroup/g)).toHaveLength(1)
    expect(html).toMatch(/data-log="chatInfo\.reportGroup"[^>]*>Report<\/a>/)
    const members = await as(w.maya)(listThreadMembers, { path: { threadId: w.threadId } })
    const leave = html.indexOf('data-log="chatInfo.leave"')
    if (members.canLeave) expect(html.indexOf('data-log="chatInfo.reportGroup"')).toBeLessThan(leave)
  })

  it('the host coach does not see Report, and the 1:1 chat keeps its own Report and not this one', async () => {
    const w = await world()
    const host = await settings(w.coach.userId, w.threadId)
    expect(host).not.toContain('chatInfo.reportGroup')
    expect((await as(w.coach)(listThreadMembers, { path: { threadId: w.threadId } })).canReportGroup).toBe(false)
    const direct = await settings(w.maya.userId, w.direct)
    expect(direct).toContain('data-log="chatInfo.report"')
    expect(direct).not.toContain('chatInfo.reportGroup')
    expect((await as(w.maya)(listThreadMembers, { path: { threadId: w.direct } })).canReportGroup).toBe(false)
  })

  it('the reason route for a member shows Spam, Harassment and Something else with a Back to Settings and no free text', async () => {
    const w = await world()
    const html = await report(w.maya.userId, w.threadId)
    expect(html).toContain('>Report<')
    for (const label of ['>Spam<', '>Harassment<', '>Something else<']) expect(html).toContain(label)
    expect(html).toContain(`href="/messages/${w.threadId}/settings"`)
    expect(html).not.toContain('<textarea')
    expect(html).not.toContain('<input')
    expect(html).not.toContain('role="dialog"')
  })

  it('sends the host, a 1:1 chat and a thread that does not exist away without showing reasons', async () => {
    const w = await world()
    expect(await redirectTarget(report(w.coach.userId, w.threadId))).toBe(`/messages/${w.threadId}/settings`)
    expect(await redirectTarget(report(w.maya.userId, w.direct))).toBe(`/messages/${w.direct}/settings`)
    await expect(report(w.rae.userId, w.threadId)).rejects.toThrow('NEXT_NOT_FOUND')
    await expect(report(w.maya.userId, 'cnv_missing')).rejects.toThrow('NEXT_NOT_FOUND')
  })
})

describe('date chat top', () => {
  it('shows the bare class title with date, start time and one count word, never both', async () => {
    const w = await world()
    const dates = ((await as(w.coach)(listThreadDates, { path: { threadId: w.threadId } })) as unknown as { dates: { date: string }[] }).dates
    expect(dates.length).toBeGreaterThan(0)
    const html = await render(w.coach.userId, ThreadPage as never, { params: Promise.resolve({ id: w.threadId }), searchParams: Promise.resolve({ date: dates[0].date }) })
    const pane = html.slice(html.lastIndexOf('<div data-ep-page'))
    const head = pane.slice(0, pane.indexOf('data-log="thread.more"'))
    expect(head).toContain('>Clinic</h1>')
    expect(head).not.toContain('Clinic ·')
    expect(head).toMatch(/(Mon|Tue|Wed|Thu|Fri|Sat|Sun), (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d+ · .* (players|families|player|family)/)
    expect(head.includes('players') && head.includes('families')).toBe(false)
  })
})
