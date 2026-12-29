import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'
import { chatBoundaryOf } from '@/web/boundaries'
import { webSession } from '../helpers/web'
import { webCookieName } from '@/web/cookies'
import { postOperation, type WebSession } from '../helpers/web'
import { addDays, todayIn, weekdayOf } from '@/lib/time'
import { db, resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { createBooking, listThreadMembers, startThread } from '@/api/sdk.gen'
import { as } from '../helpers/run'
import type {} from '../helpers/factories'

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
  redirect: (to: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { digest: `NEXT_HTTP_ERROR_FALLBACK;${to}` }) },
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const { default: ThreadPage } = await import('@/app/(app)/messages/[id]/page')

beforeEach(resetDb)

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await verifySafety(coach)
  const [maya, sam] = await Promise.all([makeUser('Maya Chen'), makeUser('Sam Okafor')])
  const series = await makeSeries(coach, {
    title: 'Clinic', audience: 'all', capacity: 10, repeatWeekdays: [weekdayOf(addDays(todayIn('America/Los_Angeles'), 2))],
    endDate: addDays(todayIn('America/Los_Angeles'), 30), startTime: '18:00',
  })
  await db.query(`UPDATE offerings SET chat_mode = 'dates'`)
  for (const who of [maya, sam]) await as(who)(createBooking, { body: { sessionId: series.sessionIds[0] } })
  await db.query(`DELETE FROM messages WHERE kind <> 'text'`)
  const { threadId } = await as(coach)(startThread, { body: { sessionId: series.sessionIds[0] } })
  const direct = (await as(maya)(startThread, { body: { providerId: coach.providerId } })).threadId
  return { coach, maya, sam, threadId, direct }
}

async function thread(userId: string, id: string, draft: string): Promise<string> {
  const s = await webSession(userId)
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.cookie}` })
  const shell = (await ThreadPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve({ draft }) })) as ReactElement
  return renderToStaticMarkup(shell)
}

function openPicker(session: WebSession, threadId: string, boundary: string | null) {
  return postOperation(session.cookie, listThreadMembers, { path: { threadId }, query: { mentionPicker: true }, headers: { 'X-Page-Session': boundary } })
}

describe('the Web mention picker', () => {
  it('does not pre-serialize an unfocused group draft, its roster or any refs', async () => {
    const w = await world()
    const m = await thread(w.coach.userId, w.threadId, '@')
    expect(m).toContain('id="composer"')
    expect(m).not.toContain('role="listbox"')
    expect(m).not.toContain('Maya Chen')
    expect(m).not.toContain('Sam Okafor')
    expect(await thread(w.maya.userId, w.direct, '@')).not.toContain('role="listbox"')
  })

  it('projects only current viewer-safe labels and refuses a changed Web session before returning data', async () => {
    const w = await world()
    const coachSession = await webSession(w.coach.userId)
    const mayaSession = await webSession(w.maya.userId)
    const boundary = coachSession.boundary
    const coach = await openPicker(coachSession, w.threadId, boundary)
    expect(coach.members.map((m) => m.label).sort()).toEqual(['Maya Chen', 'Sam Okafor'])
    const maya = await openPicker(mayaSession, w.threadId, mayaSession.boundary)
    expect(maya.members.map((m) => m.label)).toContain('Alex Rivera')
    expect(JSON.stringify(maya)).not.toMatch(/Maya Chen|Sam Okafor|playerId|userId/)
    expect(maya.members.every((m) => /^[A-Za-z0-9_-]{22}$/.test(m.mention!))).toBe(true)
    await expect(openPicker(coachSession, w.threadId, chatBoundaryOf('new-session'))).rejects.toMatchObject({ details: { reason: 'session_changed' } })
    expect((await openPicker(mayaSession, w.direct, mayaSession.boundary)).members).toEqual([])
  })

  it('wires the composer to structured send without using the read flag as a highlight', async () => {
    const { readFileSync } = await import('fs')
    const src = readFileSync('src/app/(app)/messages/[id]/conversation.tsx', 'utf8')
    expect(src).toContain('mentionPayload(draft, bindings)')
    expect(src).toContain("role=\"listbox\"")
    expect(src).toContain('No matching members.')
    expect(src.match(/send\(sendMessage/g)).toHaveLength(1)
    expect(src).not.toContain('mentionsMe')
    expect(src.indexOf("setDraft('')")).toBeGreaterThan(src.indexOf('send(sendMessage'))
    expect(src).toContain("error.reason === 'mention_invalid'")
  })
})
