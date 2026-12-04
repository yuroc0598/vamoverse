import { daysFromToday } from '@/lib/time'
import { connectPayouts, makeProvider, makeSeries, verifySafety } from './factories'
import { as } from './run'

export async function room(opts: { price?: number; methods?: string[]; capacity?: number; cardTiming?: string } = {}) {
  const coach = await makeProvider('Sam Okafor', { coaching: false, hitting: true })
  await connectPayouts(coach)
  await verifySafety(coach)
  await as(coach)('payHow.update', { takesCash: true })
  const date = daysFromToday(9)
  const { sessionIds: [sessionId] } = await makeSeries(coach, {
    kind: 'hitting', title: 'Winter hitting', capacity: opts.capacity ?? 1, priceCents: opts.price ?? 4000, methods: opts.methods ?? ['cash'], cardTiming: opts.cardTiming,
    levelSystem: 'ntrp', levelMin: 3, levelMax: 4, startDate: date, startTime: '09:00', allowOverlap: true,
  })
  return { coach, sessionId, date }
}
