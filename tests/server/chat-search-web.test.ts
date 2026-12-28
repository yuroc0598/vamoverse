import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'
import { webSession } from '../helpers/web'
import { webCookieName } from '@/web/cookies'
import { db, resetDb } from '../helpers/db'
import { makeProvider, makeUser, verifySafety } from '../helpers/factories'
import { groupOf } from '../helpers/chat-group'
import { startThread, sendMessage } from '@/api/sdk.gen'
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
const { default: SearchPage } = await import('@/app/(app)/messages/[id]/search/page')

beforeEach(resetDb)

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await verifySafety(coach)
  const [maya, rae] = await Promise.all([makeUser('Maya Chen'), makeUser('Rae Outsider')])
  const threadId = await groupOf(coach, 'Clinic', [maya])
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

const thread = (userId: string | null, id: string, search: Record<string, string> = {}) => render(userId, ThreadPage as never, { params: Promise.resolve({ id }), searchParams: Promise.resolve(search) })
const searchPage = (userId: string | null, id: string) => render(userId, SearchPage as never, { params: Promise.resolve({ id }) })

const snapshot = async () => {
  const tables = await db.query<{ tablename: string }>(`SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'auth_sessions' ORDER BY tablename`)
  const out: Record<string, string> = {}
  for (const { tablename } of tables) {
    const row = (await db.query<{ n: number; h: string | null }>(`SELECT count(*)::int AS n, md5(string_agg(t::text, '|' ORDER BY t::text)) AS h FROM "${tablename}" t`))[0]
    out[tablename] = `${row.n}:${row.h}`
  }
  return out
}
const idOf = async (body: string) => (await db.query<{ id: string }>(`SELECT id FROM messages WHERE body = $1`, [body]))[0].id

describe('Search in chat page', () => {
  it('renders the frozen copy and keeps the query out of the address and the form', async () => {
    const w = await world()
    for (const id of [w.threadId, w.direct]) {
      const html = await searchPage(w.maya.userId, id)
      expect(html).toContain('Search in chat')
      expect(html).toContain('placeholder="Search messages"')
      expect(html).toContain('Enter a word to find messages.')
      expect(html).toContain('>Search</button>')
      expect(html).not.toContain('name="q"')
      expect(html).not.toMatch(/<input[^>]*\sname=/)
      expect(html).not.toMatch(/<form[^>]*(action|method)=/)
      expect(html).toMatch(new RegExp(`<a [^>]*(href="/messages/${id}"[^>]*aria-label="[^"]+"|aria-label="[^"]+"[^>]*href="/messages/${id}")`))
      expect(html).not.toContain('No matches.')
    }
  })

  it('needs a signed-in onboarded viewer', async () => {
    const w = await world()
    await expect(searchPage(null, w.threadId)).rejects.toThrow()
  })
})

describe('opening a search hit on the chat page', () => {
  it('opens the exact message in a group or 1:1 without reading state, writes or a different window', async () => {
    const w = await world()
    await as(w.coach)(sendMessage, { path: { threadId: w.threadId }, body: { body: 'group needle' } })
    await as(w.maya)(sendMessage, { path: { threadId: w.direct }, body: { body: 'direct needle' } })
    await db.query(`INSERT INTO messages (id, conversation_id, sender_user_id, body, created_at)
      SELECT 'msg_n' || g, $1, $2, 'later ' || g, now() + g * interval '1 second' FROM generate_series(1, 230) g`, [w.direct, w.maya.userId])
    for (const [who, id, body] of [[w.maya, w.threadId, 'group needle'], [w.coach, w.direct, 'direct needle']] as const) {
      await thread(who.userId, id)
      await db.query(`UPDATE conversation_members SET last_read_at = now() - interval '1 day', marked_unread = true WHERE conversation_id = $1 AND user_id = $2`, [id, who.userId])
      const before = await snapshot()
      const html = await thread(who.userId, id, { hit: await idOf(body) })
      expect(html).toContain(body)
      expect(html).toContain(`data-msg="${await idOf(body)}"`)
      expect(await snapshot()).toEqual(before)
    }
  })

  it('shows the unavailable page with Back to chat for a stale, foreign or text-matched id, and never opens the normal chat', async () => {
    const w = await world()
    await as(w.coach)(sendMessage, { path: { threadId: w.threadId }, body: { body: 'first needle' } })
    await as(w.coach)(sendMessage, { path: { threadId: w.threadId }, body: { body: 'second needle' } })
    const first = await idOf('first needle')
    await as(w.maya)(sendMessage, { path: { threadId: w.direct }, body: { body: 'direct only' } })
    const foreign = await idOf('direct only')
    await db.query(`DELETE FROM messages WHERE id = $1`, [first])
    await db.query(`UPDATE conversation_members SET last_read_at = now() - interval '1 day', marked_unread = true WHERE conversation_id = $1 AND user_id = $2`, [w.threadId, w.maya.userId])
    const before = await snapshot()
    for (const hit of [first, foreign, 'first needle', 'msg_missing']) {
      const html = await thread(w.maya.userId, w.threadId, { hit })
      expect(html).toContain('That message isn’t available.')
      expect(html).toMatch(new RegExp(`href="/messages/${w.threadId}"`))
      expect(html).not.toContain('second needle')
      expect(html).not.toContain('id="composer"')
    }
    expect(await snapshot()).toEqual(before)
    const stranger = await thread(w.rae.userId, w.threadId, { hit: await idOf('second needle') })
    expect(stranger).toContain('That message isn’t available.')
    expect(stranger).not.toContain('second needle')
  })

  it('leaves the announcement and pin jump as it was: a stale around id still opens the normal chat', async () => {
    const w = await world()
    await as(w.coach)(sendMessage, { path: { threadId: w.threadId }, body: { body: 'normal view' } })
    const html = await thread(w.maya.userId, w.threadId, { around: 'msg_missing' })
    expect(html).toContain('normal view')
    expect(html).not.toContain('isn’t available')
  })
})
