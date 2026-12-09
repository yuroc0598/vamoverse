import { PGlite } from '@electric-sql/pglite'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const DIR = join(process.cwd(), 'db', 'migrations')
const files = readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort()
const THIS = '0075_phone_change_challenges.sql'

async function disposable(upTo: (name: string) => boolean) {
  const empty = await PGlite.create()
  for (const name of files.filter(upTo)) await empty.exec(readFileSync(join(DIR, name), 'utf8'))
  return empty
}

const shape = async (d: PGlite) => ({
  columns: (await d.query(`SELECT table_name, column_name, data_type, is_nullable, column_default FROM information_schema.columns WHERE table_name IN ('phone_change_challenges', 'phone_change_notices') OR (table_name = 'auth_sessions' AND column_name = 'primary_proof_at') ORDER BY table_name, column_name`)).rows,
  constraints: (await d.query(`SELECT conrelid::regclass::text AS tbl, conname, pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conrelid IN ('phone_change_challenges'::regclass, 'phone_change_notices'::regclass) AND contype <> 'n' ORDER BY conname`)).rows,
  indexes: (await d.query(`SELECT indexname, indexdef FROM pg_indexes WHERE tablename IN ('phone_change_challenges', 'phone_change_notices') ORDER BY indexname`)).rows,
  rls: (await d.query(`SELECT relname, relrowsecurity FROM pg_class WHERE relname IN ('phone_change_challenges', 'phone_change_notices') ORDER BY relname`)).rows,
})

describe('0075 is schema-only and upgrades a populated database', () => {
  it('keeps every existing session and user untouched, leaves new rows NULL, and equals the fresh schema', async () => {
    expect(files).toContain(THIS)
    for (const later of files.filter((f) => f > THIS)) expect(readFileSync(join(DIR, later), 'utf8')).not.toMatch(/phone_change_|primary_proof_at/)
    const pre = await disposable((f) => f < THIS)
    const fresh = await disposable(() => true)
    try {
      await pre.exec(`INSERT INTO users (id, email, display_name, phone, phone_verified_at) VALUES ('usr_a', 'a@example.com', 'A', '+14155550101', now())`)
      await pre.exec(`INSERT INTO auth_sessions (id, user_id, kind, access_hash, access_expires_at) VALUES ('aus_a', 'usr_a', 'app', 'h', now() + interval '1 hour')`)
      const before = {
        users: (await pre.query(`SELECT * FROM users ORDER BY id`)).rows,
        sessions: (await pre.query(`SELECT id, user_id, kind, access_hash, access_expires_at, revoked_at FROM auth_sessions ORDER BY id`)).rows,
      }
      await pre.exec(readFileSync(join(DIR, THIS), 'utf8'))
      expect((await pre.query(`SELECT * FROM users ORDER BY id`)).rows).toEqual(before.users)
      expect((await pre.query(`SELECT id, user_id, kind, access_hash, access_expires_at, revoked_at FROM auth_sessions ORDER BY id`)).rows).toEqual(before.sessions)
      expect((await pre.query(`SELECT primary_proof_at FROM auth_sessions`)).rows).toEqual([{ primary_proof_at: null }])
      expect(await shape(pre)).toEqual(await shape(fresh))
      expect((await shape(fresh)).rls).toEqual([{ relname: 'phone_change_challenges', relrowsecurity: true }, { relname: 'phone_change_notices', relrowsecurity: true }])
    } finally {
      await pre.close(); await fresh.close()
    }
  })

  it('creates only the new objects: no DML in the migration, and cascading deletes follow the user and the session', async () => {
    const sql = readFileSync(join(DIR, THIS), 'utf8')
    expect(sql).not.toMatch(/^\s*(INSERT|UPDATE|DELETE|TRUNCATE|DROP)\b/im)
    const d = await disposable(() => true)
    try {
      await d.exec(`INSERT INTO users (id, email, display_name, phone, phone_verified_at) VALUES ('usr_a', 'a@example.com', 'A', '+14155550101', now())`)
      await d.exec(`INSERT INTO auth_sessions (id, user_id, kind, access_hash, access_expires_at) VALUES ('aus_a', 'usr_a', 'app', 'h', now() + interval '1 hour')`)
      await d.exec(`INSERT INTO phone_change_challenges (user_id, session_id, new_phone, reauth, credential_stamp, code_hash, deliverable, expires_at, resend_at) VALUES ('usr_a', 'aus_a', '+14155550142', 'password', 's', 'h', true, now() + interval '10 minutes', now())`)
      await d.exec(`INSERT INTO phone_change_notices (id, user_id, prev_phone, new_phone_last4) VALUES ('pcn_a', 'usr_a', '+14155550101', '0142')`)
      await expect(d.exec(`INSERT INTO phone_change_challenges (user_id, session_id, new_phone, reauth, credential_stamp, code_hash, deliverable, expires_at, resend_at) VALUES ('usr_a', 'aus_a', '+14155550143', 'password', 's', 'h', true, now(), now())`)).rejects.toThrow()
      await expect(d.exec(`UPDATE phone_change_notices SET sms_status = 'bogus'`)).rejects.toThrow()
      await d.exec(`DELETE FROM auth_sessions WHERE id = 'aus_a'`)
      expect((await d.query(`SELECT 1 FROM phone_change_challenges`)).rows).toHaveLength(0)
      await d.exec(`DELETE FROM users WHERE id = 'usr_a'`)
      expect((await d.query(`SELECT 1 FROM phone_change_notices`)).rows).toHaveLength(0)
    } finally {
      await d.close()
    }
  })
})
