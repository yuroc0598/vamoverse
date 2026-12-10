import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

describe('schedule.public courts', () => {
  it('carries the provider active courts for the Where section', async () => {
    const coach = await makeProvider('Alex Rivera')
    const created = await as(coach)('courts.save', { name: 'Fremont Tennis Center' })
    expect(created.name).toBe('Fremont Tennis Center')
    const [{ slug }] = await db.query<{ slug: string }>(`SELECT slug FROM providers WHERE id = $1`, [coach.providerId])
    const page = await as(null)('schedule.public', { slug })
    expect(page.courts).toEqual([{ id: created.id, name: 'Fremont Tennis Center' }])
  })
})
