import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { addDays, todayIn, weekdayOf, zonedToUtc } from '@/lib/time'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

interface ThreadDate { date: string; startsAt: string | null; endsAt: string | null; timezone: string; preview: string | null; sessionId: string | null; dayId: string | null; threadId: string | null }

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await verifySafety(coach)
  const maya = await makeUser('Maya Chen')
  const series = await makeSeries(coach, {
    title: 'Clinic', audience: 'all', capacity: 10, repeatWeekdays: [weekdayOf(addDays(todayIn('America/Los_Angeles'), 2))],
    endDate: addDays(todayIn('America/Los_Angeles'), 30), startTime: '18:00',
  })
  await as(maya)('bookings.create', { sessionId: series.sessionIds[0], method: 'cash' })
  const { threadId } = await as(coach)('messages.start', { sessionId: series.sessionIds[0] })
  return { coach, maya, series, threadId }
}

const datesOf = async (who: { userId: string }, threadId: string): Promise<ThreadDate[]> =>
  ((await as(who as never)('messages.threadDates', { threadId })) as unknown as { dates: ThreadDate[] }).dates

describe('date-specific chats (build 83 F)', () => {
  it('lists series dates with per-date threads resolved', async () => {
    const w = await world()
    const dates = await datesOf(w.coach, w.threadId)
    expect(dates.length).toBeGreaterThan(1)
    expect(dates.map((d) => [d.sessionId !== null, d.dayId, d.threadId === null])).toContainEqual([true, null, false])
    const mine = dates.find((d) => d.threadId === w.threadId)
    expect(mine?.sessionId).toBe(w.series.sessionIds[0])
    expect(mine).toMatchObject({ timezone: 'America/Los_Angeles', preview: null })
    expect(new Date(mine!.startsAt!).getTime()).toBeLessThan(new Date(mine!.endsAt!).getTime())
  })

  it('carries per-date previews, server-truncated and null when empty', async () => {
    const w = await world()
    const per = await as(w.coach)('messages.start', { sessionId: w.series.sessionIds[1] })
    await as(w.coach)('messages.send', { threadId: per.threadId, body: 'Bring water.' })
    await as(w.coach)('messages.send', { threadId: per.threadId, body: `x`.repeat(200) })
    const dates = await datesOf(w.coach, w.threadId)
    expect(dates.find((d) => d.sessionId === w.series.sessionIds[0])?.preview).toBeNull()
    expect(dates.find((d) => d.sessionId === w.series.sessionIds[1])?.preview).toBe(`${`x`.repeat(157)}…`)
  })

  it('hides and restores a date for that viewer only', async () => {
    const w = await world()
    const before = await datesOf(w.coach, w.threadId)
    const hidden = await as(w.coach)('messages.hideThreadDate', { threadId: w.threadId, date: before[0].date }) as unknown as { hidden: boolean }
    expect(hidden).toMatchObject({ hidden: true })
    expect((await datesOf(w.coach, w.threadId)).map((d) => d.date)).toEqual(before.slice(1).map((d) => d.date))
    await as(w.coach)('messages.hideThreadDate', { threadId: w.threadId, date: before[0].date })
    expect(await datesOf(w.maya, w.threadId)).toHaveLength(before.length)
    const restored = await as(w.coach)('messages.restoreThreadDate', { threadId: w.threadId, date: before[0].date }) as unknown as { restored: boolean }
    expect(restored).toMatchObject({ restored: true })
    expect(await datesOf(w.coach, w.threadId)).toHaveLength(before.length)
  })

  it('refuses bad dates and strangers', async () => {
    const w = await world()
    await expect(as(w.coach)('messages.hideThreadDate', { threadId: w.threadId, date: 'tomorrow' })).rejects.toMatchObject({ details: { reason: 'date_invalid' } })
    const stranger = await makeUser('Stranger')
    await expect(as(stranger)('messages.threadDates', { threadId: w.threadId })).rejects.toMatchObject({ code: 'not_found' })
  })

  it('carries chronological pins with jump targets on the thread read', async () => {
    const w = await world()
    await as(w.coach)('messages.send', { threadId: w.threadId, body: 'First' })
    await as(w.coach)('messages.send', { threadId: w.threadId, body: 'Second' })
    const [first, second] = await db.query<{ id: string }>(`SELECT id FROM messages WHERE conversation_id = $1 AND kind = 'text' ORDER BY created_at, id`, [w.threadId])
    await as(w.coach)('messages.pin', { threadId: w.threadId, messageId: first.id })
    await as(w.coach)('messages.pin', { threadId: w.threadId, messageId: second.id })
    const read = await as(w.coach)('messages.read', { threadId: w.threadId }) as unknown as {
      thread: { pins: { id: string; messageId: string | null }[]; dates: unknown[] }
    }
    expect(read.thread.pins.map((p) => p.messageId)).toEqual([first.id, second.id])
    expect(read.thread.dates.length).toBeGreaterThan(1)
  })

  it('isolates removed-date rows per viewer with no cross-date leaks', async () => {
    const w = await world()
    const sam = await makeUser('Sam Okafor')
    await as(sam)('bookings.create', { sessionId: w.series.sessionIds[0], method: 'cash' })
    const before = await datesOf(w.coach, w.threadId)
    await as(w.coach)('messages.hideThreadDate', { threadId: w.threadId, date: before[0].date })
    expect(await db.query(`SELECT user_id AS "userId", date FROM chat_thread_removed_dates`)).toEqual([
      { userId: w.coach.userId, date: before[0].date },
    ])
    expect((await datesOf(w.coach, w.threadId)).map((d) => d.date)).toEqual(before.slice(1).map((d) => d.date))
    expect(await datesOf(sam, w.threadId)).toHaveLength(before.length)
    await as(sam)('messages.hideThreadDate', { threadId: w.threadId, date: before[0].date })
    expect(await db.query(`SELECT count(*)::int AS n FROM chat_thread_removed_dates`)).toEqual([{ n: 2 }])
    await as(w.coach)('messages.restoreThreadDate', { threadId: w.threadId, date: before[0].date })
    expect(await datesOf(w.coach, w.threadId)).toHaveLength(before.length)
    expect(await datesOf(sam, w.threadId)).toHaveLength(before.length - 1)
    expect(await db.query(`SELECT user_id AS "userId" FROM chat_thread_removed_dates`)).toEqual([{ userId: sam.userId }])
  })

  it('refuses removed-date writes from strangers without writing rows', async () => {
    const w = await world()
    const stranger = await makeUser('Stranger')
    const before = await datesOf(w.coach, w.threadId)
    await expect(as(stranger)('messages.hideThreadDate', { threadId: w.threadId, date: before[0].date })).rejects.toMatchObject({ code: 'not_found' })
    await expect(as(stranger)('messages.restoreThreadDate', { threadId: w.threadId, date: before[0].date })).rejects.toMatchObject({ code: 'not_found' })
    expect(await db.query(`SELECT count(*)::int AS n FROM chat_thread_removed_dates`)).toEqual([{ n: 0 }])
  })
})

