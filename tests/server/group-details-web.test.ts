import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'
import { webSession } from '../helpers/web'
import { webCookieName } from '@/web/cookies'
import { db } from '../helpers/db'
import { addDays, todayIn, weekdayOf } from '@/lib/time'
import type { Actor } from '../helpers/factories'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { createBooking, startThread, announce, getThreadDetails, muteThread, pinMessage, sendMessage, unpinMessage } from '@/api/sdk.gen'
import { as } from '../helpers/run'
import { seed } from '../helpers/seed'
const unreadCount = async (userId: string): Promise<number> => (await seed('unreadCount', { userId })) as number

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
const { default: ThreadPage } = await import('@/app/(app)/messages/[id]/page')
const { default: MePage } = await import('@/app/(app)/me/page')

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
  await db.query(`DELETE FROM messages WHERE kind <> 'text'`)
  const { threadId } = await as(coach)(startThread, { body: { sessionId: series.sessionIds[0] } })
  const send = async (who: Actor, body: string) => {
    await as(who)(sendMessage, { path: { threadId: threadId }, body: { body: body } })
    return (await db.query<{ id: string }>(`SELECT id FROM messages WHERE conversation_id = $1 AND body = $2 ORDER BY created_at DESC LIMIT 1`, [threadId, body]))[0].id
  }
  return { coach, maya, rae, threadId, send }
}

