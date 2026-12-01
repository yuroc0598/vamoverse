import { describe, expect, it } from 'vitest'
import { db } from '@/server/db'

describe('row-level security', () => {
  it('is on for every table in the public schema', async () => {
    const open = await db.query<{ name: string }>(
      `SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND NOT c.relrowsecurity ORDER BY 1`)
    expect(open.map((t) => t.name)).toEqual([])
  })
})
