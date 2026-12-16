import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { archivePastSessionChats } from '@/server/modules/messaging/messages'
import { postGroupLessonMoved } from '@/server/modules/messaging/group-events'
import { resetDb } from '../helpers/db'
import { as } from '../helpers/run'
import { makeProvider, makeSeries, makeUser } from '../helpers/factories'

beforeEach(resetDb)

async function agedChat() {
  const coach = await makeProvider('Archive Coach')
  const { offering, sessionIds } = await makeSeries(coach, {
    title: 'Doubles Clinic', repeatWeekdays: [2, 4], methods: [], priceCents: 0,
  })
  const [s1] = sessionIds as string[]
  const a = await makeUser('Archive Fan')
  await as(a)('bookings.create', { sessionId: s1 })
  const opened = (await as(coach)('messages.start', { sessionId: s1 })) as { threadId: string }
  await db.query(`UPDATE sessions SET starts_at = now() - interval '26 hours', ends_at = now() - interval '25 hours' WHERE id = $1`, [s1])
  expect(await archivePastSessionChats(db)).toBe(1)
  return { coach, offering: offering as { id: string }, sessionId: s1, fan: a, threadId: opened.threadId }
}

describe('79-8: archived per-date chats in Search', () => {
  it('search finds the member’s archived chat marked past; the active list and strangers do not', async () => {
    const { coach, fan, threadId } = await agedChat()
    const active = (await as(coach)('messages.threads', {})) as { id: string }[]
    expect(active.map((t) => t.id)).not.toContain(threadId)
    const found = (await as(coach)('messages.search', { q: 'doubles' })) as { threads: { id: string; past: boolean }[] }
    expect(found.threads.find((t) => t.id === threadId)).toMatchObject({ past: true })
    const fanFound = (await as(fan)('messages.search', { q: 'doubles' })) as { threads: { id: string }[] }
    expect(fanFound.threads.map((t) => t.id)).toContain(threadId)
    const stranger = await makeUser('Archive Stranger')
    const strange = (await as(stranger)('messages.search', { q: 'doubles' })) as { threads: { id: string }[] }
    expect(strange.threads.map((t) => t.id)).not.toContain(threadId)
  })
})

describe('79-8: no posts into archived chats', () => {
  it('a late session update for an archived date resolves to no thread and writes nothing', async () => {
    const { offering, sessionId, threadId } = await agedChat()
    const [s] = await db.query<{ title: string; providerName: string; timezone: string; startsAt: Date }>(
      `SELECT o.title, u.display_name AS "providerName", o.timezone, s.starts_at AS "startsAt"
       FROM sessions s JOIN offerings o ON o.id = s.offering_id JOIN providers p ON p.id = o.provider_id JOIN users u ON u.id = p.user_id
       WHERE s.id = $1`, [sessionId])
    const out = await postGroupLessonMoved(db, { id: sessionId, offeringId: offering.id, ...s }, new Date(s.startsAt.getTime() - 3600_000))
    expect(out).toMatchObject({ status: 'skipped', reason: 'no_thread' })
    expect(await db.query(`SELECT id FROM messages WHERE conversation_id = $1`, [threadId])).toHaveLength(0)
  })
})
