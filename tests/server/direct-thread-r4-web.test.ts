import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'
import { webSession } from '../helpers/web'
import { webCookieName } from '@/web/cookies'
import { db, resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { createBooking, startThread, blockThread, sendMessage } from '@/api/sdk.gen'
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

beforeEach(resetDb)

const ALEX = '/api/photos/pho_' + 'a'.repeat(32)
const MAYA = '/api/photos/pho_' + 'b'.repeat(32)

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await verifySafety(coach)
  const maya = await makeUser('Maya Chen')
  await db.query(`UPDATE users SET avatar_url = $2 WHERE id = $1`, [coach.userId, ALEX])
  await db.query(`UPDATE users SET avatar_url = $2 WHERE id = $1`, [maya.userId, MAYA])
  const series = await makeSeries(coach, { title: 'Clinic', audience: 'all', capacity: 10 })
  await as(maya)(createBooking, { body: { sessionId: series.sessionIds[0] } })
  await db.query(`DELETE FROM messages WHERE kind <> 'text'`)
  const direct = (await as(maya)(startThread, { body: { providerId: coach.providerId } })).threadId
  await as(maya)(sendMessage, { path: { threadId: direct }, body: { body: 'See you Saturday' } })
  await as(coach)(sendMessage, { path: { threadId: direct }, body: { body: 'Great, bring water' } })
  const group = (await as(coach)(startThread, { body: { offeringId: series.offering.id } })).threadId
  await as(coach)(sendMessage, { path: { threadId: group }, body: { body: 'Welcome to the clinic' } })
  const slug = (await db.query<{ slug: string }>(`SELECT slug FROM providers WHERE user_id = $1`, [coach.userId]))[0].slug
  const handle = (await db.query<{ username: string }>(`SELECT username FROM users WHERE id = $1`, [maya.userId]))[0].username
  return { coach, maya, direct, group, slug, handle }
}

