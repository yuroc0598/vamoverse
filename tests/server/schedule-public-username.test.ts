import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

describe('schedule.public provider handle', () => {
  it('carries the provider username for the profile identity block', async () => {
    const coach = await makeProvider('Alex Rivera')
    const [{ slug }] = await db.query<{ slug: string }>(`SELECT slug FROM providers WHERE id = $1`, [coach.providerId])
    const page = await as(null)('schedule.public', { slug })
    expect(page.provider.username).toMatch(/^[a-z0-9._]{3,20}$/)
  })
})
