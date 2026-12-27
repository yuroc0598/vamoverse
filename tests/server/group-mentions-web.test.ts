import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'
import { chatBoundaryOf } from '@/server/auth/chat-boundary'
import { createSession } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { runCommand } from '@/server/commands/run'
import { db } from '@/server/db'
import { addDays, todayIn, weekdayOf } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'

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
  for (const who of [maya, sam]) await as(who)('bookings.create', { sessionId: series.sessionIds[0] })
  const { threadId } = await as(coach)('messages.start', { sessionId: series.sessionIds[0] })
  const direct = (await as(maya)('messages.start', { providerId: coach.providerId })).threadId
  return { coach, maya, sam, threadId, direct }
}

async function thread(userId: string, id: string, draft: string): Promise<string> {
  const s = await createSession(db, userId, 'web')
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
  const shell = (await ThreadPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve({ draft }) })) as ReactElement
  return renderToStaticMarkup(shell)
}

function openPicker(actor: Actor, threadId: string, key: string, boundary: string | null) {
  return runCommand('messages.members', { threadId, mentionPicker: true, chatBoundary: boundary }, {
    actor, authKind: 'web', authSessionKey: key, requestId: 'mention-picker', ip: null,
  }) as Promise<{ members: { mention: string; label: string; photoUrl: string | null }[] }>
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
    const key = 'web-picker-session'
    const boundary = chatBoundaryOf(key)
    const coach = await openPicker(w.coach, w.threadId, key, boundary)
    expect(coach.members.map((m) => m.label).sort()).toEqual(['Maya Chen', 'Sam Okafor'])
    const maya = await openPicker(w.maya, w.threadId, key, boundary)
    expect(maya.members.map((m) => m.label)).toContain('Alex Rivera')
    expect(JSON.stringify(maya)).not.toMatch(/Maya Chen|Sam Okafor|playerId|userId/)
    expect(maya.members.every((m) => /^[A-Za-z0-9_-]{22}$/.test(m.mention))).toBe(true)
    await expect(openPicker(w.coach, w.threadId, 'new-session', boundary)).rejects.toMatchObject({ details: { reason: 'session_changed' } })
    expect((await openPicker(w.maya, w.direct, key, boundary)).members).toEqual([])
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
