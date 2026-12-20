import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'

beforeEach(resetDb)

const names = async (who: Actor, input: Record<string, unknown> = {}) => (await as(who)('players.search', { query: '', ...input })).results.map((r) => r.name)

async function plain(name: string, city: string | null, ntrp: number | null): Promise<Actor> {
  const who = await makeUser(name)
  await as(who)('account.update', { findVisibility: 'everyone', ...(city ? { city } : {}) })
  if (ntrp !== null) await as(who)('players.update', { playerId: who.playerId, ntrp })
  return who
}

async function world() {
  const viewer = await plain('Vera Viewer', 'Palo Alto', null)
  const alex = await makeProvider('Alex Coach', { coaching: true, hitting: false })
  await as(alex)('provider.update', { homeArea: 'Fremont' })
  await as(alex)('account.update', { findVisibility: 'everyone' })
  const sam = await makeProvider('Sam Hitter', { coaching: false, hitting: true })
  await as(sam)('provider.update', { homeArea: 'San Jose' })
  await as(sam)('account.update', { findVisibility: 'everyone' })
  const kim = await makeProvider('Kim Both', { coaching: true, hitting: true })
  await as(kim)('provider.update', { homeArea: 'Oakland' })
  await as(kim)('account.update', { findVisibility: 'everyone' })
  const pat = await plain('Pat Low', 'Fremont', 3)
  const quinn = await plain('Quinn High', 'San Jose', 4.5)
  const rae = await plain('Rae Utr', 'Oakland', null)
  await db.query(`UPDATE players SET utr_singles = 8 WHERE id = $1`, [rae.playerId])
  return { viewer, alex, sam, kim, pat, quinn, rae }
}

