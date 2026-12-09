import { PGlite } from '@electric-sql/pglite'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { migrate } from '@/server/migrate'

const DIR = join(process.cwd(), 'db', 'migrations')
const files = readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort()
const RELEASED_TAIL = '0072_adult_group_chats.sql'

const shape = async (run: (sql: string) => Promise<Record<string, unknown>[]>) => ({
  columns: await run(`SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_name = 'todo_done' ORDER BY ordinal_position`),
  keys: await run(`SELECT a.attname AS column FROM pg_index i JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey) WHERE i.indrelid = 'todo_done'::regclass AND i.indisprimary ORDER BY a.attname`),
  indexes: await run(`SELECT indexname FROM pg_indexes WHERE tablename = 'todo_done' ORDER BY indexname`),
  rls: await run(`SELECT relrowsecurity FROM pg_class WHERE relname = 'todo_done'`),
  foreign: await run(`SELECT confdeltype FROM pg_constraint WHERE conrelid = 'todo_done'::regclass AND contype = 'f'`),
})

describe('To do history in the dev bootstrap of an empty database', () => {
  it('is created by the same ordered migration run that builds every other table, from one file after the released tail that only creates todo_done objects', () => {
    const after = files.filter((f) => f > RELEASED_TAIL)
    expect(files).toContain(RELEASED_TAIL)
    expect(after.filter((f) => readFileSync(join(DIR, f), 'utf8').includes('todo_done'))).toEqual(['0073_todo_done.sql'])
    const statements = readFileSync(join(DIR, '0073_todo_done.sql'), 'utf8').split(';').map((s) => s.trim()).filter(Boolean)
    expect(statements).toHaveLength(3)
    expect(statements[0]).toMatch(/^CREATE TABLE todo_done \(/)
    expect(statements[1]).toBe('CREATE INDEX todo_done_recent_idx ON todo_done (user_id, completed_at DESC)')
    expect(statements[2]).toBe('ALTER TABLE todo_done ENABLE ROW LEVEL SECURITY')
    expect(statements.filter((s) => /^(INSERT|UPDATE|DELETE|DROP|TRUNCATE)\b/i.test(s))).toEqual([])
    expect(statements[0]).not.toMatch(/\bREFERENCES (?!users\(id\))/)
  })

  it('gives an empty in-process database the same todo_done table, key, index, row security and cascade as the suite’s migrated database, and no row', async () => {
    const empty = await PGlite.create()
    try {
      for (const name of files) await empty.exec(readFileSync(join(DIR, name), 'utf8'))
      const fresh = await shape(async (sql) => (await empty.query(sql)).rows as Record<string, unknown>[])
      expect(fresh.columns.map((c) => c.column_name)).toEqual(['user_id', 'item_id', 'kind', 'title', 'context', 'detail', 'path', 'at', 'outcome', 'command', 'completed_at'])
      expect(fresh.keys.map((k) => k.column)).toEqual(['item_id', 'user_id'])
      expect(fresh.indexes.map((i) => i.indexname)).toEqual(['todo_done_pkey', 'todo_done_recent_idx'])
      expect(fresh.rls).toEqual([{ relrowsecurity: true }])
      expect(fresh.foreign).toEqual([{ confdeltype: 'c' }])
      expect((await empty.query(`SELECT count(*)::int AS n FROM todo_done`)).rows).toEqual([{ n: 0 }])
      expect(fresh).toEqual(await shape((sql) => db.query(sql)))
      const applied = (await db.query<{ version: string }>(`SELECT version FROM schema_migrations WHERE version >= $1 ORDER BY version`, [RELEASED_TAIL])).map((r) => r.version)
      expect(applied).toEqual(files.filter((f) => f >= RELEASED_TAIL))
      expect(applied.slice(0, 4)).toEqual([RELEASED_TAIL, '0073_todo_done.sql', '0074_message_reports_group_target.sql', '0075_phone_change_challenges.sql'])
    } finally { await empty.close() }
  })

  it('a second startup against the migrated database applies nothing', async () => {
    expect(await migrate()).toEqual([])
    expect((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM schema_migrations WHERE version = '0073_todo_done.sql'`))[0].n).toBe(1)
  })
})
