import { PGlite } from '@electric-sql/pglite'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const DIR = join(process.cwd(), 'db', 'migrations')
const files = readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort()
const GROUP_TABLES = ['chat_group_announcements', 'chat_group_details', 'chat_group_pins']

async function apply(pg: PGlite, names: string[]) {
  for (const name of names) await pg.exec(readFileSync(join(DIR, name), 'utf8'))
}

const shape = async (pg: PGlite) => (await pg.query<{ table_name: string; column_name: string; data_type: string; is_nullable: string }>(
  `SELECT table_name, column_name, data_type, is_nullable FROM information_schema.columns WHERE table_name = ANY($1) ORDER BY table_name, ordinal_position`, [GROUP_TABLES])).rows

const PENDING = ['0056_group_details.sql', '0059_chat_notify_tiers.sql', '0063_chat_message_mentions.sql', '0071_group_details_display.sql']

const memberShape = async (pg: PGlite) => (await pg.query<{ column_name: string; data_type: string; is_nullable: string; column_default: string | null }>(
  `SELECT column_name, data_type, is_nullable, column_default FROM information_schema.columns WHERE table_name = 'conversation_members' AND column_name IN ('notify_tier', 'mute_until') ORDER BY column_name`)).rows

describe('migrations 0056 and 0059 together', () => {
  it('are unique, sort before 0061, and a database that already ran 0061 picks both up and ends with a fresh database’s shape', async () => {
    expect(files).toEqual(expect.arrayContaining(PENDING))
    expect(files.filter((f) => f.startsWith('0059_'))).toEqual(['0059_chat_notify_tiers.sql'])
    const fresh = await PGlite.create()
    const upgraded = await PGlite.create()
    try {
      await apply(fresh, files)
      await apply(upgraded, files.filter((f) => !PENDING.includes(f)))
      expect(await shape(upgraded)).toEqual([])
      expect(await memberShape(upgraded)).toEqual([])
      expect((await upgraded.query(`SELECT 1 FROM information_schema.columns WHERE table_name = 'providers' AND column_name = 'availability_revision'`)).rows).toHaveLength(1)
      await apply(upgraded, PENDING)
      expect(await shape(upgraded)).toEqual(await shape(fresh))
      expect(await memberShape(upgraded)).toEqual(await memberShape(fresh))
      const mentionShape = async (pg: PGlite) => (await pg.query(`SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_name = 'chat_message_mentions' ORDER BY ordinal_position`)).rows
      expect((await mentionShape(upgraded)).length).toBeGreaterThan(0)
      expect(await mentionShape(upgraded)).toEqual(await mentionShape(fresh))
      expect((await memberShape(upgraded)).map((c) => c.column_name)).toEqual(['mute_until', 'notify_tier'])
      const bad = await upgraded.query(`INSERT INTO conversation_members (conversation_id, user_id, notify_tier) VALUES ('x', 'y', 'bogus')`).then(() => 'ok', (e: Error) => e.message)
      expect(bad).not.toBe('ok')
    } finally { await fresh.close(); await upgraded.close() }
  })
})

describe('migration 0056_group_details', () => {
  it('is present, unique and sorts before 0057 and 0061, so a database that already ran 0061 still picks it up', () => {
    expect(files).toContain('0056_group_details.sql')
    expect(files).toContain('0061_calendar_availability.sql')
    expect(files.filter((f) => f.startsWith('0056_'))).toEqual(['0056_group_details.sql'])
    expect(files.indexOf('0056_group_details.sql')).toBeLessThan(files.indexOf('0057_camp_per_day.sql'))
  })

  it('applies on a fresh database and creates the three tables, their triggers and row security', async () => {
    const pg = await PGlite.create()
    try {
      await apply(pg, files)
      expect(await shape(pg)).not.toHaveLength(0)
      const triggers = (await pg.query<{ tgname: string }>(`SELECT tgname FROM pg_trigger WHERE NOT tgisinternal AND tgname LIKE 'chat_group_%' ORDER BY 1`)).rows.map((r) => r.tgname)
      expect(triggers).toEqual(['chat_group_announcements_immutable', 'chat_group_announcements_source', 'chat_group_pins_immutable', 'chat_group_pins_source'])
      const rls = (await pg.query<{ relname: string; relrowsecurity: boolean }>(`SELECT relname, relrowsecurity FROM pg_class WHERE relname = ANY($1) ORDER BY 1`, [GROUP_TABLES])).rows
      expect(rls.every((r) => r.relrowsecurity)).toBe(true)
    } finally { await pg.close() }
  })

  it('upgrades a disposable database that already applied 0061 (and everything else) and ends with the same shape as a fresh one', async () => {
    const fresh = await PGlite.create()
    const upgraded = await PGlite.create()
    try {
      await apply(fresh, files)
      await apply(upgraded, files.filter((f) => f !== '0056_group_details.sql' && f !== '0071_group_details_display.sql'))
      expect(await shape(upgraded)).toEqual([])
      expect((await upgraded.query(`SELECT 1 FROM information_schema.columns WHERE table_name = 'providers' AND column_name = 'availability_revision'`)).rows).toHaveLength(1)
      await apply(upgraded, ['0056_group_details.sql', '0071_group_details_display.sql'])
      expect(await shape(upgraded)).toEqual(await shape(fresh))
      const rowCounts = async (pg: PGlite) => (await pg.query<{ n: number }>(`SELECT (SELECT count(*) FROM chat_group_pins) + (SELECT count(*) FROM chat_group_announcements) + (SELECT count(*) FROM chat_group_details) AS n`)).rows[0].n
      expect(Number(await rowCounts(upgraded))).toBe(0)
    } finally { await fresh.close(); await upgraded.close() }
  })
})