async function render(userId: string, page: (p: never) => Promise<unknown>, id: string): Promise<string> {
  const s = await webSession(userId)
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.cookie}` })
  return renderToStaticMarkup((await page({ params: Promise.resolve({ id }), searchParams: Promise.resolve({}) } as never)) as ReactElement)
}
const thread = (userId: string, id: string) => render(userId, ThreadPage as never, id)
const info = (userId: string, id: string) => render(userId, InfoPage as never, id)
const settings = (userId: string, id: string) => render(userId, SettingsPage as never, id)
const headerOf = (html: string) => html.slice(html.lastIndexOf('<div data-ep-page'), html.indexOf('data-log="thread.more"'))
const rows = (html: string) => html.split('<li ').filter((r) => r.includes('data-msg='))

describe('1:1 header', () => {
  it('is Back, portrait, name over @handle and More, with Book only for a bookable peer and no Invite', async () => {
    const w = await world()
    const html = await thread(w.coach.userId, w.direct)
    const header = headerOf(html)
    expect(header).toContain('data-log="thread.back"')
    expect(header).toContain('Maya Chen')
    expect(header).toContain(`@${w.handle}`)
    expect(header.indexOf('Maya Chen')).toBeLessThan(header.indexOf(`@${w.handle}`))
    expect(header).not.toContain('data-log="chat.book"')
    expect(html).not.toContain('Invite to')
    expect(html).toContain('data-log="thread.more"')
  })

  it('keeps the handle and omits the portrait link for a blocked peer', async () => {
    const w = await world()
    await as(w.coach)(blockThread, { path: { threadId: w.direct } })
    const header = headerOf(await thread(w.maya.userId, w.direct))
    expect(header).toContain('Alex Rivera')
    expect(header).toMatch(/@[a-z0-9-]{3,}/)
    expect(header).not.toMatch(/href="\/p\//)
    expect(header).not.toContain(ALEX)
  })
})

describe('1:1 messages', () => {
  it('shows incoming messages with face and name, own rows bare, and the real time under the bubble, on an unboxed surface', async () => {
    const w = await world()
    const html = await thread(w.maya.userId, w.direct)
    const list = rows(html)
    expect(list).toHaveLength(2)
    const [mine, theirs] = list
    expect(mine).toContain('See you Saturday')
    expect(mine).not.toContain('data-log="chat.author"')
    expect(mine).not.toMatch(/>Me</)
    expect(mine).not.toContain(MAYA)
    expect(mine).not.toMatch(/<a [^>]*href=/)
    expect(theirs).toContain('Great, bring water')
    expect(theirs).toMatch(/data-log="chat\.author"[^>]*>Alex Rivera</)
    expect(theirs).toContain(ALEX)
    expect(theirs).toMatch(new RegExp(`<a [^>]*href="/p/${w.slug}"`))
    for (const row of list) expect(row).toMatch(/<time dateTime="[^"]+"[^>]*>\d{1,2}:\d{2} [AP]M<\/time>/)
    const listHtml = html.slice(html.indexOf('<ol '), html.indexOf('>', html.indexOf('<ol ')))
    expect(listHtml).not.toContain('border')
    expect(listHtml).not.toContain('bg-muted')
    expect(listHtml).not.toContain('rounded-lg')
  })

  it('links the coach’s view of an adult client to the existing person page and never the own face', async () => {
    const w = await world()
    const list = rows(await thread(w.coach.userId, w.direct))
    expect(list[0]).toContain(MAYA)
    expect(list[0]).toMatch(new RegExp(`<a [^>]*href="/people/${w.maya.playerId}\\?from=`))
    expect(list[1]).not.toMatch(/<a [^>]*href=/)
  })

  it('drops the peer art and link on messages once either side blocked, keeping name and time', async () => {
    const w = await world()
    await as(w.coach)(blockThread, { path: { threadId: w.direct } })
    const [mine, theirs] = rows(await thread(w.maya.userId, w.direct))
    expect(mine).not.toContain(MAYA)
    expect(theirs).toContain('Alex Rivera')
    expect(theirs).not.toContain(ALEX)
    expect(theirs).not.toMatch(/<a [^>]*href=/)
    expect(theirs).toMatch(/<time /)
  })

  it('gives the group thread the same quiet full-width surface as 1:1, shows each message’s real time, and names the sender in-bubble on group rows', async () => {
    const w = await world()
    const html = await thread(w.maya.userId, w.group)
    expect(html).not.toContain('rounded-lg border bg-muted p-4')
    expect(html).toContain('<ol class="flex-1 space-y-3 overflow-y-auto px-1 py-3"')
    const groupRows = rows(html)
    expect(groupRows.length).toBeGreaterThan(0)
    for (const row of groupRows) expect(row).toMatch(/<time /)
    expect(groupRows.some((r) => r.includes('data-log="chat.author"'))).toBe(true)
    const direct = await thread(w.maya.userId, w.direct)
    expect(direct).toContain('<ol class="flex-1 space-y-3 overflow-y-auto px-1 py-3"')
    expect(rows(direct).some((r) => r.includes('data-log="chat.author"'))).toBe(true)
  })
})

describe('own messages carry no author label', () => {
  it('drops Me above own 1:1 and group bubbles while keeping the time, other authors, and the group portrait only', async () => {
    const w = await world()
    await as(w.maya)(sendMessage, { path: { threadId: w.group }, body: { body: 'Count me in' } })
    const direct = rows(await thread(w.maya.userId, w.direct))
    const ownDirect = direct.find((r) => r.includes('See you Saturday'))!
    expect(ownDirect).not.toMatch(/>Me</)
    expect(ownDirect).not.toContain('data-log="chat.author"')
    expect(ownDirect).toMatch(/<time /)
    expect(ownDirect).not.toContain(MAYA)
    const incoming = direct.find((r) => r.includes('Great, bring water'))!
    expect(incoming).toMatch(/data-log="chat\.author"[^>]*>Alex Rivera</)
    const group = rows(await thread(w.maya.userId, w.group))
    const ownGroup = group.find((r) => r.includes('Count me in'))!
    expect(ownGroup).not.toContain('data-own-portrait')
    expect(ownGroup).toMatch(/<time /)
    expect(ownGroup).not.toMatch(/>Me</)
    expect(ownGroup).not.toContain('data-log="chat.author"')
    const theirs = group.find((r) => r.includes('Welcome to the clinic'))!
    expect(theirs).toContain('Alex Rivera')
    for (const row of group) expect(row).toMatch(/<time /)
  })
})

