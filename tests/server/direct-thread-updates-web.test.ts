import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'
import { webSession } from '../helpers/web'
import { webCookieName } from '@/web/cookies'
import { db, resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { createBooking, startThread, updateAccount } from '@/api/sdk.gen'
import { as } from '../helpers/run'
import { seed } from '../helpers/seed'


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

beforeEach(resetDb)

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await verifySafety(coach)
  const maya = await makeUser('Maya Chen')
  const series = await makeSeries(coach, { title: 'Clinic', audience: 'all', capacity: 10 })
  await as(maya)(createBooking, { body: { sessionId: series.sessionIds[0] } })
  const direct = (await as(maya)(startThread, { body: { providerId: coach.providerId } })).threadId
  await db.query(`DELETE FROM messages WHERE conversation_id = $1`, [direct])
  return { coach, maya, direct, series }
}
type W = Awaited<ReturnType<typeof world>>

const human = async (w: W, at: string, body: string) =>
  db.query(`INSERT INTO messages (id, conversation_id, sender_user_id, body, created_at) VALUES ($1, $2, $3, $4, $5)`, [(await seed('newId', { prefix: 'msg' })) as string, w.direct, w.coach.userId, body, at])
const update = async (w: W, key: string, at: string) => {
  await seed('postUpdate', { update: { kind: 'booking_moved', eventKey: `booking_moved:${key}:t1`, actor: 'coach', target: { direct: { providerId: w.coach.providerId, familyUserId: w.maya.userId } },
    params: { item: `Lesson ${key}`, coach: 'Alex', from: '5 PM', to: '6 PM', day: 'Thu, Dec 3', date: ' Thu, Dec 3', mine: 'Your lesson' }, subject: { type: 'booking', id: key } }})
  await db.query(`UPDATE messages SET created_at = $2 WHERE conversation_id = $3 AND event_key = $1`, [`booking_moved:${key}:t1`, at, w.direct])
}

