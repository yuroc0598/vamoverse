import { db } from '@/server/db'
import { beforeEach, describe, expect, it } from 'vitest'
import { resetDb } from '../helpers/db'
import { makeProvider } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

describe('legacy hours.set boundaries the planner must not change', () => {
  it('rewrites an omitted or null court as NULL, emits HH:MM keys, rejects overlap and 24:00', async () => {
    const coach = await makeProvider()
    const court = await as(coach)('courts.save', { name: 'Acorn Park' })
    await as(coach)('hours.set', { hours: [{ weekday: 2, startTime: '09:00', endTime: '12:00', courtId: court.id }, { weekday: 3, startTime: '09:00', endTime: '12:00', courtId: court.id }] })
    expect((await as(coach)('hours.get', {})).hours.map((h) => h.courtId)).toEqual([court.id, court.id])
    await as(coach)('hours.set', { hours: [{ weekday: 2, startTime: '09:00', endTime: '12:00' }, { weekday: 3, startTime: '09:00', endTime: '12:00', courtId: null }] })
    const after = await as(coach)('hours.get', {})
    expect(after.hours.map((h) => [h.weekday, h.startTime, h.endTime, h.courtId])).toEqual([[2, '09:00', '12:00', null], [3, '09:00', '12:00', null]])
    expect(await db.query(`SELECT 1 FROM provider_hours WHERE provider_id = $1 AND court_id IS NOT NULL`, [coach.providerId])).toEqual([])
    await expect(as(coach)('hours.set', { hours: [{ weekday: 2, startTime: '09:00', endTime: '12:00' }, { weekday: 2, startTime: '11:00', endTime: '13:00' }] })).rejects.toMatchObject({ details: { reason: 'hours_overlap' } })
    await expect(as(coach)('hours.set', { hours: [{ weekday: 2, startTime: '09:00', endTime: '24:00' }] })).rejects.toMatchObject({ code: 'bad_request' })
    expect((await as(coach)('hours.get', {})).hours).toHaveLength(2)
  })
})
