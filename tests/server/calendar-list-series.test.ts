import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { scopeOf } from '@/lib/calendar-scope'
import { daysFromToday, todayIn, weekdayOf } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { inviteCode, makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

const toSunday = (() => { const d = (7 - weekdayOf(todayIn('America/Los_Angeles'))) % 7; return d === 0 ? 7 : d })()
const START = daysFromToday(toSunday)
const END = daysFromToday(toSunday + 28)
const MN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const md = (iso: string) => `${MN[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8, 10))}`
const LABEL = `Sundays 5–6 PM · 5 lessons · ${START.slice(0, 7) === END.slice(0, 7) ? `${md(START)}–${Number(END.slice(8))}` : `${md(START)} – ${md(END)}`}`

async function sundaySeries() {
  const coach = await makeProvider('Alex Rivera', { coaching: true })
  await verifySafety(coach)
  await db.query(`UPDATE providers SET timezone = 'America/Los_Angeles' WHERE id = $1`, [coach.providerId])
  const { sessionIds, offering } = await makeSeries(coach, {
    kind: 'group', title: 'Sunday Clinic', capacity: 4, audience: 'all',
    methods: ['cash'], priceCents: 5000, startDate: START, endDate: END,
    startTime: '17:00', durationMinutes: 60, repeatWeekdays: [0],
  })
  return { coach, sessionIds: sessionIds as string[], offeringId: (offering as { id: string }).id }
}

const listOf = async (u: unknown) => as(u as never)('calendar.list', { from: START, to: END }) as unknown as {
  items: { id: string; link: { bookingId: string | null }; isInvite?: boolean; series?: {
    count: number; startDate: string; endDate: string; label: string; totalPriceCents: number; priceText: string; firstBookingId: string; offeringId: string } | null }[]
}

describe('calendar.list pending series (build 75-1)', () => {
  it('groups a 5-Sunday priced invite series with the exact shape', async () => {
    const { coach, sessionIds, offeringId } = await sundaySeries()
    expect(sessionIds).toHaveLength(5)
    const maya = await makeUser('Maya Chen')
    await as(maya)('clients.join', { code: await inviteCode(coach) })
    for (const sessionId of sessionIds) {
      await as(coach)('bookings.invite', { sessionId, playerId: maya.playerId })
    }
    const list = await listOf(maya)
    const rows = list.items.filter((i) => i.link.bookingId)
    expect(rows).toHaveLength(5)
    for (const row of rows) {
      expect(row.isInvite).toBe(true)
      expect(row.series).toMatchObject({
        count: 5, startDate: START, endDate: END,
        label: LABEL,
        totalPriceCents: 25000, priceText: '$250', offeringId,
      })
    }
    const firsts = new Set(rows.map((r) => r.series!.firstBookingId))
    expect(firsts.size).toBe(1)
    expect(rows[0].link.bookingId).toBe([...firsts][0])
    // Scope decode carries the series through defensively.
    const scoped = scopeOf(list as never, 'm')
    expect(scoped.items.find((i) => i.id === rows[0].id)?.series).toMatchObject({ count: 5, offeringId })
  })

  it('leaves series null on single invites and confirmed bookings', async () => {
    const { coach, sessionIds } = await sundaySeries()
    const maya = await makeUser('Maya Chen')
    await as(maya)('clients.join', { code: await inviteCode(coach) })
    await as(coach)('bookings.invite', { sessionId: sessionIds[0], playerId: maya.playerId })
    const solo = await as(coach)('bookings.invite', { sessionId: sessionIds[1], playerId: maya.playerId }) as unknown as { bookingId: string }
    await as(maya)('bookings.acceptInvite', { bookingId: solo.bookingId })
    const list = await listOf(maya)
    const rows = list.items.filter((i) => i.link.bookingId)
    expect(rows).toHaveLength(2)
    for (const row of rows) expect(row.series).toBeNull()
    expect(rows.find((r) => r.isInvite)).toBeTruthy()
    expect(rows.find((r) => !r.isInvite)).toBeTruthy()
  })

  it('declines the whole series at once via allInSeries', async () => {
    const { coach, sessionIds } = await sundaySeries()
    const maya = await makeUser('Maya Chen')
    await as(maya)('clients.join', { code: await inviteCode(coach) })
    for (const sessionId of sessionIds) {
      await as(coach)('bookings.invite', { sessionId, playerId: maya.playerId })
    }
    const before = await listOf(maya)
    const first = before.items.find((i) => i.link.bookingId)!.series!.firstBookingId
    await as(maya)('bookings.declineInvite', { bookingId: first, allInSeries: true })
    const after = await listOf(maya)
    expect(after.items.filter((i) => i.link.bookingId)).toHaveLength(0)
  })
})
