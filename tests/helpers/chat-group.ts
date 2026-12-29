import { createBooking, startThread } from '@/api/sdk.gen'
import { addDays, todayIn, weekdayOf } from '@/lib/time'
import type { Actor } from './factories'
import { makeProvider, makeSeries } from './factories'
import { as } from './run'

export async function groupOf(coach: Awaited<ReturnType<typeof makeProvider>>, title: string, people: Actor[], startTime = '18:00') {
  const series = await makeSeries(coach, {
    title, audience: 'all', capacity: 10, repeatWeekdays: [weekdayOf(addDays(todayIn('America/Los_Angeles'), 2))],
    endDate: addDays(todayIn('America/Los_Angeles'), 30), startTime,
  })
  for (const who of people) await as(who)(createBooking, { body: { sessionId: series.sessionIds[0] } })
  return (await as(coach)(startThread, { body: { sessionId: series.sessionIds[0] } })).threadId
}
