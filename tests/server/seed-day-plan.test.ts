import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { dayPlanState } from '@/server/modules/events/day-plan'
import { seed } from '../../scripts/seed-data'
import { resetDb } from '../helpers/db'

beforeEach(async () => {
  await resetDb()
  expect(await seed()).toBe(true)
}, 180_000)

// Build 76 (F2): base seed carries one day plan so Day-plan renders.
describe('base seed day plan', () => {
  it('posts a plan on Junior Camp’s first day', async () => {
    const [day] = await db.query<{ id: string; plan: string | null }>(
      `SELECT d.id, d.plan FROM event_days d JOIN events e ON e.id = d.event_id
       WHERE e.title = 'Junior Camp' AND d.status = 'scheduled' ORDER BY d.date LIMIT 1`)
    expect(day?.plan).toBe('volley, strategy. Serves and point play. Bring water.')
    expect(await dayPlanState(db, day.id)).toMatchObject({ dayId: day.id, planSkills: ['volley', 'strategy'] })
  })
})