describe('Book at the top of the 1:1 chat', () => {
  it('opens the peer’s open times for a client of a coach, and stays away otherwise', async () => {
    const w = await world()
    const asMaya = await thread(w.maya.userId, w.direct)
    expect(asMaya).toMatch(/data-log="chat\.book"[^>]*>Book</)
    expect(asMaya).toMatch(/href="\/p\/[^"]+\/book"/)
    const asCoach = await thread(w.coach.userId, w.direct)
    expect(asCoach).not.toContain('data-log="chat.book"')
    const coachInfo = await info(w.coach.userId, w.direct)
    expect(coachInfo).not.toContain('data-log="chat.book"')
    expect(coachInfo).not.toContain('Invite to')
    await as(w.coach)(blockThread, { path: { threadId: w.direct } })
    const blocked = await thread(w.maya.userId, w.direct)
    expect(blocked).not.toContain('data-log="chat.book"')
    const group = await thread(w.coach.userId, w.group)
    expect(group).not.toContain('data-log="chat.book"')
  })
})

describe('Settings header', () => {
  it('is one row for a 1:1 and the group Settings header is unchanged', async () => {
    const w = await world()
    const direct = await settings(w.maya.userId, w.direct)
    expect(direct).toContain('data-log="settings.back"')
    expect(direct).toContain(`href="/messages/${w.direct}"`)
    expect(direct).toMatch(/<h1[^>]*>.*?Settings<\/span>/)
    expect(direct).toContain('data-ep-page')
    expect(direct).toContain('Alex Rivera')
    expect(direct).toContain(ALEX)
    expect(direct).not.toContain('text-3xl')
    expect(direct).toMatch(/<h1[^>]*>.*?<img[^>]*>.*?Settings<\/span>/)
    expect(direct).toContain('data-log="chatInfo.mute"')
    const group = await settings(w.maya.userId, w.group)
    expect(group).toContain('data-ep-page')
    expect(group).not.toMatch(/<h1[^>]*>.*?<img/)
    expect(group).not.toContain('data-log="settings.back"')
  })

  it('omits the photo for a blocked peer', async () => {
    const w = await world()
    await as(w.coach)(blockThread, { path: { threadId: w.direct } })
    const html = await settings(w.maya.userId, w.direct)
    expect(html).toContain('Alex Rivera')
    expect(html).not.toContain(ALEX)
  })
})

