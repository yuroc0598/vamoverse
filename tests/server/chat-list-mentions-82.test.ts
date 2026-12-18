import { beforeEach, describe, expect, it } from 'vitest'
import { addDays, todayIn, weekdayOf } from '@/lib/time'
import { mentionRef } from '@/server/modules/messaging/mentions'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'

beforeEach(resetDb)

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await verifySafety(coach)
  const [maya, sam, olive, dana] = await Promise.all([makeUser('Maya Chen'), makeUser('Sam Okafor'), makeUser('Olive Quinn'), makeUser('Dana Cruz')])
  const series = await makeSeries(coach, {
    title: 'Clinic', audience: 'all', capacity: 10, repeatWeekdays: [weekdayOf(addDays(todayIn('America/Los_Angeles'), 2))],
    endDate: addDays(todayIn('America/Los_Angeles'), 30), startTime: '18:00',
  })
  for (const who of [maya, sam, olive, dana]) await as(who)('bookings.create', { sessionId: series.sessionIds[0] })
  const { threadId } = await as(coach)('messages.start', { sessionId: series.sessionIds[0] })
  const ref = (from: Actor, to: Actor) => mentionRef(threadId, from.userId, to.userId)
  const threads = (who: Actor) => as(who)('messages.threads', {})
  return { coach, maya, sam, olive, dana, threadId, ref, threads }
}

const span = (body: string, nth: number, ref: string) => {
  let at = -1
  for (let i = 0; i <= nth; i++) at = body.indexOf('@member', at + 1)
  return { ref, start: at, end: at + 7 }
}

describe('Build 82 C#7: listThreads previews carry viewer-aware mention spans', () => {
  it('shows real names to the coach, aliases to family, and Me to the mentioned reader', async () => {
    const w = await world()
    const body = 'Hi @member and @member and @member'
    await as(w.sam)('messages.send', { threadId: w.threadId, body,
      mentions: [w.ref(w.sam, w.maya), w.ref(w.sam, w.olive)],
      mentionSpans: [span(body, 0, w.ref(w.sam, w.maya)), span(body, 2, w.ref(w.sam, w.olive))] })
    const row = async (who: Actor) => (await w.threads(who)).find((t) => t.id === w.threadId)!
    const asCoach = await row(w.coach)
    expect(asCoach.lastMessage).toBe(body)
    expect(asCoach.mentionSpans).toEqual([{ start: 3, end: 10, label: 'Maya Chen' }, { start: 27, end: 34, label: 'Olive Quinn' }])
    const asDana = await row(w.dana)
    expect(asDana.mentionSpans).toHaveLength(2)
    expect(JSON.stringify(asDana.mentionSpans)).not.toMatch(/Maya|Olive|Chen|Quinn/)
    const asMaya = await row(w.maya)
    expect(asMaya.mentionSpans).toEqual([
      { start: 3, end: 10, label: 'Me' },
      { start: 27, end: 34, label: (asDana.mentionSpans as { label: string }[])[1].label },
    ])
  })

  it('omits the key when the preview has no mentions (old clients unchanged)', async () => {
    const w = await world()
    await as(w.sam)('messages.send', { threadId: w.threadId, body: 'plain hello' })
    const row = (await w.threads(w.dana)).find((t) => t.id === w.threadId)!
    expect(row.lastMessage).toBe('plain hello')
    expect('mentionSpans' in row).toBe(false)
  })
})
