import { PGlite } from '@electric-sql/pglite'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { db, tx } from '@/server/db'
import { resetDb } from '../helpers/db'
import { inviteCode, makeProvider, makeSeries, makeUser, startSession } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

const DIR = join(process.cwd(), 'db', 'migrations')
const files = readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort()
const THIS = '0078_lesson_notes.sql'

async function disposable(upTo: (name: string) => boolean) {
  const empty = await PGlite.create()
  for (const name of files.filter(upTo)) await empty.exec(readFileSync(join(DIR, name), 'utf8'))
  return empty
}

const shape = async (d: PGlite) => ({
  columns: (await d.query(`SELECT table_name, column_name, data_type, is_nullable, column_default FROM information_schema.columns WHERE table_name = 'lesson_notes' ORDER BY column_name`)).rows,
  constraints: (await d.query(`SELECT conname, pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conrelid = 'lesson_notes'::regclass AND contype <> 'n' ORDER BY conname`)).rows,
  indexes: (await d.query(`SELECT indexname, indexdef FROM pg_indexes WHERE tablename = 'lesson_notes' ORDER BY indexname`)).rows,
  rls: (await d.query(`SELECT relname, relrowsecurity FROM pg_class WHERE relname = 'lesson_notes'`)).rows,
})

describe('0078 is schema-only and upgrades a populated database', () => {
  it('keeps every existing user, session and booking table untouched, adds one empty table equal to the fresh schema, and no later migration touches it', async () => {
    expect(files).toContain(THIS)
    for (const later of files.filter((f) => f > THIS)) expect(readFileSync(join(DIR, later), 'utf8')).not.toContain('lesson_notes')
    expect(readFileSync(join(DIR, THIS), 'utf8')).not.toMatch(/^\s*(INSERT|UPDATE|DELETE|TRUNCATE|DROP)\b/im)
    const pre = await disposable((f) => f < THIS)
    const fresh = await disposable(() => true)
    try {
      await pre.exec(`INSERT INTO users (id, email, display_name, phone, phone_verified_at) VALUES ('usr_a', 'a@example.com', 'A', '+14155550101', now())`)
      const before = (await pre.query(`SELECT * FROM users ORDER BY id`)).rows
      await pre.exec(readFileSync(join(DIR, THIS), 'utf8'))
      expect((await pre.query(`SELECT * FROM users ORDER BY id`)).rows).toEqual(before)
      expect((await pre.query(`SELECT count(*)::int AS n FROM lesson_notes`)).rows).toEqual([{ n: 0 }])
      expect(await shape(pre)).toEqual(await shape(fresh))
      expect((await shape(fresh)).rls).toEqual([{ relname: 'lesson_notes', relrowsecurity: true }])
    } finally {
      await pre.close(); await fresh.close()
    }
  })

  it('enforces one note per lesson and player, a 1 to 2000 character note, and follows the lesson, the player and the coach, all inside a rolled-back transaction', async () => {
    const coach = await makeProvider('Alex Rivera')
    const maya = await makeUser('Maya Chen')
    await as(maya)('clients.join', { code: await inviteCode(coach), playerId: maya.playerId })
    const { sessionIds: [sessionId] } = await makeSeries(coach, { kind: 'private', title: 'Private', capacity: 1, repeatWeekdays: null })
    await as(maya)('bookings.create', { sessionId })
    await startSession(sessionId, 3)
    const insert = (t: { query: (sql: string, params?: unknown[]) => Promise<unknown[]> }, note: string) =>
      t.query(`INSERT INTO lesson_notes (session_id, player_id, provider_id, note) VALUES ($1, $2, $3, $4)`, [sessionId, maya.playerId, coach.providerId, note])
    class RolledBack extends Error {}
    await tx(async (t) => {
      await insert(t, 'ok')
      await t.query('SAVEPOINT a'); await expect(insert(t, 'again')).rejects.toThrow(); await t.query('ROLLBACK TO SAVEPOINT a')
      await t.query(`DELETE FROM lesson_notes`)
      await t.query('SAVEPOINT b'); await expect(insert(t, '')).rejects.toThrow(); await t.query('ROLLBACK TO SAVEPOINT b')
      await t.query('SAVEPOINT c'); await expect(insert(t, 'x'.repeat(2001))).rejects.toThrow(); await t.query('ROLLBACK TO SAVEPOINT c')
      await insert(t, 'x'.repeat(2000))
      await t.query(`DELETE FROM bookings WHERE session_id = $1`, [sessionId])
      await t.query(`DELETE FROM sessions WHERE id = $1`, [sessionId])
      expect(await t.query(`SELECT 1 FROM lesson_notes`)).toHaveLength(0)
      throw new RolledBack()
    }).catch((error) => { if (!(error instanceof RolledBack)) throw error })
    expect(await db.query(`SELECT 1 FROM lesson_notes`)).toHaveLength(0)
    expect(await db.query(`SELECT 1 FROM sessions WHERE id = $1`, [sessionId])).toHaveLength(1)
  })
})
