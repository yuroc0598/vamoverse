import { PGlite } from '@electric-sql/pglite'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const DIR = join(process.cwd(), 'db', 'migrations')
const files = readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort()
const THIS = '0076_password_change_proofs.sql'

async function disposable(upTo: (name: string) => boolean) {
  const empty = await PGlite.create()
  for (const name of files.filter(upTo)) await empty.exec(readFileSync(join(DIR, name), 'utf8'))
  return empty
}

const shape = async (d: PGlite) => ({
  columns: (await d.query(`SELECT table_name, column_name, data_type, is_nullable, column_default FROM information_schema.columns WHERE table_name = 'password_change_proofs' ORDER BY column_name`)).rows,
  constraints: (await d.query(`SELECT conname, pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conrelid = 'password_change_proofs'::regclass AND contype <> 'n' ORDER BY conname`)).rows,
  indexes: (await d.query(`SELECT indexname, indexdef FROM pg_indexes WHERE tablename = 'password_change_proofs' ORDER BY indexname`)).rows,
  rls: (await d.query(`SELECT relname, relrowsecurity FROM pg_class WHERE relname = 'password_change_proofs'`)).rows,
})

const user = `INSERT INTO users (id, email, display_name, phone, phone_verified_at) VALUES ('usr_a', 'a@example.com', 'A', '+14155550101', now())`
const session = `INSERT INTO auth_sessions (id, user_id, kind, access_hash, access_expires_at) VALUES ('aus_a', 'usr_a', 'app', 'h', now() + interval '1 hour')`
const proof = (over: string) => `INSERT INTO password_change_proofs (user_id, session_id, method, state, credential_stamp, phone, code_hash, proof_hash, expires_at${over ? ', ' + over.split('|')[0] : ''}) VALUES ('usr_a', 'aus_a', ${over ? over.split('|')[1] : "'password', 'proven', 's', NULL, NULL, 'p', now() + interval '10 minutes'"})`

describe('0076 is schema-only and upgrades a populated database', () => {
  it('keeps every existing user and session untouched, adds one empty table that equals the fresh schema, and no later migration touches it', async () => {
    expect(files).toContain(THIS)
    for (const later of files.filter((f) => f > THIS)) expect(readFileSync(join(DIR, later), 'utf8')).not.toContain('password_change_proofs')
    const pre = await disposable((f) => f < THIS)
    const fresh = await disposable(() => true)
    try {
      await pre.exec(user)
      await pre.exec(session)
      const before = {
        users: (await pre.query(`SELECT * FROM users ORDER BY id`)).rows,
        sessions: (await pre.query(`SELECT * FROM auth_sessions ORDER BY id`)).rows,
      }
      await pre.exec(readFileSync(join(DIR, THIS), 'utf8'))
      expect((await pre.query(`SELECT * FROM users ORDER BY id`)).rows).toEqual(before.users)
      expect((await pre.query(`SELECT * FROM auth_sessions ORDER BY id`)).rows).toEqual(before.sessions)
      expect((await pre.query(`SELECT count(*)::int AS n FROM password_change_proofs`)).rows).toEqual([{ n: 0 }])
      expect(await shape(pre)).toEqual(await shape(fresh))
      expect((await shape(fresh)).rls).toEqual([{ relname: 'password_change_proofs', relrowsecurity: true }])
    } finally {
      await pre.close(); await fresh.close()
    }
  })

  it('contains no data statements, enforces its state rules, and cascades with the user and with the session', async () => {
    const sql = readFileSync(join(DIR, THIS), 'utf8')
    expect(sql).not.toMatch(/^\s*(INSERT|UPDATE|DELETE|TRUNCATE|DROP)\b/im)
    const d = await disposable(() => true)
    try {
      await d.exec(user)
      await d.exec(session)
      await d.exec(proof(''))
      await expect(d.exec(proof(''))).rejects.toThrow()
      await d.exec(`DELETE FROM password_change_proofs`)
      await expect(d.exec(proof("state|'password', 'bogus', 's', NULL, NULL, 'p', now()"))).rejects.toThrow()
      await expect(d.exec(`INSERT INTO password_change_proofs (user_id, session_id, method, state, credential_stamp, expires_at) VALUES ('usr_a', 'aus_a', 'password', 'proven', 's', now())`)).rejects.toThrow()
      await expect(d.exec(`INSERT INTO password_change_proofs (user_id, session_id, method, state, credential_stamp, phone, expires_at) VALUES ('usr_a', 'aus_a', 'password', 'pending', 's', NULL, now())`)).rejects.toThrow()
      await expect(d.exec(`INSERT INTO password_change_proofs (user_id, session_id, method, state, credential_stamp, expires_at, proof_hash) VALUES ('usr_a', 'aus_a', 'sms', 'proven', 's', now(), 'p')`)).rejects.toThrow()
      await expect(d.exec(`INSERT INTO password_change_proofs (user_id, session_id, method, state, credential_stamp, expires_at, proof_hash, used_at) VALUES ('usr_a', 'aus_a', 'password', 'used', 's', now(), 'p', now())`)).rejects.toThrow()
      await d.exec(`INSERT INTO password_change_proofs (user_id, session_id, method, state, credential_stamp, phone, code_hash, expires_at) VALUES ('usr_a', 'aus_a', 'sms', 'pending', 's', '+14155550101', 'c', now())`)
      await d.exec(`DELETE FROM auth_sessions WHERE id = 'aus_a'`)
      expect((await d.query(`SELECT 1 FROM password_change_proofs`)).rows).toHaveLength(0)
      await d.exec(session)
      await d.exec(proof(''))
      await d.exec(`DELETE FROM users WHERE id = 'usr_a'`)
      expect((await d.query(`SELECT 1 FROM password_change_proofs`)).rows).toHaveLength(0)
    } finally {
      await d.close()
    }
  })
})