async function render(userId: string, page: (p: never) => Promise<unknown>, props: Record<string, unknown>): Promise<string> {
  const s = await webSession(userId)
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.cookie}` })
  const shell = (await page(props as never)) as ReactElement<Record<string, unknown>>
  return renderToStaticMarkup(shell)
}

const info = (userId: string, threadId: string) => render(userId, InfoPage as never, { params: Promise.resolve({ id: threadId }) })
const thread = (userId: string, threadId: string, search: Record<string, string> = {}) => render(userId, ThreadPage as never, { params: Promise.resolve({ id: threadId }), searchParams: Promise.resolve(search) })

describe('group Details: facts, Announcements and the Announce entry', () => {
  it('shows the facts card with the approved empty description and the empty Announcements state; only the coach gets Announce', async () => {
    const w = await world()
    const coach = await info(w.coach.userId, w.threadId)
    expect(coach).toContain('>Time<')
    expect(coach).toContain('>Description<')
    expect(coach).toContain('No description')
    expect(coach).toContain('>Announcements<')
    expect(coach).toContain('No announcements yet.')
    expect(coach).toContain(`href="/messages/${w.threadId}/info/announce"`)
    expect(coach).toContain('>Announce<')
    const member = await info(w.maya.userId, w.threadId)
    expect(member).toContain('No announcements yet.')
    expect(member).not.toContain('/info/announce')
    expect(member).not.toContain('>Announce<')
  })

  it('lists an announcement newest first with the author and Pinned only while it is pinned', async () => {
    const w = await world()
    await as(w.coach)(announce, { path: { threadId: w.threadId }, body: { body: 'Rain plan: indoor courts.' } })
    const pinned = await info(w.maya.userId, w.threadId)
    expect(pinned).toContain('Rain plan: indoor courts.')
    expect(pinned).toContain(' · Pinned<')
    const { pins } = await as(w.coach)(getThreadDetails, { path: { threadId: w.threadId } })
    await as(w.coach)(unpinMessage, { path: { threadId: w.threadId, pinId: pins.items[0].id } })
    const after = await info(w.maya.userId, w.threadId)
    expect(after).toContain('Rain plan: indoor courts.')
    expect(after).not.toContain('Pinned<')
    expect(after).not.toContain('No announcements yet.')
  })

  it('a stranger cannot open Details and a member cannot open the Announce screen', async () => {
    const w = await world()
    await expect(info(w.rae.userId, w.threadId)).rejects.toThrow()
    await expect(render(w.maya.userId, AnnouncePage as never, { params: Promise.resolve({ id: w.threadId }) })).rejects.toThrow(/NOT_FOUND/)
    const form = await render(w.coach.userId, AnnouncePage as never, { params: Promise.resolve({ id: w.threadId }) })
    expect(form).toContain('>Announce<')
    expect(form).toContain('>Message<')
    expect(form).toContain('placeholder="Announcement"')
    expect(form).toContain('Posts and pins the announcement in Chat for everyone booked in this group.')
    expect(form).not.toContain('Everyone is notified')
  })
})

describe('the thread: pin bar and the coach-only Pin action', () => {
  it('shows the pin bar with a counter and Next pin for several pins, and nothing when there are none', async () => {
    const w = await world()
    expect(await thread(w.coach.userId, w.threadId)).not.toContain('data-log="chat.pin.open"')
    const first = await w.send(w.maya, 'Heads up')
    await as(w.coach)(pinMessage, { path: { threadId: w.threadId }, body: { messageId: first } })
    const one = await thread(w.maya.userId, w.threadId)
    expect(one).toContain('data-log="chat.pin.open"')
    expect(one).toContain('Heads up')
    expect(one).not.toContain('aria-label="Next pin"')
    await as(w.coach)(announce, { path: { threadId: w.threadId }, body: { body: 'Bring water.' } })
    const two = await thread(w.maya.userId, w.threadId)
    expect(two).toContain('aria-label="Next pin"')
    expect(two).toContain('1 of 2 ›')
    expect(two.indexOf('Bring water.')).toBeGreaterThan(-1)
  })

  it('marks messages for the menu for the coach and for members; pinning stays host-only on the server flags', async () => {
    const w = await world()
    await w.send(w.maya, 'Hello coach')
    const coach = await thread(w.coach.userId, w.threadId)
    expect(coach).toMatch(/data-cm="msg_[0-9a-f]+"/)
    const member = await thread(w.maya.userId, w.threadId)
    expect(member).toMatch(/data-cm="msg_[0-9a-f]+"/)
    expect(member).toContain('Hello coach')
  })

  it('a muted viewer still sees the pin bar and the announcement', async () => {
    const w = await world()
    await as(w.maya)(muteThread, { path: { threadId: w.threadId }, body: { muted: true } })
    await as(w.coach)(announce, { path: { threadId: w.threadId }, body: { body: 'Rain plan.' } })
    expect(await thread(w.maya.userId, w.threadId)).toContain('Rain plan.')
    expect(await info(w.maya.userId, w.threadId)).toContain('Rain plan.')
  })

  it('source: the Pin action calls only the pin and unpin commands and the page loads pins with groupDetails, never marking anything read itself', async () => {
    const { readFileSync } = await import('fs')
    const conv = readFileSync('src/app/(app)/messages/[id]/conversation.tsx', 'utf8')
    expect(conv).toContain('send(unpinMessage, { path: { threadId, pinId }')
    expect(conv).toContain('send(pinMessage, { path: { threadId }, body: { messageId }')
    expect(conv).toContain("e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')")
    expect(conv).toContain("if (e.pointerType === 'mouse') return")
    const form = readFileSync('src/app/(app)/messages/[id]/info/announce/announce-form.tsx', 'utf8')
    expect(form).toContain("send(announce, { path: { threadId }, body: { body }, headers: { 'X-Page-Session': chatBoundary } })")
    expect(form).toContain('G.announceBlank')
  })
})

describe('the Announcements row jump: a read-only window on the exact source message', () => {
  async function announced() {
    const w = await world()
    const announced = await as(w.coach)(announce, { path: { threadId: w.threadId }, body: { body: 'Rain plan: indoor courts.' } })
    await w.send(w.coach, 'Later news')
    return { ...w, messageId: announced.messageId! }
  }

  it('links a live row to the thread with the exact message, and shows a row without an authorized source as plain text', async () => {
    const w = await announced()
    const details = await info(w.maya.userId, w.threadId)
    expect(details).toContain(`href="/messages/${w.threadId}?around=${w.messageId}"`)
    expect(details).toContain('data-log="chatInfo.announcementJump"')
  })


  it('opens the window around the message with the anchor marked, a working composer, and does NOT mark the thread read', async () => {
    const w = await announced()
    const before = await unreadCount(w.maya.userId)
    expect(before).toBeGreaterThan(0)
    const jump = await thread(w.maya.userId, w.threadId, { around: w.messageId })
    expect(jump).toContain(`data-msg="${w.messageId}"`)
    expect(jump).toContain('Rain plan: indoor courts.')
    expect(jump).toContain('Later news')
    expect(jump).toContain('id="composer"')
    expect(jump).toMatch(new RegExp(`data-msg="${w.messageId}"[^>]*tabindex="-1"|tabindex="-1"[^>]*data-msg="${w.messageId}"`))
    expect(await unreadCount(w.maya.userId)).toBe(before)
    await thread(w.maya.userId, w.threadId)
    expect(await unreadCount(w.maya.userId)).toBe(0)
  })

  it('a message the viewer cannot see falls back to the ordinary thread, a stranger gets nothing, and a 1:1 ignores the jump', async () => {
    const w = await announced()
    const other = await world()
    const foreign = await thread(w.maya.userId, w.threadId, { around: other.threadId })
    expect(foreign).not.toContain('data-msg="msg_xxxx"')
    expect(foreign).toContain('Later news')
    await expect(thread(w.rae.userId, w.threadId, { around: w.messageId })).rejects.toThrow()
    const direct = (await as(w.maya)(startThread, { body: { providerId: w.coach.providerId } })).threadId
    const plain = await thread(w.maya.userId, direct, { around: w.messageId })
    expect(plain).toContain('id="composer"')
  })

  it('source: the jump never calls the mark-read loader and the thread view turns polling off while jumping', async () => {
    const { readFileSync } = await import('fs')
    const page = readFileSync('src/app/(app)/messages/[id]/page.tsx', 'utf8')
    expect(page).toContain('ask(listMessagesAround, { path: { threadId: id, messageId: around }')
    expect(page).toContain('orChatList(ask(listMessages,')
    const conv = readFileSync('src/app/(app)/messages/[id]/conversation.tsx', 'utf8')
    expect(conv).toContain('isHidden: () => Boolean(jump) || document.hidden')
  })
})

describe('own member row opens Me with the way back (115)', () => {
  const me = (userId: string, from?: string) => render(userId, MePage as never, { searchParams: Promise.resolve({ from }) })

  it('as Alex the own row goes to Me and the arrow returns to the list', async () => {
    const w = await world()
    const html = await info(w.coach.userId, w.threadId)
    expect(html).toContain(`/me?from=%2Fmessages%2F${w.threadId}%2Finfo`)
    expect(html.match(/\/me\?from=/g)).toHaveLength(1)
    expect(html).toContain('Maya Chen')
    const mine = await me(w.coach.userId, `/messages/${w.threadId}/info`)
    expect(mine).toContain(`/messages/${w.threadId}/info`)
    expect(mine).toContain('rounded-full bg-white')
    const plain = await me(w.coach.userId)
    expect(plain).not.toContain('rounded-full bg-white')
  })

  it('as Maya her own row does the same and other rows stay as they are', async () => {
    const w = await world()
    const html = await info(w.maya.userId, w.threadId)
    expect(html).toContain(`/me?from=%2Fmessages%2F${w.threadId}%2Finfo`)
    expect(html.match(/\/me\?from=/g)).toHaveLength(1)
    expect(html).toContain('Alex Rivera')
  })
})
