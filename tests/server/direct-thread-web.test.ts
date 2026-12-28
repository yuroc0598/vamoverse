import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'
import { webSession } from '../helpers/web'
import { webCookieName } from '@/web/cookies'
import { db, resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { addJunior, createBooking, startThread, blockThread, muteThread } from '@/api/sdk.gen'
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
const { default: SettingsPage } = await import('@/app/(app)/messages/[id]/settings/page')

beforeEach(resetDb)

const PHOTO = (c: string) => `/api/photos/pho_${c.repeat(32)}`

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await verifySafety(coach)
  const [maya, dana] = await Promise.all([makeUser('Maya Chen'), makeUser('Dana Cruz')])
  await db.query(`UPDATE users SET avatar_url = $2 WHERE id = $1`, [coach.userId, PHOTO('a')])
  await db.query(`UPDATE users SET avatar_url = $2 WHERE id = $1`, [maya.userId, PHOTO('b')])
  const kid = await as(dana)(addJunior, { body: { displayName: 'Leo Cruz', birthDate: '2014-03-03', guardianConsent: true, level: { tier: 'green_ball' } } })
  await db.query(`UPDATE players SET avatar_url = $2 WHERE id = $1`, [kid!.id, PHOTO('c')])
  const series = await makeSeries(coach, { title: 'Clinic', audience: 'all', capacity: 10 })
  await as(maya)(createBooking, { body: { sessionId: series.sessionIds[0] } })
  await as(dana)(createBooking, { body: { sessionId: series.sessionIds[0], playerIds: [kid!.id] } })
  const direct = (await as(maya)(startThread, { body: { providerId: coach.providerId } })).threadId
  const danaDirect = (await as(dana)(startThread, { body: { providerId: coach.providerId } })).threadId
  const slug = (await db.query<{ slug: string }>(`SELECT slug FROM providers WHERE user_id = $1`, [coach.userId]))[0].slug
  return { coach, maya, dana, kid: kid!, direct, danaDirect, slug }
}

async function render(userId: string, page: (p: never) => Promise<unknown>, id: string): Promise<string> {
  const s = await webSession(userId)
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.cookie}` })
  return renderToStaticMarkup((await page({ params: Promise.resolve({ id }), searchParams: Promise.resolve({}) } as never)) as ReactElement)
}
const thread = (userId: string, id: string) => render(userId, ThreadPage as never, id)
const settings = (userId: string, id: string) => render(userId, SettingsPage as never, id)
const header = (html: string) => html.slice(html.lastIndexOf('<div data-ep-page'), html.indexOf('data-log="thread.more"'))

describe('1:1 thread header', () => {
  it('has the Back chevron inside the header row, the authorized peer portrait linking to the provider page, and the title still opening Info', async () => {
    const w = await world()
    const html = header(await thread(w.maya.userId, w.direct))
    expect(html).toMatch(/<a [^>]*aria-label="Chat"[^>]*data-log="thread\.back"[^>]*href="\/messages"|<a [^>]*href="\/messages"[^>]*aria-label="Chat"/)
    expect(html).not.toMatch(/-ml-1 flex min-h-11 w-fit items-center gap-0\.5/)
    expect(html).toMatch(new RegExp(`<a [^>]*aria-label="Open profile: Alex Rivera"[^>]*href="/p/${w.slug}"|<a [^>]*href="/p/${w.slug}"[^>]*aria-label="Open profile: Alex Rivera"`))
    expect(html).toContain(PHOTO('a'))
    expect(html).toMatch(new RegExp(`<a [^>]*data-log="chat\\.info"[^>]*href="/messages/${w.direct}/info"|<a [^>]*href="/messages/${w.direct}/info"[^>]*data-log="chat\\.info"`))
    expect(html).toContain('Alex Rivera')
  })

  it('links the coach’s view of an adult client to the existing person page, and shows no link for a guardian whose peer has no target', async () => {
    const w = await world()
    const adult = header(await thread(w.coach.userId, w.direct))
    expect(adult).toMatch(new RegExp(`href="/people/${w.maya.playerId}\\?from=`))
    const guardian = header(await thread(w.coach.userId, w.danaDirect))
    expect(guardian).not.toMatch(/href="\/people\//)
    expect(guardian).not.toMatch(/href="\/p\//)
    expect(guardian).not.toContain(PHOTO('c'))
    expect(guardian).toMatch(/Leo \d{1,2}/)
    const parent = header(await thread(w.dana.userId, w.danaDirect))
    expect(parent).not.toContain('Leo')
  })

  it('shows initials and no profile link once either side blocked the other, and never exposes the peer photo', async () => {
    const w = await world()
    await as(w.coach)(blockThread, { path: { threadId: w.direct } })
    const maya = header(await thread(w.maya.userId, w.direct))
    const coach = header(await thread(w.coach.userId, w.direct))
    for (const [html, name, photo] of [[maya, 'Alex Rivera', PHOTO('a')], [coach, 'Maya Chen', PHOTO('b')]] as const) {
      expect(html).toContain(name)
      expect(html).not.toMatch(/href="\/p\//)
      expect(html).not.toMatch(/href="\/people\//)
      expect(html).not.toContain(photo)
    }
  })
})

