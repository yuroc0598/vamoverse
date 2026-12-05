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
    const row = /<a [^>]*data-log="chatInfo\.posting"[^>]*>Who can send messages<span[^>]*>Everyone<svg/.exec(html)?.[0] ?? ''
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
    expect(page).toMatch(/role="radio" aria-checked="true"[^>]*data-log="chatInfo\.mode\.chat"[^>]*>Everyone<span[^>]*>✓</)
    expect(page).toMatch(/role="radio" aria-checked="false"[^>]*data-log="chatInfo\.mode\.announcement"[^>]*>Only me</)
    await as(w.coach)('messages.setMode', { threadId: w.threadId, mode: 'announcement' })
    const after = await posting(w.coach.userId, w.threadId)
    expect(after).toMatch(/aria-checked="true"[^>]*data-log="chatInfo\.mode\.announcement"[^>]*>Only me<span/)
    expect(after).toMatch(/aria-checked="false"[^>]*data-log="chatInfo\.mode\.chat"[^>]*>Everyone</)
    expect(await settings(w.coach.userId, w.threadId)).toMatch(/<a [^>]*data-log="chatInfo\.posting"[^>]*>Who can send messages<span[^>]*>Only me<svg/)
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
})