describe('thread dates follow the business clock', () => {
  afterEach(() => { vi.unstubAllEnvs() })

  it('lists nothing once business time passes every session', async () => {
    const w = await world()
    expect((await datesOf(w.coach, w.threadId)).length).toBeGreaterThan(1)
    for (const key of ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'RESEND_API_KEY', 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM', 'ANTHROPIC_API_KEY', 'APNS_KEY_ID', 'APNS_PRIVATE_KEY']) vi.stubEnv(key, undefined)
    vi.stubEnv('NODE_ENV', 'test')
    vi.stubEnv('PUSH_MODE', 'off')
    vi.stubEnv('LOG_SINK', 'off')
    vi.stubEnv('VAMO_FIXTURE_EGRESS', 'allowlisted-policy')
    vi.stubEnv('VAMO_FIXTURE_DISPOSABLE_DB', new URL(process.env.DATABASE_URL!).host)
    vi.stubEnv('VAMO_FIXTURE_OPT_IN', 'self-play')
    vi.stubEnv('VAMO_FIXTURE_BUSINESS_NOW', zonedToUtc(addDays(todayIn('America/Los_Angeles'), 31), '16:25', 'America/Los_Angeles').toISOString().replace(/\.\d{3}Z$/, 'Z'))
    expect(await datesOf(w.coach, w.threadId)).toEqual([])
  })
})