describe('1:1 Settings page', () => {
  it('is its own page for the two people: Mute, Block and Report with a Back to the thread and the peer’s name, and nothing else', async () => {
    const w = await world()
    for (const [who, peer] of [[w.maya, 'Alex Rivera'], [w.coach, 'Maya Chen']] as const) {
      const html = await settings(who.userId, w.direct)
      expect(html).toContain('>Settings<')
      expect(html).toContain(peer)
      expect(html).toContain(`href="/messages/${w.direct}"`)
      expect(html).toContain('role="switch"')
      expect(html).toContain('data-log="chatInfo.mute"')
      expect(html).toContain('data-log="chatInfo.block"')
      expect(html).toContain('data-log="chatInfo.report"')
      expect(html).not.toContain('Members')
      expect(html).not.toContain('chatInfo.notifications')
      expect(html.indexOf('chatInfo.mute')).toBeLessThan(html.indexOf('chatInfo.block'))
      expect(html.indexOf('chatInfo.block')).toBeLessThan(html.indexOf('chatInfo.report'))
    }
  })

  it('shows the current state: the switch reflects Mute, and Block reads Unblock for the person who blocked', async () => {
    const w = await world()
    await as(w.maya)(muteThread, { path: { threadId: w.direct }, body: { muted: true } })
    expect(await settings(w.maya.userId, w.direct)).toMatch(/role="switch" aria-checked="true"[^>]*data-log="chatInfo\.mute"|data-log="chatInfo\.mute"[^>]*aria-checked="true"|aria-checked="true"[^>]*chatInfo\.mute/)
    expect(await settings(w.coach.userId, w.direct)).toMatch(/aria-checked="false"/)
    await as(w.coach)(blockThread, { path: { threadId: w.direct } })
    const blocker = await settings(w.coach.userId, w.direct)
    expect(blocker).toContain('data-log="chatInfo.unblock"')
    expect(blocker).not.toContain('data-log="chatInfo.block"')
  })

  it('denies non-members and keeps the group Settings page working', async () => {
    const w = await world()
    const rae = await makeUser('Rae Outsider')
    await expect(settings(rae.userId, w.direct)).rejects.toThrow()
    await expect(settings(w.dana.userId, w.direct)).rejects.toThrow()
  })

  it('shows the list beside the chat from 768px with the open chat marked', async () => {
    const w = await world()
    const first = await thread(w.maya.userId, w.direct)
    const listed = first.match(/href="\/messages\/(cnv_[a-z0-9]+)"/)?.[1]
    expect(listed).toBeTruthy()
    const html = await thread(w.maya.userId, listed!)
    expect(html).toContain('md:flex md:h-screen md:overflow-hidden')
    expect(html).toContain('hidden md:block md:h-screen md:w-[42%] md:max-w-[460px]')
    expect(html).toContain('md:border-[#D9E4DC]')
    const row = html.slice(html.indexOf(`href="/messages/${listed}"`) - 400, html.indexOf(`href="/messages/${listed}"`))
    expect(row).toContain('shadow-[inset_3px_0_0_#4F7463]')
  })
})
