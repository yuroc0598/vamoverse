import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'
import { webSession } from '../helpers/web'
import { webCookieName } from '@/web/cookies'
import { db } from '../helpers/db'
import { addDays, todayIn, weekdayOf } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { createBooking, startThread, updateThreadNotifications } from '@/api/sdk.gen'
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
const { default: SettingsPage } = await import('@/app/(app)/messages/[id]/settings/page')
const { default: NotificationsPage } = await import('@/app/(app)/messages/[id]/info/notifications/page')

beforeEach(resetDb)

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await verifySafety(coach)
  const maya = await makeUser('Maya Chen')
  const series = await makeSeries(coach, {
    title: 'Clinic', audience: 'all', capacity: 10, repeatWeekdays: [weekdayOf(addDays(todayIn('America/Los_Angeles'), 2))],
    endDate: addDays(todayIn('America/Los_Angeles'), 30), startTime: '18:00',
  })
  await as(maya)(createBooking, { body: { sessionId: series.sessionIds[0] } })
  const { threadId } = await as(coach)(startThread, { body: { sessionId: series.sessionIds[0] } })
  const direct = (await as(maya)(startThread, { body: { providerId: coach.providerId } })).threadId
  return { coach, maya, threadId, direct }
}

async function render(userId: string, page: (p: never) => Promise<unknown>, id: string): Promise<string> {
  const s = await webSession(userId)
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.cookie}` })
  return renderToStaticMarkup((await page({ params: Promise.resolve({ id }) } as never)) as ReactElement)
}

const checked = (label: string) => new RegExp(`role="radio" aria-checked="true"(?:(?!</button>)[\\s\\S])*?<svg(?:(?!</button>)[\\s\\S])*?<span>${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}</span>`)

describe('group Settings → Notifications', () => {
  it('the group Settings page shows a Notifications row with the current preference and keeps the plain Mute switch for a 1:1', async () => {
    const w = await world()
    const group = await render(w.maya.userId, SettingsPage as never, w.threadId)
    expect(group).toContain(`href="/messages/${w.threadId}/info/notifications"`)
    expect(group).toContain('>Notifications<')
    expect(group).toMatch(/Notifications<\/span><span class="contents"><span[^>]*>All</)
    expect(group).not.toContain('data-log="chatInfo.mute"')
    const direct = await render(w.maya.userId, InfoPage as never, w.direct)
    expect(direct).toContain('data-log="chatInfo.mute"')
    expect(direct).not.toContain('/info/notifications')
    expect(await render(w.maya.userId, InfoPage as never, w.threadId)).not.toContain('/info/notifications')
  })

  it('shows the effective state for each tier and for any mute, with the approved labels and duration choices', async () => {
    const w = await world()
    const state = async () => render(w.maya.userId, NotificationsPage as never, w.threadId)
    const fresh = await state()
    expect(fresh).toContain('>Notifications<')
    expect(fresh).toContain(`href="/messages/${w.threadId}/settings"`)
    expect(fresh).not.toContain(`href="/messages/${w.threadId}/info"`)
    for (const label of ['All', 'Only @mentions', 'Updates only', 'Mute']) expect(fresh).toContain(label)
    expect(fresh).toMatch(checked('All'))
    expect(fresh).not.toContain('>1 hour<')
    await as(w.maya)(updateThreadNotifications, { path: { threadId: w.threadId }, body: { tier: 'mentions' } })
    expect(await state()).toMatch(checked('Only @mentions'))
    await as(w.maya)(updateThreadNotifications, { path: { threadId: w.threadId }, body: { tier: 'updates' } })
    expect(await state()).toMatch(checked('Updates only'))
    await as(w.maya)(updateThreadNotifications, { path: { threadId: w.threadId }, body: { mute: '1h' } })
    const muted = await state()
    expect(muted).toMatch(checked('Mute'))
    for (const label of ['1 hour', '8 hours', '1 week', 'Always']) expect(muted).toContain(`>${label}<`)
    expect(muted).toMatch(checked('1 hour'))
    for (const [mute, label] of [['1h', '1 hour'], ['8h', '8 hours'], ['1w', '1 week'], ['always', 'Always']] as const) {
      await as(w.maya)(updateThreadNotifications, { path: { threadId: w.threadId }, body: { mute: mute } })
      expect(await render(w.maya.userId, SettingsPage as never, w.threadId)).toMatch(new RegExp(`Notifications</span><span class="contents"><span[^>]*>Muted · ${label}<`))
    }
    await as(w.maya)(updateThreadNotifications, { path: { threadId: w.threadId }, body: { mute: '1h' } })
    await as(w.maya)(updateThreadNotifications, { path: { threadId: w.threadId }, body: { tier: 'all' } })
    expect(await state()).toMatch(checked('All'))
  })

  it('an expired timed mute reads as All, and the Notifications screen is not available for a 1:1 (its Settings page is the Mute switch)', async () => {
    const w = await world()
    await as(w.maya)(updateThreadNotifications, { path: { threadId: w.threadId }, body: { mute: '1h' } })
    await db.query(`UPDATE conversation_members SET mute_until = now() - interval '1 minute' WHERE conversation_id = $1`, [w.threadId])
    expect(await render(w.maya.userId, NotificationsPage as never, w.threadId)).toMatch(checked('All'))
    await expect(render(w.maya.userId, NotificationsPage as never, w.direct)).rejects.toThrow(/NOT_FOUND/)
    expect(await render(w.maya.userId, SettingsPage as never, w.direct)).toContain('chatInfo.mute')
  })

  it('source: the screen sends exactly one of tier or mute, never the mute switch of a 1:1 for a group, and shows no remaining-time label', async () => {
    const { readFileSync } = await import('fs')
    const form = readFileSync('src/app/(app)/messages/[id]/info/notifications/notifications-form.tsx', 'utf8')
    expect(form).toContain("send(updateThreadNotifications, { path: { threadId }, body: 'tier' in pick ? { tier: pick.tier } : { mute: pick.mute }")
    expect(form).not.toContain('muteThread')
    expect(form).not.toMatch(/muteUntil|until|remaining/i)
    expect(form).not.toMatch(/ disabled=\{/)
  })
})