describe('players.search: server-side filters before the limit', () => {
  it('filters by role in SQL; a dual-role adult matches both Coach and Paid hitting and keeps its real label', async () => {
    const w = await world()
    expect((await names(w.viewer, { role: 'coach' })).sort()).toEqual(['Alex Coach', 'Kim Both'])
    expect((await names(w.viewer, { role: 'hitter' })).sort()).toEqual(['Kim Both', 'Sam Hitter'])
    expect((await names(w.viewer, { role: 'player' })).sort()).toEqual(['Pat Low', 'Quinn High', 'Rae Utr', 'Vera Viewer'])
    const kim = (await as(w.viewer)('players.search', { query: 'Kim', role: 'coach' })).results[0]
    expect(kim).toMatchObject({ role: 'both', roleLabel: 'Coach · Paid hitting' })
  })

  it('filters by NTRP only: Up to 3.5 and 4.0+; a missing NTRP, even with a UTR, matches neither', async () => {
    const w = await world()
    expect(await names(w.viewer, { level: 'low' })).toEqual(['Pat Low'])
    expect(await names(w.viewer, { level: 'high' })).toEqual(['Quinn High'])
    expect(await names(w.viewer, { role: 'player' })).toContain('Rae Utr')
    await as(w.rae)('players.update', { playerId: w.rae.playerId, ntrp: 3.5 })
    expect((await names(w.viewer, { level: 'low' })).sort()).toEqual(['Pat Low', 'Rae Utr'])
    await as(w.rae)('players.update', { playerId: w.rae.playerId, ntrp: 4 })
    expect((await names(w.viewer, { level: 'high' })).sort()).toEqual(['Quinn High', 'Rae Utr'])
  })

  it('shows the viewer’s own listing unless a level filter rules it out', async () => {
    const w = await world()
    expect(await names(w.viewer, {})).toContain('Vera Viewer')
    await as(w.viewer)('players.update', { playerId: w.viewer.playerId, ntrp: 2 })
    expect(await names(w.viewer, { level: 'low' })).toContain('Vera Viewer')
    expect(await names(w.viewer, { level: 'high' })).not.toContain('Vera Viewer')
  })

  it('filters by area on the exact city, case-insensitively, across players and providers', async () => {
    const w = await world()
    expect((await names(w.viewer, { area: 'fremont' })).sort()).toEqual(['Alex Coach', 'Pat Low'])
    expect((await names(w.viewer, { area: 'San Jose' })).sort()).toEqual(['Quinn High', 'Sam Hitter'])
    expect((await names(w.viewer, { area: 'Oakland', role: 'player' }))).toEqual(['Rae Utr'])
    expect(await names(w.viewer, { area: 'Nowhere' })).toEqual([])
  })

  it('applies a real 20-mile radius from the viewer’s known city, reports nearApplied and nearCity, and omits both keys when no radius is asked', async () => {
    const w = await world()
    const near = await as(w.viewer)('players.search', { query: '', nearMiles: 20 })
    expect(near).toMatchObject({ nearApplied: true, nearCity: 'Palo Alto' })
    expect(near.results.map((r) => r.name).sort()).toEqual(['Alex Coach', 'Pat Low', 'Quinn High', 'Sam Hitter', 'Vera Viewer'])
    const far = await as(w.viewer)('players.search', { query: '', nearMiles: 5 })
    expect(far.results.map((r) => r.name)).toEqual(['Vera Viewer'])
    expect(Object.keys(await as(w.viewer)('players.search', { query: '' })).sort()).toEqual(['phone', 'results'])
  })

  it('does not invent a radius when the viewer’s city has no real distance data: nearApplied false, nothing filtered', async () => {
    const w = await world()
    await as(w.viewer)('account.update', { city: 'Atlantis' })
    const unknown = await as(w.viewer)('players.search', { query: '', nearMiles: 20 })
    expect(unknown).toMatchObject({ nearApplied: false, nearCity: null })
    expect(unknown.results.length).toBe(7)
    await db.query(`UPDATE users SET city = NULL WHERE id = $1`, [w.viewer.userId])
    expect(await as(w.viewer)('players.search', { query: '', nearMiles: 20 })).toMatchObject({ nearApplied: false, nearCity: null })
  })

  it('applies filters before the limit: a match beyond the 20th row is still returned, limit grows to 50 and stops there', async () => {
    const w = await world()
    for (let i = 0; i < 24; i++) await plain(`Aaron ${String.fromCharCode(97 + (i % 26))}${i}`.replace(/[0-9]/g, (d) => String.fromCharCode(97 + Number(d))), 'San Mateo', 2)
    expect((await as(w.viewer)('players.search', { query: '' })).results).toHaveLength(20)
    expect(await names(w.viewer, { level: 'high' })).toEqual(['Quinn High'])
    expect(await names(w.viewer, { role: 'hitter' })).toContain('Sam Hitter')
    expect((await as(w.viewer)('players.search', { query: '', limit: 30 })).results).toHaveLength(30)
    await expect(as(w.viewer)('players.search', { query: '', limit: 51 })).rejects.toBeTruthy()
  })

  it('keeps blocks and Who can find you ahead of every filter', async () => {
    const w = await world()
    await db.query(`INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)`, [w.quinn.userId, w.viewer.userId])
    await as(w.pat)('account.update', { findVisibility: 'none' })
    expect(await names(w.viewer, { level: 'high' })).toEqual([])
    expect(await names(w.viewer, { level: 'low' })).toEqual([])
    expect(await names(w.viewer, { area: 'Fremont' })).toEqual(['Alex Coach'])
  })

  it('adultOnly drops the child metadata and the query, while the legacy call shows a coach only their active students’ kids; children are never results', async () => {
    const w = await world()
    const dave = await makeUser('Dave Kim')
    await as(dave)('account.update', { findVisibility: 'everyone' })
    const mia = await as(dave)('family.addJunior', { displayName: 'Mia Kim', birthDate: '2014-03-03', guardianConsent: true, level: { tier: 'green_ball' } })
    const legacy = (await as(w.alex)('players.search', { query: 'Kim' })).results.find((r) => r.name === 'Dave Kim')!
    // No client row: non-student kid excluded under the 76-1 rule.
    expect(legacy.kids).toEqual([])
    await db.query(`INSERT INTO clients (provider_id, player_id, status, source) VALUES ($1, $2, 'active', 'booking') ON CONFLICT DO NOTHING`, [w.alex.providerId, mia.id])
    const withStudent = (await as(w.alex)('players.search', { query: 'Kim' })).results.find((r) => r.name === 'Dave Kim')!
    expect(withStudent.kids).toHaveLength(1)
    const adult = (await as(w.alex)('players.search', { query: 'Kim', adultOnly: true })).results.find((r) => r.name === 'Dave Kim')!
    expect(adult.kids).toEqual([])
    expect(JSON.stringify(await as(w.alex)('players.search', { query: '', adultOnly: true }))).not.toMatch(/Mia/)
    expect(await names(w.alex, { adultOnly: true, query: 'Mia' })).toEqual([])
    expect(await names(w.viewer, { query: 'Mia', adultOnly: true })).toEqual([])
  })
})
