import { describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { seed } from '../../scripts/seed-data'
import { resetDb } from '../helpers/db'

describe('lane seed carries the locked-frame handle', () => {
  it("Alex's username is the 15/113 mock handle", async () => {
    await resetDb()
    expect(await seed()).toBe(true)
    const [alex] = await db.query<{ username: string | null }>(
      `SELECT username FROM users WHERE email = 'alex@demo.vamoverse.app'`)
    expect(alex.username).toBe('alexrivera.tennis')
  }, 300_000)
})
