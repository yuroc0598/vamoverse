import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'
import { createSession } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { db } from '@/server/db'
import { addDays, todayIn, weekdayOf } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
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

const { default: ThreadPage } = await import('@/app/(app)/messages/[id]/page')
const { default: InfoPage } = await import('@/app/(app)/messages/[id]/info/page')
const { default: SettingsPage } = await import('@/app/(app)/messages/[id]/settings/page')
const { default: NotificationsPage } = await import('@/app/(app)/messages/[id]/info/notifications/page')
const { default: PostingPage } = await import('@/app/(app)/messages/[id]/info/posting/page')
const { default: AnnouncePage } = await import('@/app/(app)/messages/[id]/info/announce/page')

beforeEach(resetDb)

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await verifySafety(coach)
  const [maya, rae] = await Promise.all([makeUser('Maya Chen'), makeUser('Rae Outsider')])
  const series = await makeSeries(coach, {
    title: 'Clinic', audience: 'all', capacity: 10, repeatWeekdays: [weekdayOf(addDays(todayIn('America/Los_Angeles'), 2))],
    endDate: addDays(todayIn('America/Los_Angeles'), 30), startTime: '18:00',
  })
  await as(maya)('bookings.create', { sessionId: series.sessionIds[0] })
  const { threadId } = await as(coach)('messages.start', { offeringId: series.offering.id })
  const direct = (await as(maya)('messages.start', { providerId: coach.providerId })).threadId
  return { coach, maya, rae, threadId, direct }
}

