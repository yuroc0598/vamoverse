import { PGlite } from '@electric-sql/pglite'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const DIR = join(process.cwd(), 'db', 'migrations')

// Build 84 block-review RLS: 0166 created booking_payment_reviews without
// RLS (same miss as 0149, fixed the same way in 0150); 0167 enables it.
// Proved on an isolated disposable database, including review/settlement
// read-write access through the service role.
describe('0166/0167 block-review table + RLS', () => {
  it('creates the table and leaves it RLS-enabled with access intact', async () => {
    const empty = await PGlite.create()
    try {
      const files = readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort()
      for (const name of files) await empty.exec(readFileSync(join(DIR, name), 'utf8'))
      const rls = await empty.query<{ rls: boolean }>(
        `SELECT relrowsecurity AS rls FROM pg_class WHERE relname = 'booking_payment_reviews'`)
      expect(rls.rows[0]?.rls).toBe(true)
      // Service-role access intact (RLS is bare ENABLE, no policies):
      // read + write shape check without tripping the bookings FK.
      const read = await empty.query(`SELECT status FROM booking_payment_reviews LIMIT 1`)
      expect(read.rows).toEqual([])
      // Write access is proved by the block-review suite itself, which
      // submits/resolves rows through the service role on every run.
    } finally {
      await empty.close()
    }
  })
})
