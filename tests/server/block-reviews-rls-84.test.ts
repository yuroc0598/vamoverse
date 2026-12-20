import { PGlite } from '@electric-sql/pglite'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const DIR = join(process.cwd(), 'db', 'migrations')

describe('0166/0167 block-review table + RLS', () => {
  it('creates the table and leaves it RLS-enabled with access intact', async () => {
    const empty = await PGlite.create()
    try {
      const files = readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort()
      for (const name of files) await empty.exec(readFileSync(join(DIR, name), 'utf8'))
      const rls = await empty.query<{ rls: boolean }>(
        `SELECT relrowsecurity AS rls FROM pg_class WHERE relname = 'booking_payment_reviews'`)
      expect(rls.rows[0]?.rls).toBe(true)
      const read = await empty.query(`SELECT status FROM booking_payment_reviews LIMIT 1`)
      expect(read.rows).toEqual([])
    } finally {
      await empty.close()
    }
  })
})
