import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { archivePastSessionChats, perDateTitle } from '@/server/modules/messaging/messages'
import { resetDb } from '../helpers/db'
import { as } from '../helpers/run'
import { makeProvider, makeSeries, makeUser } from '../helpers/factories'

beforeEach(resetDb)

async function repeating(visibility?: string) {
  const coach = await makeProvider('Per Date Coach')
  const { offering, sessionIds } = await makeSeries(coach, {
    title: 'Doubles Clinic', repeatWeekdays: [2, 4], methods: [], priceCents: 0,
    ...(visibility ? { visibility } : {}),
  })
  return { coach, offering: offering as { id: string }, sessionIds: sessionIds as string[] }
}

const convos = (offeringId: string) =>
  db.query<{ id: string; title: string; sessionId: string | null }>(
    `SELECT id, title, session_id AS "sessionId" FROM conversations WHERE offering_id = $1 ORDER BY created_at, id`, [offeringId])
const membersOf = async (coach: Parameters<typeof as>[0], threadId: string) =>
  ((await as(coach)('messages.members', { threadId })) as { members: { label: string }[] }).members.map((m) => m.label).sort()

describe('per-date chats for repeating series (build 78-2)', () => {
  it('creates one dated chat per booked session with only that date players; no whole-series chat', async () => {
    const { coach, offering, sessionIds } = await repeating()
    expect(sessionIds.length).toBeGreaterThanOrEqual(2)
    expect(await convos(offering.id)).toEqual([])
    const [s1, s2] = sessionIds
    const a = await makeUser('Date Fan A')
    const b = await makeUser('Date Fan B')
    await as(a)('bookings.create', { sessionId: s1 })
    await as(b)('bookings.create', { sessionId: s2 })
    const rows = await convos(offering.id)
    expect(rows).toHaveLength(2)
    expect(rows.every((r) => r.sessionId !== null)).toBe(true)
    const [t1] = await db.query<{ title: string; startsAt: Date; timezone: string }>(
      `SELECT o.title, s.starts_at AS "startsAt", o.timezone FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $1`, [s1])
    expect(rows.map((r) => r.title)).toContain(perDateTitle(t1.title, t1.startsAt, t1.timezone))
    expect(await membersOf(coach, rows[0].id)).toEqual(['Date Fan A', 'Per Date Coach'])
    expect(await membersOf(coach, rows[1].id)).toEqual(['Date Fan B', 'Per Date Coach'])
    await expect(as(a)('messages.start', { offeringId: offering.id })).rejects.toMatchObject({ code: 'not_found' })
    const opened = (await as(a)('messages.start', { sessionId: s1 })) as { threadId: string }
    expect(opened.threadId).toBe(rows.find((r) => r.sessionId === s1)!.id)
  })

  it('one-off group offerings keep the whole-offering chat and gain no per-date chats', async () => {
    const coach = await makeProvider('One Off Coach')
    const { offering, sessionIds } = await makeSeries(coach, { title: 'Tryout Day', methods: [], priceCents: 0 })
    const a = await makeUser('Tryout Fan')
    await as(a)('bookings.create', { sessionId: sessionIds[0] })
    const rows = await convos(offering.id)
    expect(rows).toHaveLength(1)
    expect(rows[0].sessionId).toBeNull()
    expect(rows[0].title).toBe('Tryout Day')
  })

  it('archives per-date chats 24h after the session ends: out of the list, still readable, no sending', async () => {
    const { coach, offering, sessionIds } = await repeating()
    const [s1] = sessionIds
    const a = await makeUser('Archive Fan')
    await as(a)('bookings.create', { sessionId: s1 })
    const [chat] = await convos(offering.id)
    await db.query(`UPDATE sessions SET starts_at = now() - make_interval(hours => 30), ends_at = now() - make_interval(hours => 29) WHERE id = $1`, [s1])
    expect(await archivePastSessionChats(db)).toBe(1)
    const listed = ((await as(a)('messages.threads', {})) as { id: string }[]).map((t) => t.id)
    expect(listed).not.toContain(chat.id)
    const view = await as(a)('messages.read', { threadId: chat.id })
    expect((view as { thread: { id: string } }).thread.id).toBe(chat.id)
    await expect(as(a)('messages.send', { threadId: chat.id, body: 'hello' })).rejects.toMatchObject({ status: 403 })
  })

  it('offerings.move fromSessionId moves only that date and later ones', async () => {
    const { coach, offering, sessionIds } = await repeating('invite')
    const [s1, s2] = sessionIds
    const { forceBooking } = await import('../helpers/factories')
    const p = await makeUser('Move Fan')
    await forceBooking(s1, p)
    await forceBooking(s2, p)
    const before1 = (await db.query<{ at: Date }>(`SELECT starts_at AS at FROM sessions WHERE id = $1`, [s1]))[0].at
    const before2 = (await db.query<{ at: Date }>(`SELECT starts_at AS at FROM sessions WHERE id = $1`, [s2]))[0].at
    await as(coach)('offerings.move', { offeringId: offering.id, startTime: '19:00', fromSessionId: s2 })
    const after1 = (await db.query<{ at: Date }>(`SELECT starts_at AS at FROM sessions WHERE id = $1`, [s1]))[0].at
    const after2 = (await db.query<{ at: Date }>(`SELECT starts_at AS at FROM sessions WHERE id = $1`, [s2]))[0].at
    expect(new Date(after1).getTime()).toBe(new Date(before1).getTime())
    expect(new Date(after2).getTime()).toBeGreaterThan(new Date(before2).getTime())
  })
})
