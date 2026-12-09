import { PGlite } from '@electric-sql/pglite'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'

const dir = join(process.cwd(), 'db/migrations')
const migration = '0082_calendar_provider_feeds.sql'

it('0082 adds an empty RLS-protected table to a populated legacy schema without changing legacy rows', async () => {
  const d = await PGlite.create()
  try {
    for (const f of readdirSync(dir).filter((f) => f.endsWith('.sql') && f < migration).sort()) {
      await d.exec(readFileSync(join(dir, f), 'utf8'))
    }
    await d.exec(`INSERT INTO users (id, email, display_name) VALUES ('fixture-owner', 'owner@example.invalid', 'Fixture Owner');
      INSERT INTO calendar_feeds (user_id, token, last_fetched_at) VALUES ('fixture-owner', repeat('x', 43), now());`)
    const before = await d.query(`SELECT * FROM calendar_feeds`)
    const sql = readFileSync(join(dir, migration), 'utf8')
    expect(sql).not.toMatch(/^\s*(INSERT|UPDATE|DELETE|TRUNCATE|DROP)\b/im)
    await d.exec(sql)
    expect((await d.query(`SELECT * FROM calendar_feeds`)).rows).toEqual(before.rows)
    expect((await d.query(`SELECT 1 FROM calendar_provider_feeds`)).rows).toEqual([])
    expect((await d.query(`SELECT relrowsecurity AS enabled FROM pg_class WHERE oid = 'calendar_provider_feeds'::regclass`)).rows).toEqual([{ enabled: true }])
    await expect(d.exec(`INSERT INTO calendar_provider_feeds (user_id, provider) VALUES ('fixture-owner', 'apple')`)).rejects.toMatchObject({ code: '23514' })
    await d.exec(`INSERT INTO calendar_provider_feeds (user_id, provider) VALUES ('fixture-owner', 'google');
      DELETE FROM users WHERE id = 'fixture-owner';`)
    expect((await d.query(`SELECT 1 FROM calendar_provider_feeds`)).rows).toEqual([])
  } finally {
    await d.close()
  }
})
