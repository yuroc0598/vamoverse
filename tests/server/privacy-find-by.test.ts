import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'

// Find-me-by switches (0148): per-channel gates on people search.

beforeEach(async () => {
  vi.stubEnv('VAMO_PRIVACY', '1')
  await resetDb()
})
afterEach(() => { vi.unstubAllEnvs() })

const levels = ['everyone', 'connections', 'none'] as const

describe('me.privacy', () => {
  it('gets defaults and sets per channel', async () => {
    const maya = await makeUser('Maya Chen')
    expect(await as(maya)('me.privacy.get', {})).toMatchObject({ findByName: 'everyone', findByUsername: 'everyone', findByPhone: 'everyone', findByEmail: 'everyone', hasJunior: false, juniorNames: [] })
    expect(await as(maya)('me.privacy.set', { findByPhone: 'none' }))
      .toMatchObject({ findByName: 'everyone', findByPhone: 'none', findByEmail: 'everyone' })
  })

  it('caps juniors at connections', async () => {
    const young = await makeUser('Young Player')
    await db.query(`UPDATE users SET adult_confirmed_at = NULL WHERE id = $1`, [young.userId])
    await expect(as(young)('me.privacy.set', { findByName: 'everyone' }))
      .rejects.toMatchObject({ details: { reason: 'junior_cap' } })
    expect(await as(young)('me.privacy.set', { findByName: 'connections' }))
      .toMatchObject({ findByName: 'connections' })
  })

  it('refuses while the flag is off', async () => {
    vi.stubEnv('VAMO_PRIVACY', '0')
    const maya = await makeUser('Maya Chen')
    await expect(as(maya)('me.privacy.get', {})).rejects.toMatchObject({ details: { reason: 'privacy_off' } })
    await expect(as(maya)('me.privacy.set', { findByName: 'none' })).rejects.toMatchObject({ details: { reason: 'privacy_off' } })
  })

  it('reports guardian juniors for the kids note', async () => {
    const dave = await makeUser('Dave Kim')
    await as(dave)('family.addJunior', { displayName: 'Noah Kim', birthDate: '2016-03-01', guardianConsent: true, level: { tier: 'green_ball' as const } })
    expect(await as(dave)('me.privacy.get', {})).toMatchObject({ hasJunior: true, juniorNames: ['Noah Kim'] })
  })

  it('legacy account.update mirrors to all channels', async () => {
    const maya = await makeUser('Maya Chen')
    await as(maya)('account.update', { findVisibility: 'none' })
    expect(await as(maya)('me.privacy.get', {})).toMatchObject({ findByName: 'none', findByUsername: 'none', findByPhone: 'none', findByEmail: 'none' })
  })

  it('switch flips never touch the overall switch', async () => {
    const maya = await makeUser('Maya Chen')
    await as(maya)('me.privacy.set', { findByName: 'none', findByUsername: 'none', findByPhone: 'none', findByEmail: 'none' })
    const [row] = await db.query<{ v: string }>(`SELECT find_visibility AS v FROM users WHERE id = $1`, [maya.userId])
    expect(row.v).toBe('everyone')
    await as(maya)('me.privacy.set', { findByName: 'everyone' })
    const [row2] = await db.query<{ v: string }>(`SELECT find_visibility AS v FROM users WHERE id = $1`, [maya.userId])
    expect(row2.v).toBe('everyone')
  })
})

describe('players.search channel gates', () => {
  it.each(levels)('name search respects name_searchable=%s', async (level) => {
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    const target = await makeUser('Zelda Zebra')
    await db.query(`UPDATE users SET name_searchable = $2 WHERE id = $1`, [target.userId, level])
    const res = await as(coach)('players.search', { query: 'Zelda' })
    const seen = (res.results as { userId: string }[]).some((r) => r.userId === target.userId)
    expect(seen).toBe(level === 'everyone')
  })

  it('name off hides display matches but @handle still finds (frames 07/11)', async () => {
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    const target = await makeUser('Maya Chen')
    await db.query(`UPDATE users SET username = 'mayachen', name_searchable = 'none' WHERE id = $1`, [target.userId])
    expect((await as(coach)('players.search', { query: 'Maya Chen' })).results as unknown[]).toHaveLength(0)
    const byHandle = await as(coach)('players.search', { query: '@mayachen' })
    expect((byHandle.results as { userId: string }[]).some((r) => r.userId === target.userId)).toBe(true)
    await db.query(`UPDATE users SET find_by_username = 'none' WHERE id = $1`, [target.userId])
    expect((await as(coach)('players.search', { query: '@mayachen' })).results as unknown[]).toHaveLength(0)
  })

  it('flag off falls back to the overall switch (exact 6.5)', async () => {
    vi.stubEnv('VAMO_PRIVACY', '0')
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    const target = await makeUser('Zelda Zebra')
    await db.query(`UPDATE users SET find_visibility = 'none', name_searchable = 'everyone', find_by_username = 'everyone' WHERE id = $1`, [target.userId])
    expect((await as(coach)('players.search', { query: 'Zelda' })).results as unknown[]).toHaveLength(0)
  })

  it('phone exact respects find_by_phone, email exact respects find_by_email', async () => {    const coach = await makeProvider('Alex Rivera', { coaching: true })
    const target = await makeUser('Pam Phones')
    await db.query(`UPDATE users SET phone = '+14155550199', phone_verified_at = now(), find_by_phone = 'none', email = 'pam@example.com', find_by_email = 'none' WHERE id = $1`, [target.userId])
    expect((await as(coach)('players.search', { query: '+14155550199' })).results as unknown[]).toHaveLength(0)
    expect((await as(coach)('players.search', { query: 'pam@example.com' })).results as unknown[]).toHaveLength(0)
    await db.query(`UPDATE users SET find_by_phone = 'everyone', find_by_email = 'everyone' WHERE id = $1`, [target.userId])
    const byPhone = await as(coach)('players.search', { query: '+14155550199' })
    expect((byPhone.results as { userId: string }[]).some((r) => r.userId === target.userId)).toBe(true)
    const byEmail = await as(coach)('players.search', { query: 'pam@example.com' })
    expect((byEmail.results as { userId: string }[]).some((r) => r.userId === target.userId)).toBe(true)
  })

  it('exact contact lookup finds non-player parents (name discovery still filters them)', async () => {
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    const parent = await makeUser('Pat Parent')
    await db.query(`UPDATE users SET plays_tennis = false, phone = '+14155550188', phone_verified_at = now(), email = 'pat@example.com' WHERE id = $1`, [parent.userId])
    const byEmail = await as(coach)('players.search', { query: 'pat@example.com' })
    expect((byEmail.results as { userId: string }[]).some((r) => r.userId === parent.userId)).toBe(true)
    const byPhone = await as(coach)('players.search', { query: '+14155550188' })
    expect((byPhone.results as { userId: string }[]).some((r) => r.userId === parent.userId)).toBe(true)
    const peer = await makeUser('Sam Peer')
    const byName = await as(peer)('players.search', { query: 'Pat Parent' })
    expect((byName.results as { userId: string }[]).some((r) => r.userId === parent.userId)).toBe(false)
  })
})