async function render(userId: string | null, page: (p: never) => Promise<unknown>, props: Record<string, unknown>): Promise<string> {
  if (userId) {
    const s = await createSession(db, userId, 'web')
    request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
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

const menuHrefs = (html: string) => [...html.matchAll(/<a [^>]*data-log="(thread\.(?:search|details|settings))"[^>]*>/g)].map((m) => [m[1], m[0].match(/href="([^"]+)"/)![1]])

describe('group chat More menu: separate Details and Settings entries', () => {
  it('lists Search, Details then Settings with their own destinations', async () => {
    const w = await world()
    for (const who of [w.maya, w.coach]) {
      const html = await thread(who.userId, w.threadId)
      expect(menuHrefs(html)).toEqual([['thread.search', `/messages/${w.threadId}/search`], ['thread.details', `/messages/${w.threadId}/info`], ['thread.settings', `/messages/${w.threadId}/settings`]])
      const panel = html.slice(html.indexOf('data-log="thread.more"'))
      expect(panel).toMatch(/>Search<\/a>/)
      expect(panel.indexOf('>Search<')).toBeLessThan(panel.indexOf('>Details<'))
      expect(panel).toMatch(/>Details<\/a>/)
      expect(panel).toMatch(/>Settings<\/a>/)
      expect(panel).not.toMatch(/>(Leave|Archive|Report)</)
    }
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
      expect(html).toContain('Members ·')
      for (const gone of ['chatInfo.notifications', 'chatInfo.showName', 'chatInfo.leave', 'chatInfo.mode', 'Who can post', '>Notifications<', 'chatInfo.mute', 'chatInfo.block', 'chatInfo.report']) expect(html).not.toContain(gone)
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
  it('a member sees Notifications, Show name and the existing Leave outcome; none of the Details content', async () => {
    const w = await world()
    const html = await settings(w.maya.userId, w.threadId)
    const members = await as(w.maya)('messages.members', { threadId: w.threadId })
    expect(html).toContain('>Settings<')
    expect(html).toContain(`href="/messages/${w.threadId}/info/notifications"`)
    expect(html).toContain('data-log="chatInfo.showName"')
    expect(html).toMatch(/role="switch"[^>]*data-log="chatInfo\.showName"[^>]*>(<span[^>]*>)?Show my name and photo in this group</)
    expect(html).not.toContain('>Show my name and photo<')
    expect(html).not.toContain('chatInfo.mode')
    expect(html).not.toContain('chatInfo.mute"')
    expect(html).not.toContain('chatInfo.block')
    expect(html).not.toContain('chatInfo.report')
    if (members.canLeave) expect(html).toContain('data-log="chatInfo.leave"')
    else expect(html).toContain(members.leaveReason)
    for (const detail of ['>Announcements<', 'Members ·', '>Time<', '/info/announce']) expect(html).not.toContain(detail)
    expect(html).toContain(`href="/messages/${w.threadId}"`)
  })

  it('the coach sees Who can post and no Show name', async () => {
    const w = await world()
    const html = await settings(w.coach.userId, w.threadId)
    expect(html).not.toContain('chatInfo.mode')
    expect(html).not.toContain('chatInfo.showName')
    expect(html).not.toContain('Who can post')
    const row = /<a [^>]*data-log="chatInfo\.posting"[^>]*><span[^>]*>Who can send messages<\/span><span[^>]*><span[^>]*>Everyone<\/span><svg/.exec(html)?.[0] ?? ''
    expect(row).toContain(`href="/messages/${w.threadId}/info/posting"`)
    expect(html.indexOf('data-log="chatInfo.notifications"')).toBeLessThan(html.indexOf('data-log="chatInfo.posting"'))
  })

  it('shows the current mode on the Who can send messages row, then offers Everyone before Only me on its own screen with Back to Settings', async () => {
    const w = await world()
    const page = await posting(w.coach.userId, w.threadId)
    expect(page).toContain('>Who can send messages<')
    expect(page).toContain(`href="/messages/${w.threadId}/settings"`)
    expect(page).toContain('role="radiogroup"')
    expect(page.indexOf('data-log="chatInfo.mode.chat"')).toBeLessThan(page.indexOf('data-log="chatInfo.mode.announcement"'))
    expect(page).toMatch(/role="radio" aria-checked="true"[^>]*data-log="chatInfo\.mode\.chat"[^>]*>.*?<span>Everyone<\/span><span[^>]*>✓<\/span>/)
    expect(page).toMatch(/role="radio" aria-checked="false"[^>]*data-log="chatInfo\.mode\.announcement"[^>]*>.*?<span>Only me<\/span><\/button>/)
    await as(w.coach)('messages.setMode', { threadId: w.threadId, mode: 'announcement' })
    const after = await posting(w.coach.userId, w.threadId)
    expect(after).toMatch(/aria-checked="true"[^>]*data-log="chatInfo\.mode\.announcement"[^>]*>.*?<span>Only me<\/span><span[^>]*>✓<\/span>/)
    expect(after).toMatch(/aria-checked="false"[^>]*data-log="chatInfo\.mode\.chat"[^>]*>.*?<span>Everyone<\/span><\/button>/)
    expect(await settings(w.coach.userId, w.threadId)).toMatch(/<a [^>]*data-log="chatInfo\.posting"[^>]*><span[^>]*>Who can send messages<\/span><span[^>]*><span[^>]*>Only me<\/span><svg/)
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

  it('gives the coach on mobile one compact header with one accessible Back, the clinic subtitle, a local divider and summaries below the labels, with the desktop classes of the old layout kept', async () => {
    const w = await world()
    const html = await settings(w.coach.userId, w.threadId)
    expect(html).toContain('max-md:border-b max-md:border-[#e3e3e6]')
    expect(html).toContain('md:contents md:space-y-5')
    expect(html).toContain('max-md:space-y-3')
    const back = [...html.matchAll(/<a class="flex h-11 w-11 shrink-0[^"]*" href="\/messages\/[^"]+">(.*?)<\/a>/g)]
    expect(back).toHaveLength(1)
    expect(back[0][0]).toContain(`href="/messages/${w.threadId}"`)
    expect(back[0][0]).toContain('md:-my-2 md:-ml-1 md:h-auto md:min-h-11 md:w-fit md:justify-start md:gap-0.5 md:pr-3 md:text-sm md:font-medium md:hover:underline')
    expect(back[0][0]).toContain('<span class="sr-only md:not-sr-only">')
    expect(html).toMatch(/<h1 class="[^"]*max-md:text-\[17px\][^"]*md:text-3xl[^"]*">Settings<\/h1>/)
    expect(html).toMatch(/<p class="[^"]*max-md:text-\[13px\][^"]*md:truncate md:text-sm[^"]*">[^<]+<\/p>/)
    expect((html.match(/<h1/g) ?? []).length).toBe(1)
    const notifications = /<a [^>]*data-log="chatInfo\.notifications"[^>]*>.*?<\/a>/.exec(html)?.[0] ?? ''
    expect(notifications).toContain('max-md:grid')
    expect(notifications).toContain('max-md:grid-cols-[minmax(0,1fr)_auto]')
    expect(notifications).toContain('max-md:contents')
    expect(notifications).toContain('max-md:col-start-1 max-md:row-start-2 max-md:text-[13px] max-md:font-normal')
    expect(notifications).toContain('max-md:col-start-2 max-md:row-span-2 max-md:row-start-1 max-md:self-center')
    expect((notifications.match(/>All</g) ?? []).length).toBe(1)
    expect(html).toContain('max-md:rounded-xl max-md:border-[#e5e7eb]')
  })

  it('leaves the member Settings page exactly as it was: the text Back link, the large title and the right-hand value, with no mobile override', async () => {
    const w = await world()
    const html = await settings(w.maya.userId, w.threadId)
    expect(html).not.toContain('max-md:')
    expect(html).toMatch(/<h1 class="text-3xl font-bold">Settings<\/h1>/)
    expect(html).toMatch(/<p class="truncate text-sm text-muted-foreground">/)
    expect(html).toMatch(/<a [^>]*data-log="chatInfo\.notifications"[^>]*>Notifications<span class="flex items-center gap-1 text-muted-foreground">All<svg/)
    expect(html).toContain(`href="/messages/${w.threadId}"`)
  })

  it('draws the posting screen for the coach with one compact Back, a single-line title, leading circular marks and a warm outlined selected row, keeping the desktop check', async () => {
    const w = await world()
    const page = await posting(w.coach.userId, w.threadId)
    expect(page).toContain('max-md:border-b max-md:border-[#e3e3e6]')
    const back = [...page.matchAll(/<a class="flex h-11 w-11 shrink-0[^"]*" href="[^"]+\/settings">/g)]
    expect(back).toHaveLength(1)
    expect(page).toContain('<span class="sr-only md:not-sr-only">Settings</span>')
    expect(page).toMatch(/<h1 class="[^"]*max-md:text-\[17px\][^"]*md:text-3xl[^"]*">Who can send messages<\/h1>/)
    expect(page).toContain('max-md:rounded-xl max-md:border-[#e5e7eb]')
    expect(page).toContain('max-md:border-[#c2410c] max-md:bg-[#fff1e8]')
    expect(page).toContain('max-md:border-[#e5e7eb] max-md:bg-white')
    expect((page.match(/rounded-full border-\[1\.5px\] md:hidden/g) ?? []).length).toBe(2)
    expect((page.match(/border-\[#c2410c\] bg-\[#c2410c\] text-white/g) ?? []).length).toBe(1)
    expect((page.match(/<svg[^>]*lucide-check/g) ?? []).length).toBe(1)
    expect(page).toContain('class="text-clay-600 max-md:hidden"')
    expect((page.match(/role="radio"/g) ?? []).length).toBe(2)
    expect((page.match(/aria-checked="true"/g) ?? []).length).toBe(1)
    expect(page).toContain('max-md:focus-visible:outline-[#9a3412]')
    expect(page.indexOf('data-log="chatInfo.mode.chat"')).toBeLessThan(page.indexOf('data-log="chatInfo.mode.announcement"'))
  })
})
