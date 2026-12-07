import { beforeEach, expect, it } from 'vitest'
import { addDays, todayIn } from '@/lib/time'
import { eventDateRange } from '@/lib/events-format'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

it('adds scheduled civil dates only to entitled event rows without changing the message timestamp or subtitle', async () => {
  const coach = await makeProvider('Alex')
  await verifySafety(coach)
  const [member, outsider] = await Promise.all([makeUser('Player'), makeUser('Outsider')])
  const startDate = addDays(todayIn('America/Los_Angeles'), 14)
  const endDate = addDays(startDate, 2)
  const { event } = await as(coach)('events.create', {
    title: 'Three-day camp', audience: 'adults', methods: [], capacity: 8,
    schedule: { startDate, endDate, startTime: '09:00', endTime: '12:00' },
    refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'All days', priceCents: 0 }], waiverBody: null,
  } as never)
  await as(coach)('events.publish', { eventId: event.id })
  const { options } = await as(coach)('events.get', { eventId: event.id })
  await as(member)('events.register', { eventId: event.id, optionId: options[0].id, playerId: member.playerId, photoConsent: true, waiver: null })
  const list = (actor: typeof member) => as(actor)('messages.threads', {})
  const first = (await list(member)).find((thread) => thread.kind === 'event')!
  expect(first).toMatchObject({ subtitle: eventDateRange(startDate, endDate), eventDates: { startDate, endDate } })
  expect((await list(coach)).find((thread) => thread.id === first.id)?.eventDates).toEqual({ startDate, endDate })
  expect((await list(outsider)).some((thread) => thread.id === first.id)).toBe(false)
  expect((await list(member)).filter((thread) => thread.kind !== 'event').every((thread) => !('eventDates' in thread))).toBe(true)

  await db.query(`UPDATE event_days SET status = 'cancelled' WHERE event_id = $1 AND date <> $2::date`, [event.id, addDays(startDate, 1)])
  const remaining = (await list(member)).find((thread) => thread.id === first.id)!
  expect(remaining.eventDates).toEqual({ startDate: addDays(startDate, 1), endDate: addDays(startDate, 1) })
  expect(remaining.lastMessageAt).toEqual(first.lastMessageAt)

  await db.query(`UPDATE event_days SET status = 'cancelled' WHERE event_id = $1`, [event.id])
  const cancelled = (await list(member)).find((thread) => thread.id === first.id)!
  expect(cancelled).not.toHaveProperty('eventDates')
})