describe('1:1 visual polish', () => {
  const tag = (html: string, needle: string) => html.slice(html.lastIndexOf('<', html.indexOf(needle)), html.indexOf('>', html.indexOf(needle)) + 1)

  it('gives the direct header a plain More trigger, no glyph after the name, the title link and a thin divider', async () => {
    const w = await world()
    const html = await thread(w.maya.userId, w.direct)
    const header = headerOf(html)
    const more = tag(html, 'data-log="thread.more"')
    expect(more).toContain('h-11 w-11')
    expect(more).toContain('rounded-full')
    expect(more).toContain('bg-white')
    expect(more).toContain('text-emerald-pearl-fir')
    expect(more).not.toContain('bg-clay-50 ')
    expect(more).not.toContain('bg-clay-100')
    expect(more).toContain('focus-visible:outline-2')
    expect(header).toContain('data-ep-header')
    const link = header.slice(header.indexOf('data-log="chat.info"') - 120, header.indexOf('</a>', header.indexOf('data-log="chat.info"')))
    expect(link).toContain(`href="/messages/${w.direct}/info"`)
    expect(link).toContain('Alex Rivera')
    expect(link).not.toContain('lucide-chevron-right')
    expect(link).not.toContain('<svg')
    expect(header).toContain('lucide-chevron-left')
  })

  it('gives the group header the same plain More trigger and thin divider as 1:1, with the Back link, the title block and the menu items unchanged', async () => {
    const w = await world()
    const html = await thread(w.maya.userId, w.group)
    const more = tag(html, 'data-log="thread.more"')
    expect(more).toContain('rounded-full')
    expect(more).toContain('bg-white')
    expect(more).toContain('text-emerald-pearl-fir')
    expect(more).not.toContain('bg-clay-50 text-clay-500')
    expect(more).not.toContain('rounded-xl')
    expect(more).not.toContain('hover:bg-clay-100')
    const header = headerOf(html)
    expect(header).toContain('data-ep-header')
    expect(header).toContain('data-log="thread.back"')
    expect(header).toContain('lucide-chevron-left')
    for (const log of ['thread.search', 'thread.details', 'thread.settings']) expect(html).toContain(`data-log="${log}"`)
    const direct = headerOf(await thread(w.maya.userId, w.direct))
    expect(direct).toContain('data-ep-header')
  })

  it('draws incoming 1:1 bubbles flat grey and leaves the group bubbles to their own styling', async () => {
    const w = await world()
    const [mine, theirs] = rows(await thread(w.maya.userId, w.direct))
    const bubble = (row: string) => row.slice(row.indexOf('whitespace-pre-wrap') - 40, row.indexOf('>', row.indexOf('whitespace-pre-wrap')))
    expect(bubble(theirs)).toContain('bg-[#F2F4F3] text-emerald-pearl-text-on-white')
    expect(bubble(theirs)).not.toContain('border')
    expect(bubble(theirs)).not.toContain('bg-gray-100')
    expect(bubble(theirs)).toContain('rounded-[18px] px-3 py-2 text-[15px]')
    expect(theirs).toContain('max-w-[78%]')
    expect(bubble(mine)).toContain('bg-emerald-pearl-emerald-green text-white')
    expect(bubble(mine)).not.toContain('border')
    const group = await thread(w.maya.userId, w.group)
    const groupBubbles = rows(group).map(bubble)
    expect(groupBubbles.length).toBeGreaterThan(0)
    for (const b of groupBubbles) {
      expect(b).not.toContain('border-[#E3E3E6]')
      expect(b).toContain('rounded-2xl px-3 py-2')
    }
    expect(headerOf(group)).toContain('data-ep-header')
    expect(group.slice(group.indexOf('<ol'))).not.toContain('rounded-lg border bg-muted p-4')
  })
})

describe('1:1 mobile composer-to-tabs geometry (rendered route)', () => {
  const pane = (html: string) => html.slice(html.lastIndexOf('<div data-ep-page'))
  const frame = (html: string) => /^<div data-ep-page="true" class="([^"]*)"/.exec(pane(html))![1]
  const form = (html: string) => /<form class="([^"]*)"/.exec(pane(html))![1]

  it('renders the 1:1 frame and composer with the measured-bar frame, the 8px mobile padding and the 12px desktop padding, never the 13rem height', async () => {
    const w = await world()
    for (const user of [w.maya, w.coach]) {
      const html = await thread(user.userId, w.direct)
      const classes = frame(html).split(' ')
      for (const token of ['h-[calc(100dvh-var(--tab-bar-height,62px))]', 'flex-col', 'bg-ep-hero', 'md:h-screen']) expect(classes, token).toContain(token)
      expect(frame(html)).not.toMatch(/13rem|safe-area-inset-bottom/)
      expect(form(html).split(' ')).toEqual(['-mx-4', 'flex', 'gap-2', 'border-t', 'border-emerald-pearl-jade-mint/30', 'px-3', 'pb-2', 'pt-2', 'md:pb-3'])
      expect(html).toContain('id="composer"')
      expect(html).toContain('data-log="thread.back"')
    }
  })

  it('keeps the Group frame and composer exactly the same strings, so the two threads share one geometry and nothing else moved', async () => {
    const w = await world()
    const direct = await thread(w.maya.userId, w.direct)
    const group = await thread(w.coach.userId, w.group)
    expect(frame(group)).toBe(frame(direct))
    expect(form(group)).toBe(form(direct))
    expect((direct.match(/<form /g) ?? []).length).toBe(1)
    expect((direct.match(/data-ep-header/g) ?? []).length).toBe(2)
  })
})
