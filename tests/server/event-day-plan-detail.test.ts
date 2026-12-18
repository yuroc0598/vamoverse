import { beforeEach, describe, expect, it } from 'vitest'
import { daysFromToday } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

async function camp() {
  const coach = await makeProvider('Alex Rivera')
  await connectPayouts(coach)
  await verifySafety(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
  const made = await as(coach)('events.create', {
    title: 'Winter Junior Camp', kind: 'camp', audience: 'juniors',
    methods: ['card', 'venmo'], capacity: 10, ageMin: 8, ageMax: 14,
    schedule: { startDate: daysFromToday(10), endDate: daysFromToday(12), startTime: '09:00', endTime: '12:00' },
    refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 },
    options: [{ label: 'All three days', priceCents: 24000 }],
  } as never)
  await as(coach)('events.publish', { eventId: made.event.id })
  return { coach, eventId: made.event.id as string }
}

describe('event day plan in detail', () => {
  it('carries plan fields on events.get days after postDayPlan', async () => {
    const { coach, eventId } = await camp()
    const get = await as(coach)('events.get', { eventId }) as unknown as { days: { id: string; plan: string | null; planSkills: string[]; planNote: string | null }[] }
    expect(get.days.length).toBeGreaterThan(0)
    expect(get.days[0]).toMatchObject({ plan: null, planSkills: [], planNote: null })
    const posted = await as(coach)('events.postDayPlan', { eventId, dayId: get.days[0].id, skills: ['volley', 'strategy'], note: 'Serves and point play.' }) as unknown as { plan: string }
    expect(posted.plan).toBe('volley, strategy. Serves and point play.')
    const again = await as(coach)('events.get', { eventId }) as unknown as { days: { id: string; plan: string | null; planSkills: string[]; planNote: string | null }[] }
    expect(again.days[0]).toMatchObject({ plan: 'volley, strategy. Serves and point play.', planSkills: ['volley', 'strategy'], planNote: 'Serves and point play.' })
  })
})
