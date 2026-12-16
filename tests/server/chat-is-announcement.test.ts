import { beforeEach, describe, expect, it } from 'vitest'
import { addDays, todayIn, weekdayOf } from '@/lib/time'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await verifySafety(coach)
  const [maya, sam] = await Promise.all([makeUser('Maya Chen'), makeUser('Sam Okafor')])
  const series = await makeSeries(coach, {
    title: 'Clinic', audience: 'all', capacity: 10, repeatWeekdays: [weekdayOf(addDays(todayIn('America/Los_Angeles'), 2))],
    endDate: addDays(todayIn('America/Los_Angeles'), 30), startTime: '18:00',
  })
  for (const who of [maya, sam]) await as(who)('bookings.create', { sessionId: series.sessionIds[0] })
  const { threadId } = await as(coach)('messages.start', { sessionId: series.sessionIds[0] })
  return { coach, maya, sam, threadId }
}

const idOf = async (body: string) => (await db.query<{ id: string }>(`SELECT id FROM messages WHERE body = $1`, [body]))[0].id

describe('group text messages say whether they are an announcement, from the announcement record only', () => {
  it('flags exactly the announced message for the coach and every member, not a coach’s plain message, a member’s message, or a merely pinned one', async () => {
    const w = await world()
    const announced = await as(w.coach)('messages.announce', { threadId: w.threadId, body: 'Rain plan.' })
    await as(w.coach)('messages.send', { threadId: w.threadId, body: 'Plain coach note' })
    await as(w.maya)('messages.send', { threadId: w.threadId, body: 'Thanks!' })
    await as(w.coach)('messages.pin', { threadId: w.threadId, messageId: await idOf('Thanks!') })
    for (const who of [w.coach, w.maya, w.sam]) {
      const { messages } = await as(who)('messages.read', { threadId: w.threadId })
      expect(messages.filter((m) => 'isAnnouncement' in m).map((m) => [m.id, m.body, (m as { isAnnouncement?: boolean }).isAnnouncement])).toEqual([[announced.messageId, 'Rain plan.', true]])
      expect(messages.find((m) => m.body === 'Thanks!')).not.toHaveProperty('isAnnouncement')
      expect(messages.find((m) => m.body === 'Plain coach note')).not.toHaveProperty('isAnnouncement')
    }
  })

  it('does not infer it from the sender being the coach, a pin, or a body that starts like an announcement', async () => {
    const w = await world()
    await as(w.coach)('messages.send', { threadId: w.threadId, body: 'Announcement: bring water' })
    await as(w.coach)('messages.pin', { threadId: w.threadId, messageId: await idOf('Announcement: bring water') })
    const { messages } = await as(w.sam)('messages.read', { threadId: w.threadId })
    expect(messages.some((m) => 'isAnnouncement' in m)).toBe(false)
  })

  it('keeps the flag on the same message in an anchored window, so the label survives a jump from Details', async () => {
    const w = await world()
    const a = await as(w.coach)('messages.announce', { threadId: w.threadId, body: 'Old announcement' })
    await as(w.maya)('messages.send', { threadId: w.threadId, body: 'Neighbor' })
    const window = await as(w.sam)('messages.readAround', { threadId: w.threadId, messageId: a.messageId! })
    expect(window.messages.find((m) => m.id === a.messageId)).toMatchObject({ isAnnouncement: true, body: 'Old announcement', fromCoach: true })
    expect(window.messages.find((m) => m.body === 'Neighbor')).not.toHaveProperty('isAnnouncement')
  })

  it('leaves identity unchanged: the announcement shows the same sender fields as any other coach message', async () => {
    const w = await world()
    const a = await as(w.coach)('messages.announce', { threadId: w.threadId, body: 'Rain plan.' })
    await as(w.coach)('messages.send', { threadId: w.threadId, body: 'Plain coach note' })
    const { messages } = await as(w.sam)('messages.read', { threadId: w.threadId })
    const pick = (m: (typeof messages)[number]) => ({ senderName: m.senderName, senderPhotoUrl: m.senderPhotoUrl, senderShownAs: m.senderShownAs, fromCoach: m.fromCoach, senderUsername: m.senderUsername })
    expect(pick(messages.find((m) => m.id === a.messageId)!)).toEqual(pick(messages.find((m) => m.body === 'Plain coach note')!))
  })

  it('never adds the key to a 1:1 conversation', async () => {
    const w = await world()
    const direct = await as(w.maya)('messages.start', { providerId: w.coach.providerId! })
    await as(w.maya)('messages.send', { threadId: direct.threadId, body: 'Hi coach' })
    await as(w.coach)('messages.send', { threadId: direct.threadId, body: 'Hi Maya' })
    const stray = await idOf('Hi Maya')
    await db.query(`INSERT INTO chat_group_announcements (id, conversation_id, author_user_id, body, message_id, created_at) SELECT 'gan_stray', conversation_id, sender_user_id, body, id, created_at FROM messages WHERE id = $1`, [stray])
    const { messages } = await as(w.maya)('messages.read', { threadId: direct.threadId })
    expect(messages.length).toBeGreaterThan(1)
    expect(messages.some((m) => 'isAnnouncement' in m)).toBe(false)
  })
})
