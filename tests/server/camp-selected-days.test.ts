import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { addDays, daysFromToday } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

const y = new Date().getUTCFullYear()

async function setup() {
  const coach = await makeProvider('Alex Rivera')
  await connectPayouts(coach)
  await verifySafety(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
  const dave = await makeUser('Dave Kim')
  const kid = async (name: string) => (await as(dave)('family.addJunior', { displayName: name, birthDate: `${y - 10}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
  const [noah, leo] = [await kid('Noah Kim'), await kid('Leo Kim')]
  const startDate = daysFromToday(10)
  const dates = [startDate, addDays(startDate, 1), addDays(startDate, 2)]
  const made = await as(coach)('events.create', {
    title: 'Winter Camp', audience: 'juniors', methods: ['venmo'], capacity: 10, ageMin: 8, ageMax: 14,
    schedule: { startDate, endDate: dates[2], startTime: '09:00', endTime: '12:00' }, refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'All three days', priceCents: 24000 }],
  } as never)
  await as(coach)('events.publish', { eventId: made.event.id })
  const detail = await as(coach)('events.get', { eventId: made.event.id })
  const dayIds = detail.days.map((d) => d.id)
  const optionId = detail.options[0].id
  const register = (player: string, requestId: string) => as(dave)('events.register', { eventId: made.event.id, photoConsent: true, method: 'venmo', requestId, entries: [{ playerId: player, optionId }] })
  return { coach, dave, noah, leo, eventId: made.event.id, dates, dayIds, optionId, register }
}

describe('every day-dependent read follows the registration’s own day list when it has one, and the option’s days when it does not', () => {
  it('a registration limited to days 2 and 3 is counted, listed, priced-to-date and rostered on those days only', async () => {
    const { coach, dave, noah, eventId, dates, dayIds, register } = await setup()
    const signed = await register(noah, 'req-days-1')
    const regId = signed.registrations[0].id
    const before = await as(dave)('payments.toPay', {})
    expect(before!.items[0].whenText).toContain('–')
    await db.query(`UPDATE event_registrations SET day_ids = $2 WHERE id = $1`, [regId, [dayIds[1], dayIds[2]]])

    const detail = await as(coach)('events.get', { eventId })
    expect(detail.days.map((d) => d.seatsTaken)).toEqual([0, 1, 1])

    const range = { from: dates[0], to: dates[2] }
    const window = { from: `${dates[0]}T00:00:00Z`, to: `${addDays(dates[2], 1)}T00:00:00Z` }
    const coachSlots = await as(coach)('events.schedule', window)
    expect(coachSlots.map((s) => s.seatsTaken)).toEqual([0, 1, 1])
    const familySlots = await as(dave)('events.schedule', window)
    expect(familySlots.map((s) => s.dayId)).toEqual([dayIds[1], dayIds[2]])

    const family = await as(dave)('calendar.list', range)
    const familyDays = family.items.filter((i) => i.kind === 'camp').map((i) => i.id.split(':')[2])
    expect(familyDays.sort()).toEqual([dayIds[1], dayIds[2]].sort())
    const coachCal = await as(coach)('calendar.list', range)
    expect(coachCal.items.filter((i) => i.kind === 'camp').map((i) => (i as { who?: string | null }).who)).toEqual(['0 of 10', '1 of 10', '1 of 10'])

    const dueAfter = await as(dave)('payments.toPay', {})
    expect(dueAfter!.items[0].whenText).not.toBe(before!.items[0].whenText)
    expect(dueAfter!.items[0].dueText).not.toBe(before!.items[0].dueText)

    const roster = async (i: number) => (await as(coach)('events.attendance', { eventId, dayId: dayIds[i] })).rows.map((r) => r.registrationId)
    expect(await roster(0)).toEqual([])
    expect(await roster(1)).toEqual([regId])
    expect(await roster(2)).toEqual([regId])

    expect((await as(coach)('events.cancelDayPreview', { eventId, dayId: dayIds[0] })).notified).toBe(0)
    for (const i of [1, 2]) await expect(as(coach)('events.cancelDayPreview', { eventId, dayId: dayIds[i] })).rejects.toMatchObject({ details: { reason: 'selected_days_cancel_blocked' } })
  })

  it('Money, claims and the student page show the chosen first and last day', async () => {
    const { coach, dave, noah, dates, dayIds, register } = await setup()
    const signed = await register(noah, 'req-days-2')
    const regId = signed.registrations[0].id
    await db.query(`UPDATE event_registrations SET day_ids = $2 WHERE id = $1`, [regId, [dayIds[1], dayIds[2]]])
    const row = (await as(dave)('money.ledger', { timezone: 'America/Los_Angeles', before: null })).pending[0]
    const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(dates[1].slice(5, 7)) - 1]
    expect(row.whenText).toBe(`${mon} ${Number(dates[1].slice(8))}–${Number(dates[2].slice(8))}`)
    await as(dave)('events.markSent', { registrationId: regId, method: 'venmo' })
    const claims = (await as(coach)('money.summary', { days: 30 })).claims!.rows
    expect(claims[0].whenText).toBe(`${mon} ${Number(dates[1].slice(8))}–${Number(dates[2].slice(8))}`)
    const student = await as(coach)('clients.get', { playerId: noah })
    expect(student.camps[0].dateText).toBe(`${mon} ${Number(dates[1].slice(8))}–${Number(dates[2].slice(8))}`)
    expect((await as(dave)('payments.toPay', {}))!.items[0].whenText).toBe(`${mon} ${Number(dates[1].slice(8))}–${Number(dates[2].slice(8))}`)
  })

  it('the daily capacity check counts each person only on their own days', async () => {
    const { coach, noah, leo, eventId, dayIds, register } = await setup()
    const a = await register(noah, 'req-days-3a')
    await db.query(`UPDATE event_registrations SET day_ids = $2 WHERE id = $1`, [a.registrations[0].id, [dayIds[0]]])
    await register(leo, 'req-days-3b')
    await expect(as(coach)('events.update', { eventId, capacity: 1 })).rejects.toMatchObject({ details: { reason: 'capacity_below_taken' } })
    await db.query(`UPDATE event_registrations SET status = 'cancelled' WHERE option_id IN (SELECT id FROM event_options WHERE event_id = $1) AND player_id = $2`, [eventId, leo])
    await as(coach)('events.update', { eventId, capacity: 1 })
    expect((await as(coach)('events.get', { eventId })).days.map((d) => d.seatsTaken)).toEqual([1, 0, 0])
  })

  it('everyone-came marks only the people whose own days include that day', async () => {
    const { coach, noah, dayIds, register } = await setup()
    const regId = (await register(noah, 'req-days-5')).registrations[0].id
    await db.query(`UPDATE event_registrations SET day_ids = $2 WHERE id = $1`, [regId, [dayIds[1], dayIds[2]]])
    await db.query(`UPDATE event_days SET starts_at = now() - interval '3 hours', ends_at = now() - interval '1 hour' WHERE id = $1`, [dayIds[0]])
    await db.query(`UPDATE event_days SET starts_at = now() - interval '3 hours' + interval '1 minute', ends_at = now() - interval '1 hour' + interval '1 minute' WHERE id = $1`, [dayIds[1]])
    const eventId = (await db.query<{ event_id: string }>(`SELECT event_id FROM event_days WHERE id = $1`, [dayIds[0]]))[0].event_id
    const marked = async (i: number) => {
      await as(coach)('attendance.everyoneCame', { eventId, dayId: dayIds[i] })
      return (await db.query(`SELECT 1 FROM event_attendance WHERE registration_id = $1 AND event_day_id = $2`, [regId, dayIds[i]])).length
    }
    expect(await marked(0)).toBe(0)
    expect(await marked(1)).toBe(1)
  })

  it('a registration without its own day list behaves exactly as before', async () => {
    const { coach, noah, eventId, register } = await setup()
    await register(noah, 'req-days-4')
    expect((await as(coach)('events.get', { eventId })).days.map((d) => d.seatsTaken)).toEqual([1, 1, 1])
  })
})