async function render(userId: string, id: string): Promise<string> {
  const s = await webSession(userId)
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.cookie}` })
  return renderToStaticMarkup((await (ThreadPage as never as (p: unknown) => Promise<ReactElement>)({ params: Promise.resolve({ id }), searchParams: Promise.resolve({}) })) as ReactElement)
}
const strips = (html: string) => [...html.matchAll(/data-log="chat\.updates"[^>]*>(.*?)<\/button>/g)].map((m) => m[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim())

describe('typed update runs in a 1:1', () => {
  it('collapses complete adjacent same-day runs, keeps single updates, human messages and legacy lines inline, and hides records until expanded', async () => {
    const w = await world()
    await human(w, '2025-06-10T18:00:00Z', 'Welcome Maya')
    await update(w, 'bkg_a', '2025-06-10T19:00:00Z')
    await update(w, 'bkg_b', '2025-06-10T19:30:00Z')
    await update(w, 'bkg_c', '2025-06-10T20:00:00Z')
    await update(w, 'bkg_d', '2025-06-11T19:00:00Z')
    await human(w, '2025-06-11T19:30:00Z', 'See you there')
    await update(w, 'bkg_e', '2025-06-12T19:00:00Z')
    await update(w, 'bkg_f', '2025-06-12T19:10:00Z')
    for (const viewer of [w.maya, w.coach]) {
      const html = await render(viewer.userId, w.direct)
      expect(strips(html)).toEqual(['3 updates · Lesson moved, Lesson moved, Lesson moved ›', '2 updates · Lesson moved, Lesson moved ›'])
      expect(html.match(/aria-expanded="false" data-log="chat\.updates"/g)).toHaveLength(2)
      const chat = html.slice(html.lastIndexOf('data-ep-sheet'))
      expect(chat).toContain('Welcome Maya')
      expect(chat).not.toContain('data-log="chat.open"')
      expect(chat).not.toMatch(/Lesson bkg_[abcef]/)
      expect(html).toContain(viewer.userId === w.coach.userId ? 'You moved Lesson bkg_d from 5 PM to 6 PM on Thu, Dec 3.' : 'Alex moved Your lesson from 5 PM to 6 PM Thu, Dec 3.')
      expect(html).toContain('Welcome Maya')
      expect(html).toContain('See you there')
    }
  })

  it('counts only what the viewer can see, one audience copy per update', async () => {
    const w = await world()
    await update(w, 'bkg_a', '2025-06-10T19:00:00Z')
    await update(w, 'bkg_b', '2025-06-10T19:30:00Z')
    const coach = await render(w.coach.userId, w.direct)
    const family = await render(w.maya.userId, w.direct)
    expect(strips(coach)[0]).toContain('2 updates')
    expect(strips(family)[0]).toContain('2 updates')
    const total = (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM messages WHERE conversation_id = $1 AND kind = 'update'`, [w.direct]))[0].n
    expect(total).toBe(4)
  })

  it('shows no strip for one update and none for a run cut by the 200-row window, and a run is only a button that expands in place', async () => {
    const w = await world()
    await update(w, 'bkg_a', '2025-06-10T19:00:00Z')
    expect(strips(await render(w.maya.userId, w.direct))).toEqual([])
    await db.query(`DELETE FROM messages WHERE conversation_id = $1`, [w.direct])
    await update(w, 'bkg_a', '2025-06-10T19:00:00Z')
    await update(w, 'bkg_b', '2025-06-10T19:30:00Z')
    await update(w, 'bkg_c', '2025-06-10T20:00:00Z')
    await db.query(`INSERT INTO messages (id, conversation_id, sender_user_id, body, created_at)
      SELECT 'msg_fill' || g, $1, $2, 'filler ' || g, '2025-06-11T12:00:00Z'::timestamptz + g * interval '1 minute' FROM generate_series(1, 150) g`, [w.direct, w.coach.userId])
    expect(strips(await render(w.maya.userId, w.direct))).toHaveLength(1)
    await db.query(`INSERT INTO messages (id, conversation_id, sender_user_id, body, created_at)
      SELECT 'msg_more' || g, $1, $2, 'more ' || g, '2025-06-12T12:00:00Z'::timestamp + g * interval '1 minute' FROM generate_series(1, 60) g`, [w.direct, w.coach.userId])
    const cut = await render(w.maya.userId, w.direct)
    expect(strips(cut)).toEqual([])
    expect(cut).not.toContain('data-log="chat.updates"')
    const source = readFileSync('src/app/(app)/messages/[id]/conversation.tsx', 'utf8')
    const toggle = source.slice(source.indexOf('data-log="chat.updates"'), source.indexOf('</button>', source.indexOf('data-log="chat.updates"')))
    expect(toggle).toContain('setOpenRuns')
    expect(toggle).not.toMatch(/call\(|fetch\(|router\./)
  })
  it('shows the real time under inline legacy and typed system rows, keeps the payment action, and expanded rows reuse the same row', async () => {
    const w = await world()
    await as(w.maya)(updateAccount, { body: { timezone: 'America/Los_Angeles' } })
    await db.query(`INSERT INTO messages (id, conversation_id, body, kind, system_kind, created_at) VALUES ($1, $2, 'Maya booked a lesson.', 'system', 'booked', '2025-06-10T18:00:00Z')`, [(await seed('newId', { prefix: 'msg' })) as string, w.direct])
    await seed('postUpdate', { update: { kind: 'payment_remind', eventKey: 'payment_remind:ord_1:r1', actor: 'coach', target: { direct: { providerId: w.coach.providerId, familyUserId: w.maya.userId } },
      params: { family: 'Maya', item: 'Clinic', coach: 'Alex', amount: '$40' }, subject: { type: 'order', id: 'ord_1' } }})
    await db.query(`UPDATE messages SET created_at = '2025-06-11T19:00:00Z' WHERE conversation_id = $1 AND event_key = 'payment_remind:ord_1:r1'`, [w.direct])
    const html = await render(w.maya.userId, w.direct)
    const legacy = html.slice(html.indexOf('Maya booked a lesson.'), html.indexOf('</li>', html.indexOf('Maya booked a lesson.')))
    expect(legacy).toMatch(/<time dateTime="2025-06-10T18:00:00.000Z"[^>]*data-log="chat\.time">Jun 10, 2025, 11:00 AM<\/time>/)
    const typed = html.slice(html.lastIndexOf('<li ', html.indexOf('View payment')), html.indexOf('</li>', html.indexOf('View payment')))
    expect(typed).toContain('href="/money?from=')
    expect(typed).toContain('View payment')
    expect(typed).toMatch(/<time dateTime="2025-06-11T19:00:00.000Z"[^>]*data-log="chat\.time">Jun 11, 2025, 12:00 PM<\/time>/)
    expect(typed.indexOf('View payment')).toBeGreaterThan(typed.indexOf('<time'))
    const action = typed.slice(typed.lastIndexOf('<a ', typed.indexOf('View payment')), typed.indexOf('</a>', typed.indexOf('View payment')))
    expect(action).toContain('bg-emerald-pearl-pearl-white')
    expect(action).toContain('min-h-11')
    expect(action).not.toContain('underline')
    expect(typed).toContain('text-center text-emerald-pearl-text-on-white text-[13px]')
    const legacyRow = html.slice(html.lastIndexOf('<li ', html.indexOf('Maya booked a lesson.')), html.indexOf('Maya booked a lesson.'))
    expect(legacyRow).toContain('text-center text-emerald-pearl-text-on-white text-xs')
    expect(legacyRow).not.toContain('text-[13px]')
    expect(legacy).not.toContain('chat.updateAction')
    const source = readFileSync('src/app/(app)/messages/[id]/conversation.tsx', 'utf8')
    expect(source).toContain("m.kind === 'system' && !group ? (")
    expect(source).toContain("m.kind === 'system' ? (\n            <li key={m.id} data-msg={m.id} className={cn('text-center text-xs text-emerald-pearl-readable'")
    expect(source).toContain('rounded-[10px] bg-emerald-pearl-pearl-white px-3 py-2 text-left text-[13px] text-emerald-pearl-text-on-white')
    expect(source).toContain('entry.items.map((m) => rowOf(m))')
    expect(source.match(/data-log="chat\.time"/g)).toHaveLength(14)
    expect(source.slice(source.indexOf('if (!firstInviteMsg.has(m.id)) {'), source.indexOf('<InviteCard '))).toContain('data-log="chat.time">{messageTime(m.createdAt, zone)}</time>')
    expect(source).toContain('MoveCardView card={change}')
    expect(source.match(/className="block text-\[11px\] text-emerald-pearl-readable" data-log="chat\.time"/g)).toHaveLength(5)
    expect(source.match(/className="mt-0\.5 text-xs text-emerald-pearl-readable" data-log="chat\.time"/g)).toHaveLength(2)
  })

  it('leaves a group thread without the Updates strip, even for adjacent same-day updates, and shows each update row’s own real stored time', async () => {
    const w = await world()
    await as(w.maya)(updateAccount, { body: { timezone: 'America/Los_Angeles' } })
    const group = (await as(w.coach)(startThread, { body: { offeringId: w.series.offering.id } })).threadId
    await db.query(`DELETE FROM messages WHERE conversation_id = $1`, [group])
    for (const [i, at] of ['2025-06-10T19:00:00Z', '2025-06-10T19:30:00Z'].entries()) {
      await seed('postUpdate', { update: { kind: 'lesson_moved', eventKey: `lesson_moved:ses_${i}:t1`, actor: 'coach', target: { conversationId: group }, recipients: 'all',
        params: { coach: 'Alex', title: 'Clinic', day: 'Wed', from: '3:30 PM', to: '4:30 PM' }, subject: { type: 'session', id: `ses_${i}` } }})
      await db.query(`UPDATE messages SET created_at = $2 WHERE conversation_id = $3 AND event_key = $1`, [`lesson_moved:ses_${i}:t1`, at, group])
    }
    const html = await render(w.maya.userId, group)
    expect(html).not.toContain('data-log="chat.updates"')
    expect(html.match(/<time [^>]*>[^<]*<\/time>/g)).toEqual([
      '<time dateTime="2025-06-10T19:00:00.000Z" class="block text-[11px] text-emerald-pearl-readable" data-log="chat.time">Jun 10, 2025, 12:00 PM</time>',
      '<time dateTime="2025-06-10T19:30:00.000Z" class="block text-[11px] text-emerald-pearl-readable" data-log="chat.time">Jun 10, 2025, 12:30 PM</time>',
    ])
    expect(html.match(/Alex moved the Clinic|moved/g)?.length ?? 0).toBeGreaterThanOrEqual(2)
  })
})
