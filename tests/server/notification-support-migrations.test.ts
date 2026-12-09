import { PGlite } from '@electric-sql/pglite'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const DIR = join(process.cwd(), 'db', 'migrations')
const files = readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort()
const PREFS = '0079_notification_preferences.sql'
const SUPPORT = '0080_support_messages.sql'

async function disposable(upTo: (name: string) => boolean) {
  const empty = await PGlite.create()
  for (const name of files.filter(upTo)) await empty.exec(readFileSync(join(DIR, name), 'utf8'))
  return empty
}

const shape = async (d: PGlite, tables: string[]) => {
  const list = tables.map((t) => `'${t}'`).join(', ')
  return {
    columns: (await d.query(`SELECT table_name, column_name, data_type, is_nullable, column_default FROM information_schema.columns WHERE table_name IN (${list}) ORDER BY table_name, ordinal_position`)).rows,
    constraints: (await d.query(`SELECT conrelid::regclass::text AS tbl, conname, pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conrelid::regclass::text IN (${list}) ORDER BY 1, 2`)).rows,
    indexes: (await d.query(`SELECT indexname, indexdef FROM pg_indexes WHERE tablename IN (${list}) ORDER BY indexname`)).rows,
    rls: (await d.query(`SELECT relname, relrowsecurity FROM pg_class WHERE relname IN (${list}) ORDER BY relname`)).rows,
  }
}

describe('0079 and 0080 are schema-only and upgrade a populated database', () => {
  it('keep every existing user untouched, add only the new tables, and equal the fresh schema', async () => {
    expect(files).toContain(PREFS)
    expect(files).toContain(SUPPORT)
    const pre = await disposable((f) => f < PREFS)
    const fresh = await disposable(() => true)
    try {
      await pre.exec(`INSERT INTO users (id, email, display_name, phone, phone_verified_at) VALUES ('usr_a', 'a@example.com', 'A', '+14155550101', now())`)
      const before = (await pre.query(`SELECT * FROM users ORDER BY id`)).rows
      for (const name of [PREFS, SUPPORT]) await pre.exec(readFileSync(join(DIR, name), 'utf8'))
      expect((await pre.query(`SELECT * FROM users ORDER BY id`)).rows).toEqual(before)
      expect((await pre.query(`SELECT count(*)::int AS n FROM notification_preferences`)).rows).toEqual([{ n: 0 }])
      expect((await pre.query(`SELECT count(*)::int AS n FROM support_messages`)).rows).toEqual([{ n: 0 }])
      const tables = ['notification_preferences', 'support_messages']
      expect(await shape(pre, tables)).toEqual(await shape(fresh, tables))
      expect((await shape(fresh, tables)).rls).toEqual([{ relname: 'notification_preferences', relrowsecurity: true }, { relname: 'support_messages', relrowsecurity: true }])
    } finally {
      await pre.close(); await fresh.close()
    }
  })

  it('contain no data changes, default every control to today’s behavior, and cascade with the user', async () => {
    for (const name of [PREFS, SUPPORT]) expect(readFileSync(join(DIR, name), 'utf8')).not.toMatch(/^\s*(INSERT|UPDATE|DELETE|TRUNCATE|DROP)\b/im)
    const d = await disposable(() => true)
    try {
      await d.exec(`INSERT INTO users (id, email, display_name, phone, phone_verified_at) VALUES ('usr_a', 'a@example.com', 'A', '+14155550101', now())`)
      await d.exec(`INSERT INTO notification_preferences (user_id) VALUES ('usr_a')`)
      expect((await d.query(`SELECT messages, group_updates, bookings, payments, invites, reminder_24h, reminder_2h, quiet_hours, to_char(quiet_from, 'HH24:MI') AS f, to_char(quiet_to, 'HH24:MI') AS t FROM notification_preferences`)).rows).toEqual([
        { messages: true, group_updates: true, bookings: true, payments: true, invites: true, reminder_24h: true, reminder_2h: true, quiet_hours: false, f: '22:00', t: '07:00' },
      ])
      await d.exec(`INSERT INTO support_messages (id, user_id, body) VALUES ('spm_a', 'usr_a', 'hello')`)
      await expect(d.exec(`INSERT INTO support_messages (id, user_id, body) VALUES ('spm_b', 'usr_a', '')`)).rejects.toThrow()
      await expect(d.exec(`INSERT INTO support_messages (id, user_id, body) VALUES ('spm_c', 'usr_a', '${'x'.repeat(2001)}')`)).rejects.toThrow()
      await expect(d.exec(`INSERT INTO support_messages (id, user_id, body, status) VALUES ('spm_d', 'usr_a', 'hi', 'bogus')`)).rejects.toThrow()
      await d.exec(`DELETE FROM users WHERE id = 'usr_a'`)
      expect((await d.query(`SELECT (SELECT count(*) FROM notification_preferences)::int AS p, (SELECT count(*) FROM support_messages)::int AS s`)).rows).toEqual([{ p: 0, s: 0 }])
    } finally {
      await d.close()
    }
  })
})
