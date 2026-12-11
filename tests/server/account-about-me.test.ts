import { PGlite } from '@electric-sql/pglite'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { db, tx } from '@/server/db'
import { resetDb } from '../helpers/db'
import { addDays, todayIn } from '@/lib/time'
import { makeProvider, makeSeries, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'

beforeEach(resetDb)

const aboutOf = async (who: Actor) => (await as(who)('account.get', {})).aboutMe
const show = (who: Actor) => as(who)('account.update', { findVisibility: 'everyone' })
const profile = (viewer: Actor, userId: string) => as(viewer)('players.profile', { userId })

describe('About me on the account', () => {
  it('is null at first, saved trimmed with its line breaks, cleared by empty text or null, and left alone when omitted', async () => {
    const maya = await makeUser('Maya Chen')
    expect(await aboutOf(maya)).toBeNull()
    await as(maya)('account.update', { aboutMe: '  Left-handed.\r\nLove doubles.\rSee you at the courts.  \n' })
    expect(await aboutOf(maya)).toBe('Left-handed.\nLove doubles.\nSee you at the courts.')
    await as(maya)('account.update', { city: 'Fremont' })
    expect(await aboutOf(maya)).toBe('Left-handed.\nLove doubles.\nSee you at the courts.')
    await as(maya)('account.update', { aboutMe: '   \n ' })
    expect(await aboutOf(maya)).toBeNull()
    await as(maya)('account.update', { aboutMe: 'Hi' })
    await as(maya)('account.update', { aboutMe: null })
    expect(await aboutOf(maya)).toBeNull()
    expect((await db.query(`SELECT about_me FROM users WHERE id = $1`, [maya.userId]))).toEqual([{ about_me: null }])
  })

  it('normalizes once: NBSP-only clears, an interior NBSP and a tab stay, and a ZWJ family sequence is counted by code points like the database does', async () => {
    const maya = await makeUser('Maya Chen')
    await as(maya)('account.update', { aboutMe: '\u00A0\u00A0\n\t ' })
    expect(await aboutOf(maya)).toBeNull()
    await as(maya)('account.update', { aboutMe: '\u00A0a\u00A0b\tc\u00A0' })
    expect(await aboutOf(maya)).toBe('a\u00A0b\tc')
    const family = '👨‍👩‍👧‍👦'
    expect([...family].length).toBe(7)
    await as(maya)('account.update', { aboutMe: family.repeat(71) })
    expect([...(await aboutOf(maya))!].length).toBe(497)
    await expect(as(maya)('account.update', { aboutMe: family.repeat(72) })).rejects.toMatchObject({ details: { reason: 'about_me_too_long', max: 500 } })
    expect((await db.query<{ n: number }>(`SELECT char_length(about_me)::int AS n FROM users WHERE id = $1`, [maya.userId]))[0].n).toBe(497)
  })

  it('autosaves idempotently: the same whole text again changes nothing', async () => {
    const maya = await makeUser('Maya Chen')
    for (let i = 0; i < 3; i++) await as(maya)('account.update', { aboutMe: 'Same text' })
    expect(await aboutOf(maya)).toBe('Same text')
  })

  it('counts Unicode characters, not UTF-16 units: 500 emoji fit and 501 are refused with the typed failure', async () => {
    const maya = await makeUser('Maya Chen')
    await as(maya)('account.update', { aboutMe: 'a'.repeat(500) })
    expect((await aboutOf(maya))!.length).toBe(500)
    await as(maya)('account.update', { aboutMe: '🎾'.repeat(500) })
    expect([...(await aboutOf(maya))!].length).toBe(500)
    const refused = as(maya)('account.update', { aboutMe: '🎾'.repeat(501) })
    await expect(refused).rejects.toMatchObject({ code: 'bad_request', status: 400, details: { reason: 'about_me_too_long', field: 'aboutMe', max: 500 } })
    await expect(as(maya)('account.update', { aboutMe: 'b'.repeat(501) })).rejects.toMatchObject({ details: { reason: 'about_me_too_long' } })
    expect([...(await aboutOf(maya))!].length).toBe(500)
  })

  it('refuses control characters and unpaired surrogates, and a refused update writes nothing else in the same call', async () => {
    const maya = await makeUser('Maya Chen')
    await as(maya)('account.update', { city: 'Fremont', aboutMe: 'Before' })
    for (const bad of ['a\u0000b', 'a\u0007b', 'a\u001Bb', 'a\u007Fb', 'a\ud800b']) {
      await expect(as(maya)('account.update', { city: 'Oakland', aboutMe: bad })).rejects.toMatchObject({ code: 'bad_request', details: { reason: 'about_me_invalid', field: 'aboutMe' } })
    }
    await as(maya)('account.update', { aboutMe: 'Tab\there' })
    expect(await aboutOf(maya)).toBe('Tab\there')
    await expect(as(maya)('account.update', { city: 'Oakland', aboutMe: 'x'.repeat(501) })).rejects.toMatchObject({ details: { reason: 'about_me_too_long' } })
    expect((await as(maya)('account.get', {})).city).toBe('Fremont')
  })

  it('is cleared when the account is deleted', async () => {
    const maya = await makeUser('Maya Chen')
    await as(maya)('account.update', { aboutMe: 'Hello' })
    await as(maya)('account.delete', { confirm: 'DELETE' })
    expect(await db.query(`SELECT about_me FROM users WHERE id = $1`, [maya.userId])).toEqual([{ about_me: null }])
  })
})

describe('where other people can read About me', () => {
  it('shows it on an adult profile the viewer can already open, null when empty, and never opens a profile that was closed', async () => {
    const viewer = await makeUser('Vera Viewer')
    const pat = await makeUser('Pat Player')
    await show(pat)
    expect((await profile(viewer, pat.userId)).aboutMe).toBeNull()
    await as(pat)('account.update', { aboutMe: 'Hitting partner wanted.' })
    expect((await profile(viewer, pat.userId)).aboutMe).toBe('Hitting partner wanted.')
    await as(pat)('account.update', { findVisibility: 'none' })
    await expect(profile(viewer, pat.userId)).rejects.toMatchObject({ code: 'not_found' })
  })

  it('adds exactly one key to the adult profile', async () => {
    const viewer = await makeUser('Vera Viewer')
    const pat = await makeUser('Pat Player')
    await show(pat)
    expect(Object.keys(await profile(viewer, pat.userId)).sort()).toEqual(['aboutMe', 'blocked', 'city', 'connection', 'name', 'photoUrl', 'ratingText', 'role', 'roleLabel', 'target', 'userId', 'username'])
  })

  it('shows the coach account’s About me on the public coach page next to the unchanged legacy bio', async () => {
    const viewer = await makeUser('Vera Viewer')
    const coach = await makeProvider('Alex Coach')
    await as(coach)('provider.update', { bio: 'Twenty years of coaching.' })
    const before = await as(viewer)('find.page', { slug: 'alex-coach' })
    expect(before.provider.aboutMe).toBeNull()
    expect(before.provider.bio).toBe('Twenty years of coaching.')
    await as(coach)('account.update', { aboutMe: 'I grew up on clay.' })
    const after = await as(viewer)('find.page', { slug: 'alex-coach' })
    expect(after.provider.aboutMe).toBe('I grew up on clay.')
    expect(after.provider.bio).toBe('Twenty years of coaching.')
    await as(coach)('provider.update', { bio: 'New bio.' })
    expect((await as(viewer)('find.page', { slug: 'alex-coach' })).provider.aboutMe).toBe('I grew up on clay.')
  })

  it('is not a discovery signal: Players, Find and the legacy provider search match names and bios but never About me', async () => {
    const viewer = await makeUser('Vera Viewer')
    const pat = await makeUser('Pat Player')
    const alex = await makeProvider('Alex Coach')
    await show(pat)
    await show(alex)
    await db.query(`UPDATE providers SET listed = true WHERE id = $1`, [alex.providerId])
    await makeSeries(alex, { kind: 'group', title: 'Clinic', capacity: 4, startDate: addDays(todayIn('America/Los_Angeles'), 3), repeatWeekdays: null })
    await as(alex)('provider.update', { bio: 'ostrichword is my legacy bio' })
    await as(pat)('account.update', { aboutMe: 'zanzibarquokka everywhere' })
    await as(alex)('account.update', { aboutMe: 'zanzibarquokka for coaches' })
    expect((await as(viewer)('players.search', { query: 'Pat' })).results.map((r) => r.name)).toContain('Pat Player')
    expect((await as(viewer)('find.providers', { query: 'ostrichword' })).map((p) => p.name)).toEqual(['Alex Coach'])
    expect((await as(viewer)('find.search', { q: 'Alex' })).people.map((p) => p.name)).toContain('Alex Coach')
    expect((await as(viewer)('players.search', { query: 'zanzibarquokka' })).results).toEqual([])
    expect(await as(viewer)('find.providers', { query: 'zanzibarquokka' })).toEqual([])
    expect((await as(viewer)('find.search', { q: 'zanzibarquokka' })).people).toEqual([])
  })

  it('is absent from lists and from the coach’s own people pages, and closed profiles stay closed to a blocked viewer and to a hidden adult', async () => {
    const viewer = await makeUser('Vera Viewer')
    const pat = await makeUser('Pat Player')
    const coach = await makeProvider('Alex Coach')
    await show(pat)
    await as(pat)('account.update', { aboutMe: 'canary-about-me-text' })
    const list = JSON.stringify((await as(viewer)('players.search', { query: 'Pat' })).results)
    expect(list).not.toContain('canary-about-me-text')
    expect(Object.keys((await as(viewer)('players.search', { query: 'Pat' })).results[0])).not.toContain('aboutMe')
    await as(pat)('account.update', { findVisibility: 'connections' })
    await expect(profile(viewer, pat.userId)).rejects.toMatchObject({ code: 'not_found' })
    await as(pat)('account.update', { findVisibility: 'everyone' })
    expect((await profile(viewer, pat.userId)).aboutMe).toBe('canary-about-me-text')
    const { requestId } = await as(viewer)('connections.request', { userId: pat.userId })
    await as(pat)('connections.block', { requestId })
    await expect(profile(viewer, pat.userId)).rejects.toMatchObject({ code: 'not_found' })
    expect(coach.userId).not.toBe(pat.userId)
  })

  it('keeps children private: a family’s kids carry no About me and a guardian profile shows only the guardian’s own text', async () => {
    const viewer = await makeUser('Vera Viewer')
    const dad = await makeUser('Dave Parent')
    await show(dad)
    await as(dad)('account.update', { aboutMe: 'Dad of two juniors.' })
    await as(dad)('family.addJunior', { displayName: 'Leo Cruz', birthDate: '2014-03-03', guardianConsent: true, level: { tier: 'green_ball' } })
    const kids = await db.query<{ id: string }>(`SELECT id FROM players WHERE guardian_user_id = $1`, [dad.userId])
    expect(kids).toHaveLength(1)
    const columns = await db.query<{ column_name: string }>(`SELECT column_name FROM information_schema.columns WHERE table_name = 'players'`)
    expect(columns.map((c) => c.column_name)).not.toContain('about_me')
    const seen = await profile(viewer, dad.userId)
    expect(seen.aboutMe).toBe('Dad of two juniors.')
    expect(JSON.stringify(seen)).not.toContain('Leo')
    await as(dad)('account.update', { aboutMe: null })
    expect((await profile(viewer, dad.userId)).aboutMe).toBeNull()
  })

  it('is cleared with the account, so a deleted coach’s public page is gone and the stored text is null', async () => {
    const viewer = await makeUser('Vera Viewer')
    const coach = await makeProvider('Alex Coach')
    await as(coach)('account.update', { aboutMe: 'canary-before-delete' })
    expect((await as(viewer)('find.page', { slug: 'alex-coach' })).provider.aboutMe).toBe('canary-before-delete')
    await as(coach)('account.delete', { confirm: 'DELETE' })
    await expect(as(viewer)('find.page', { slug: 'alex-coach' })).rejects.toMatchObject({ code: 'not_found' })
    expect(await db.query(`SELECT about_me FROM users WHERE id = $1`, [coach.userId])).toEqual([{ about_me: null }])
  })
})

const DIR = join(process.cwd(), 'db', 'migrations')
const files = readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort()
const THIS = '0077_account_about_me.sql'
type Run = (sql: string) => Promise<Record<string, unknown>[]>
const shape = async (run: Run) => ({
  columns: await run(`SELECT column_name, data_type, is_nullable, column_default FROM information_schema.columns WHERE table_name = 'users' ORDER BY column_name`),
  constraints: await run(`SELECT conname, pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conrelid = 'users'::regclass AND contype <> 'n' ORDER BY conname`),
  indexes: await run(`SELECT indexname, indexdef FROM pg_indexes WHERE tablename = 'users' ORDER BY indexname`),
})
class RolledBack extends Error {}

describe('0077 on a database that already holds accounts', () => {
  it('adds one nullable length-checked column to a faithful pre-0077 users table, leaves every account untouched, and leaves the shared database unchanged', async () => {
    const pre = await PGlite.create()
    const post = await PGlite.create()
    try {
      for (const name of files.filter((f) => f < THIS)) await pre.exec(readFileSync(join(DIR, name), 'utf8'))
      for (const name of files.filter((f) => f <= THIS)) await post.exec(readFileSync(join(DIR, name), 'utf8'))
      const preShape = await shape(async (sql) => (await pre.query(sql)).rows as Record<string, unknown>[])
      const postShape = await shape(async (sql) => (await post.query(sql)).rows as Record<string, unknown>[])
      expect(preShape).not.toEqual(postShape)
      expect(readFileSync(join(DIR, THIS), 'utf8').split(';').map((s) => s.trim()).filter(Boolean)).toHaveLength(1)

      await makeUser('Maya Chen')
      await makeProvider('Alex Coach')
      const before = await db.query<Record<string, unknown>>(`SELECT * FROM users ORDER BY id`)
      expect(before.length).toBeGreaterThanOrEqual(2)

      await tx(async (t) => {
        await t.query(`ALTER TABLE users DROP COLUMN about_me`)
        expect(await shape((sql) => t.query(sql))).toMatchObject({
          columns: expect.arrayContaining(preShape.columns),
          constraints: expect.arrayContaining(preShape.constraints),
          indexes: expect.arrayContaining(preShape.indexes),
        })
        const old = await t.query<Record<string, unknown>>(`SELECT * FROM users ORDER BY id`)
        await t.query(readFileSync(join(DIR, THIS), 'utf8'))
        expect(await shape((sql) => t.query(sql))).toMatchObject({
          columns: expect.arrayContaining(postShape.columns),
          constraints: expect.arrayContaining(postShape.constraints),
          indexes: expect.arrayContaining(postShape.indexes),
        })
        const after = await t.query<Record<string, unknown>>(`SELECT * FROM users ORDER BY id`)
        expect(after.map(({ about_me, ...rest }) => ({ about_me, rest }))).toEqual(old.map((row) => ({ about_me: null, rest: row })))
        await t.query('SAVEPOINT bad')
        await expect(t.query(`UPDATE users SET about_me = '' WHERE id = $1`, [before[0].id])).rejects.toThrow()
        await t.query('ROLLBACK TO SAVEPOINT bad')
        await expect(t.query(`UPDATE users SET about_me = $2 WHERE id = $1`, [before[0].id, 'x'.repeat(501)])).rejects.toThrow()
        throw new RolledBack()
      }).catch((error) => { if (!(error instanceof RolledBack)) throw error })

      expect(await shape((sql) => db.query(sql))).toMatchObject({
        columns: expect.arrayContaining(postShape.columns),
        constraints: expect.arrayContaining(postShape.constraints),
        indexes: expect.arrayContaining(postShape.indexes),
      })
      expect(await db.query(`SELECT * FROM users ORDER BY id`)).toEqual(before)
    } finally {
      await pre.close()
      await post.close()
    }
  })
})
