import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'
import { createSession } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { db } from '@/server/db'
import { addDays, todayIn, weekdayOf } from '@/lib/time'
import { CHAT_LABELS, ADULT_GROUP_COPY } from '@/lib/format'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

const state = vi.hoisted(() => ({
  headers: new Headers(),
  calls: [] as string[],
  adult: null as null | { admin: boolean; mode: 'chat' | 'announcement'; canLeave: boolean },
}))
vi.mock('next/headers', () => ({
  headers: async () => state.headers,
  cookies: async () => {
    const pairs = (state.headers.get('cookie') ?? '').split(';').map((c) => c.trim().split('=')).filter(([k]) => k)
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
vi.mock('@/web/ask', async (original) => {
  const real = await original<typeof import('@/web/ask')>()
  const { getBookingDraft, getThreadDetails, listMessages, listThreadMembers } = await import('@/api/sdk.gen')
  const names = new Map<unknown, string>([
    [listMessages, 'messages.read'],
    [listThreadMembers, 'messages.members'],
    [getThreadDetails, 'messages.groupDetails'],
    [getBookingDraft, 'messages.bookingDraft'],
  ])
  return {
    ...real,
    ask: (async (operation: unknown, wish: unknown) => {
      state.calls.push(names.get(operation) ?? 'messages.unknown')
      const out = await (real.ask as (operation: unknown, wish: unknown) => Promise<unknown>)(operation, wish)
      if (!state.adult) return out
      const shape = state.adult
      if (operation === listMessages) {
        const r = out as { thread: Record<string, unknown> }
        return { ...r, thread: { ...r.thread, kind: 'adult_group', coach: false, mode: shape.mode, bookThemIn: null, replyPrivately: null, ...(shape.admin ? { admin: true } : {}) } }
      }
      if (operation === listThreadMembers) {
        const r = out as { members: Record<string, unknown>[] }
        const members = r.members.map((m, i) => ({ ...m, coach: false, ref: `ref_${i}_opaque`, admin: i === 0, profile: null }))
        return { ...r, members, canLeave: shape.canLeave, leaveReason: null }
      }
      return out
    }) as typeof real.ask,
  }
})

const { default: InfoPage } = await import('@/app/(app)/messages/[id]/info/page')
const { default: SettingsPage } = await import('@/app/(app)/messages/[id]/settings/page')

beforeEach(async () => {
  await resetDb()
  state.calls = []
  state.adult = null
})

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await verifySafety(coach)
  const [maya, noah] = await Promise.all([makeUser('Maya Chen'), makeUser('Noah Park')])
  const series = await makeSeries(coach, {
    title: 'Clinic', audience: 'all', capacity: 10, repeatWeekdays: [weekdayOf(addDays(todayIn('America/Los_Angeles'), 2))],
    endDate: addDays(todayIn('America/Los_Angeles'), 30), startTime: '18:00',
  })
  await as(maya)('bookings.create', { sessionId: series.sessionIds[0] })
  await as(noah)('bookings.create', { sessionId: series.sessionIds[0] })
  const { threadId } = await as(coach)('messages.start', { sessionId: series.sessionIds[0] })
  return { coach, maya, noah, threadId }
}

async function render(userId: string, page: unknown, id: string): Promise<string> {
  const s = await createSession(db, userId, 'web')
  state.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
  state.calls = []
  return renderToStaticMarkup(((await (page as (p: never) => Promise<unknown>)({ params: Promise.resolve({ id }) } as never)) as ReactElement))
}

const occurrences = (text: string, needle: string) => text.split(needle).length - 1

describe('standalone group Details', () => {
  it('shows the Admin marker on the server-marked member and never calls the event and lesson details read', async () => {
    const w = await world()
    state.adult = { admin: false, mode: 'chat', canLeave: true }
    const html = await render(w.maya.userId, InfoPage, w.threadId)
    expect(state.calls).toContain('messages.members')
    expect(state.calls).not.toContain('messages.groupDetails')
    expect(occurrences(html, ` · ${ADULT_GROUP_COPY.admin}<`)).toBe(1)
    expect(html).not.toContain('Coach<')
    expect(html).not.toContain(`>${ADULT_GROUP_COPY.rename}<`)
    expect(html).not.toContain('>Announcements<')
    expect(html).not.toContain('>Time<')
    expect(html).not.toContain('No description')
    for (const id of [w.coach.userId, w.maya.userId, w.noah.userId]) expect(html).not.toContain(id)
  })

  it('offers Rename to the current admin only', async () => {
    const w = await world()
    state.adult = { admin: true, mode: 'chat', canLeave: true }
    const admin = await render(w.coach.userId, InfoPage, w.threadId)
    expect(admin).toContain(`>${ADULT_GROUP_COPY.rename}<`)
    expect(admin).not.toContain('>Announce<')
    state.adult = { admin: false, mode: 'chat', canLeave: true }
    const member = await render(w.coach.userId, InfoPage, w.threadId)
    expect(member).not.toContain(`>${ADULT_GROUP_COPY.rename}<`)
  })

  it('a provider who is a plain member of a standalone group gets no coach look and no coach tools', async () => {
    const w = await world()
    state.adult = { admin: false, mode: 'chat', canLeave: true }
    const html = await render(w.coach.userId, InfoPage, w.threadId)
    expect(html).not.toContain('Coach<')
    expect(html).not.toContain('Book')
    expect(html).not.toContain('Invite')
  })

  it('an existing lesson group keeps its details read and shows no standalone controls', async () => {
    const w = await world()
    const html = await render(w.coach.userId, InfoPage, w.threadId)
    expect(state.calls).toContain('messages.groupDetails')
    expect(html).toContain('>Announcements<')
    expect(html).not.toContain(`>${ADULT_GROUP_COPY.rename}<`)
    expect(html).not.toContain(` · ${ADULT_GROUP_COPY.admin}<`)
  })
})

describe('standalone group Settings', () => {
  it('gives an ordinary member notifications, the name and photo choice and Leave group, and no admin controls', async () => {
    const w = await world()
    state.adult = { admin: false, mode: 'chat', canLeave: true }
    const html = await render(w.maya.userId, SettingsPage, w.threadId)
    expect(html).toContain(CHAT_LABELS.showName)
    expect(html).toContain('Notifications')
    expect(html).toContain(`>${ADULT_GROUP_COPY.leaveGroup}<`)
    expect(html).not.toContain(ADULT_GROUP_COPY.posting)
    expect(html).not.toContain(`>${ADULT_GROUP_COPY.addPeople}<`)
    expect(html).not.toContain(`>${ADULT_GROUP_COPY.removeMember}<`)
    expect(html).not.toContain('Block')
    expect(html).not.toContain('data-log="chatInfo.report"')
    expect(html).toMatch(/data-log="chatInfo\.reportGroup"[^>]*>Report<\/a>/)
  })

  it('gives the admin posting, Add people, remove for others only and Leave group', async () => {
    const w = await world()
    state.adult = { admin: true, mode: 'announcement', canLeave: true }
    const off = await render(w.coach.userId, SettingsPage, w.threadId)
    expect(off).toContain(ADULT_GROUP_COPY.posting)
    expect(off).toMatch(/role="radio" aria-checked="true"[^>]*>(?:<svg[^>]*>.*?<\/svg>)?Only me</)
    expect(off).toMatch(/role="radio" aria-checked="false"[^>]*>Everyone</)
    expect(occurrences(off, `>${ADULT_GROUP_COPY.removeMember}<`)).toBe(2)
    expect(off).toContain(`>${ADULT_GROUP_COPY.leaveGroup}<`)
    expect(off).toContain(`>${ADULT_GROUP_COPY.addPeople}<`)
    expect(off).not.toContain('chatInfo.reportGroup')
  })

  it('the admin can Leave too, and nobody sees Leave when the server says they cannot', async () => {
    const w = await world()
    state.adult = { admin: true, mode: 'chat', canLeave: true }
    expect(await render(w.coach.userId, SettingsPage, w.threadId)).toContain(`>${ADULT_GROUP_COPY.leaveGroup}<`)
    state.adult = { admin: true, mode: 'chat', canLeave: false }
    expect(await render(w.coach.userId, SettingsPage, w.threadId)).not.toContain(`>${ADULT_GROUP_COPY.leaveGroup}<`)
  })

  it('draws the admin controls on the Emerald page: Posting as chips, Leave as a red text button, and no earlier clay, gray or red-700 styling', async () => {
    const w = await world()
    state.adult = { admin: true, mode: 'chat', canLeave: true }
    const html = await render(w.coach.userId, SettingsPage, w.threadId)
    expect(html).toContain('data-ep-page')
    expect(html).toMatch(/role="radio" aria-checked="true"[^>]*data-log="chatInfo\.mode\.chat"[^>]*class="[^"]*bg-emerald-pearl-emerald-green[^"]*text-white/)
    expect(html).toMatch(/role="radio" aria-checked="false"[^>]*data-log="chatInfo\.mode\.announcement"[^>]*class="[^"]*bg-emerald-pearl-pearl-white/)
    expect(html).toMatch(/class="[^"]*text-emerald-pearl-alert-red[^"]*"[^>]*data-log="chatInfo\.leave"/)
    expect(html).not.toMatch(/\bclay-|text-red-700|bg-gray-|text-muted-foreground/)
  })

  it('never calls the event and lesson details read or shows the lesson posting page link', async () => {
    const w = await world()
    state.adult = { admin: true, mode: 'chat', canLeave: true }
    const html = await render(w.coach.userId, SettingsPage, w.threadId)
    expect(state.calls).not.toContain('messages.groupDetails')
    expect(html).not.toContain('/info/posting')
    for (const id of [w.coach.userId, w.maya.userId, w.noah.userId]) expect(html).not.toContain(id)
  })

  it('a lesson group keeps its exact controls: the coach posting page and no standalone controls', async () => {
    const w = await world()
    const coach = await render(w.coach.userId, SettingsPage, w.threadId)
    expect(coach).toContain('/info/posting')
    expect(coach).not.toContain(ADULT_GROUP_COPY.posting)
    expect(coach).not.toContain(`>${ADULT_GROUP_COPY.removeMember}<`)
    const member = await render(w.maya.userId, SettingsPage, w.threadId)
    expect(member).toContain(CHAT_LABELS.showName)
    expect(member).not.toContain(ADULT_GROUP_COPY.posting)
  })
})
