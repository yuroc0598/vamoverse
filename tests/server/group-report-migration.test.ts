import { PGlite } from '@electric-sql/pglite'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { db, tx } from '@/server/db'
import { resetDb } from '../helpers/db'
import { inviteCode, makeProvider, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

const DIR = join(process.cwd(), 'db', 'migrations')
const files = readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort()
const THIS = '0074_message_reports_group_target.sql'
const statementsOf = (name: string) => readFileSync(join(DIR, name), 'utf8').split(';').map((s) => s.trim()).filter(Boolean)

type Run = (sql: string) => Promise<Record<string, unknown>[]>
const shape = async (run: Run) => ({
  columns: await run(`SELECT column_name, data_type, is_nullable, column_default FROM information_schema.columns WHERE table_name = 'message_reports' ORDER BY column_name`),
  constraints: await run(`SELECT conname, pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conrelid = 'message_reports'::regclass AND contype <> 'n' ORDER BY conname`),
  indexes: await run(`SELECT indexname, indexdef FROM pg_indexes WHERE tablename = 'message_reports' ORDER BY indexname`),
  rls: await run(`SELECT relrowsecurity FROM pg_class WHERE relname = 'message_reports'`),
})

async function disposable(upTo: (name: string) => boolean) {
  const empty = await PGlite.create()
  for (const name of files.filter(upTo)) await empty.exec(readFileSync(join(DIR, name), 'utf8'))
  return empty
}

const REVERT = [
  `DROP INDEX message_reports_group_once`,
  `ALTER TABLE message_reports DROP CONSTRAINT message_reports_group_reason`,
  `ALTER TABLE message_reports DROP CONSTRAINT message_reports_target_shape`,
  `ALTER TABLE message_reports DROP CONSTRAINT message_reports_target_type_check`,
  `ALTER TABLE message_reports DROP COLUMN target_type`,
  `ALTER TABLE message_reports ALTER COLUMN reported_user_id SET NOT NULL`,
  // 0149 (Report v3) also touches message_reports; revert it to reach the pre-0074 shape.
  `ALTER TABLE message_reports DROP COLUMN status`,
  // 0152 (Report back-compat) also touches message_reports; revert it too.
  `ALTER TABLE message_reports DROP COLUMN client_shape`,
]

class RolledBack extends Error {}

describe('0074 on a database that already holds person reports', () => {
  it('turns a faithful pre-0074 schema into the fresh post-0074 schema, keeping every existing report as target_type user, and leaves the shared database untouched', async () => {
    const pre = await disposable((f) => f < THIS)
    const post = await disposable(() => true)
    try {
      const preShape = await shape(async (sql) => (await pre.query(sql)).rows as Record<string, unknown>[])
      const postShape = await shape(async (sql) => (await post.query(sql)).rows as Record<string, unknown>[])
      expect(preShape).not.toEqual(postShape)
      const later = files.slice(files.indexOf(THIS) + 1)
      expect(later[0]).toBe('0075_phone_change_challenges.sql')
      for (const file of later) {
        // 0149 legitimately extends message_reports (Report v3 review status + evidence table).
        // 0152 legitimately extends message_reports (Report back-compat client_shape flag).
        if (file === '0149_report_v3.sql' || file === '0150_report_evidence_rls.sql' || file === '0152_report_client_shape.sql') continue
        expect(readFileSync(join(DIR, file), 'utf8')).not.toContain('message_reports')
      }

      const coach = await makeProvider('Alex Rivera')
      const [maya, sam] = [await makeUser('Maya Chen'), await makeUser('Sam Okafor')]
      await as(maya)('clients.join', { code: await inviteCode(coach) })
      const direct = (await as(maya)('messages.start', { providerId: coach.providerId })).threadId as string
      expect(await shape((sql) => db.query(sql))).toEqual(postShape)

      await tx(async (t) => {
        for (const sql of REVERT) await t.query(sql)
        expect(await shape((sql) => t.query(sql))).toEqual(preShape)

        const long = 'x'.repeat(500)
        await t.query(`INSERT INTO message_reports (id, conversation_id, reporter_user_id, reported_user_id, reason) VALUES ('rpt_old1', $1, $2, $3, 'Selling things')`, [direct, coach.userId, maya.userId])
        await t.query(`INSERT INTO message_reports (id, provider_id, conversation_id, reporter_user_id, reported_user_id, reason) VALUES ('rpt_old2', $1, $2, $3, $4, NULL)`, [coach.providerId, direct, maya.userId, coach.userId])
        await t.query(`INSERT INTO message_reports (id, reporter_user_id, reported_user_id, reason) VALUES ('rpt_old3', $1, $2, $3)`, [maya.userId, sam.userId, long])
        await t.query(`INSERT INTO message_reports (id, reporter_user_id, reported_user_id) VALUES ('rpt_old4', $1, $2)`, [sam.userId, maya.userId])
        const before = await t.query<Record<string, unknown>>(`SELECT * FROM message_reports ORDER BY id`)
        expect(before).toHaveLength(4)
        expect(before.map((r) => r.conversation_id)).toEqual([direct, direct, null, null])

        for (const statement of statementsOf(THIS)) await t.query(statement)
        // 0149 (Report v3) also touches message_reports; restore it to reach the full post shape.
        await t.query(`ALTER TABLE message_reports ADD COLUMN status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','reviewed','actioned','dismissed'))`)
        // 0152 (Report back-compat) also touches message_reports; restore it too.
        await t.query(`ALTER TABLE message_reports ADD COLUMN client_shape text NOT NULL DEFAULT 'v3' CHECK (client_shape IN ('v3','legacy'))`)

        expect(await shape((sql) => t.query(sql))).toEqual(postShape)
        const after = await t.query<Record<string, unknown>>(`SELECT * FROM message_reports ORDER BY id`)
        expect(after.map((r) => r.target_type)).toEqual(['user', 'user', 'user', 'user'])
        // 0149 adds status with DEFAULT 'pending', 0152 adds client_shape: strip both alongside target_type for the row comparison.
        expect(after.map(({ target_type: _t, status: _s, client_shape: _c, ...rest }) => rest)).toEqual(before)

        await t.query(`INSERT INTO message_reports (id, reporter_user_id, reported_user_id, reason) VALUES ('rpt_old5', $1, $2, 'free text')`, [maya.userId, coach.userId])
        expect(await t.query(`SELECT target_type FROM message_reports WHERE id = 'rpt_old5'`)).toEqual([{ target_type: 'user' }])
        await t.query('SAVEPOINT bad')
        await expect(t.query(`INSERT INTO message_reports (id, reporter_user_id, reason) VALUES ('rpt_bad', $1, 'free text')`, [maya.userId])).rejects.toThrow()
        await t.query('ROLLBACK TO SAVEPOINT bad')
        await t.query(`INSERT INTO message_reports (id, provider_id, conversation_id, reporter_user_id, target_type, reason) VALUES ('rpt_new', $1, $2, $3, 'group_conversation', 'spam')`, [coach.providerId, direct, maya.userId])
        expect((await t.query<{ n: number }>(`SELECT count(*)::int AS n FROM message_reports`))[0].n).toBe(6)
        throw new RolledBack()
      }).catch((error) => { if (!(error instanceof RolledBack)) throw error })

      expect(await shape((sql) => db.query(sql))).toEqual(postShape)
      expect((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM message_reports`))[0].n).toBe(0)
    } finally {
      await pre.close()
      await post.close()
    }
  })
})
