import { readFileSync } from 'fs'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { addDays, todayIn } from '@/lib/time'
import { makeProvider, makeSeries, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'

beforeEach(resetDb)

const show = (who: Actor) => as(who)('account.update', { findVisibility: 'everyone' })
const connect = async (from: Actor, to: Actor) => {
  const { requestId } = await as(from)('connections.request', { userId: to.userId })
  await as(to)('connections.accept', { requestId })
}
const notFound = (viewer: Actor, userId: string) => expect(as(viewer)('players.profile', { userId })).rejects.toMatchObject({ code: 'not_found' })

async function world() {
  const viewer = await makeUser('Vera Viewer')
  const pat = await makeUser('Pat Player')
  await as(pat)('account.update', { findVisibility: 'everyone', city: 'Fremont' })
  await as(pat)('players.update', { playerId: pat.playerId, ntrp: 3.5 })
  const alex = await makeProvider('Alex Coach')
  await as(alex)('provider.update', { homeArea: 'San Jose' })
  await show(alex)
  return { viewer, pat, alex }
}

describe('the adult Find target and bounded profile read', () => {
  it('gives every Players result an explicit target: providers keep /p/{slug}, ordinary adults get the adult profile', async () => {
    const w = await world()
    const results = (await as(w.viewer)('players.search', { query: '' })).results
    const byName = (n: string) => results.find((r) => r.name === n)!
    expect(byName('Alex Coach').target).toEqual({ kind: 'provider', slug: 'alex-coach', userId: null, href: '/p/alex-coach' })
    expect(byName('Pat Player').target).toEqual({ kind: 'adult', slug: null, userId: w.pat.userId, href: `/players/${w.pat.userId}` })
    await db.query(`UPDATE providers SET listed = true WHERE id = $1`, [w.alex.providerId])
    await makeSeries(w.alex, { kind: 'group', title: 'Clinic', capacity: 4, startDate: addDays(todayIn('America/Los_Angeles'), 3), repeatWeekdays: null })
    const card = (await as(w.viewer)('find.search', {})).people.find((p) => p.name === 'Alex Coach')
    expect(card?.target).toEqual({ kind: 'provider', slug: 'alex-coach', userId: null, href: '/p/alex-coach' })
  })

  it('returns exactly the bounded profile and nothing about kids, family, contact or notes', async () => {
    const w = await world()
    const dave = await makeUser('Dave Kim')
    await show(dave)
    await as(dave)('family.addJunior', { displayName: 'Mia Kim', birthDate: '2014-03-03', guardianConsent: true, level: { tier: 'green_ball' } })
    const profile = await as(w.viewer)('players.profile', { userId: w.pat.userId })
    expect(Object.keys(profile).sort()).toEqual(['aboutMe', 'blocked', 'city', 'connection', 'name', 'photoUrl', 'ratingText', 'role', 'roleLabel', 'target', 'userId', 'username'])
    expect(profile).toMatchObject({ userId: w.pat.userId, name: 'Pat Player', role: 'player', roleLabel: 'Player', city: 'Fremont', ratingText: expect.any(String), connection: null })
    expect(JSON.stringify(profile)).not.toContain(w.pat.playerId)
    const parent = await as(await makeProvider('Coach Viewer'))('players.profile', { userId: dave.userId })
    const text = JSON.stringify(parent)
    expect(text).not.toMatch(/Mia|kids|birth|2014|email|phone|@example\.com|guardian/i)
    const mine = JSON.stringify(profile)
    expect(mine).not.toMatch(/@example\.com|\+1415/)
  })

  it('reports the real connection state, to the viewer only, and no player id or action flags', async () => {
    const w = await world()
    expect((await as(w.viewer)('players.profile', { userId: w.pat.userId })).connection).toBeNull()
    await as(w.viewer)('connections.request', { userId: w.pat.userId })
    expect((await as(w.viewer)('players.profile', { userId: w.pat.userId })).connection).toBe('sent')
    expect((await as(w.pat)('players.profile', { userId: w.viewer.userId })).connection).toBe('received')
    await connect(w.alex, w.pat)
    const asCoach = await as(w.alex)('players.profile', { userId: w.pat.userId })
    expect(asCoach.connection).toBe('connected')
    expect(Object.keys(asCoach)).not.toContain('playerId')
    expect(Object.keys(asCoach)).not.toContain('can')
  })

  it('refuses with not_found for self, an unknown id, a kid, a deleted account and someone who never finished setup', async () => {
    const w = await world()
    const dave = await makeUser('Dave Kim')
    const mia = await as(dave)('family.addJunior', { displayName: 'Mia Kim', birthDate: '2014-03-03', guardianConsent: true, level: { tier: 'green_ball' } })
    await notFound(w.viewer, w.viewer.userId)
    await notFound(w.viewer, 'usr_missing')
    await notFound(w.viewer, mia.id)
    const gone = await makeUser('Gone Player')
    await show(gone)
    await as(w.viewer)('players.profile', { userId: gone.userId })
    await db.query(`UPDATE users SET deleted_at = now(), display_name = 'Deleted user' WHERE id = $1`, [gone.userId])
    await notFound(w.viewer, gone.userId)
    expect((await as(w.viewer)('players.search', { query: '' })).results.map((r) => r.userId)).not.toContain(gone.userId)
    const unfinished = await makeUser('Unfinished', { onboard: false })
    await notFound(w.viewer, unfinished.userId)
  })

  it('rechecks blocks either way, a provider block and Who can find you on every open', async () => {
    const w = await world()
    await as(w.viewer)('players.profile', { userId: w.pat.userId })
    await db.query(`INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)`, [w.viewer.userId, w.pat.userId])
    await notFound(w.viewer, w.pat.userId)
    await notFound(w.pat, w.viewer.userId)
    await db.query(`DELETE FROM user_blocks`)
    await as(w.viewer)('players.profile', { userId: w.pat.userId })
    await db.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)`, [w.alex.providerId, w.viewer.userId])
    await notFound(w.viewer, w.alex.userId)
    await db.query(`DELETE FROM provider_blocks`)
    await as(w.viewer)('players.profile', { userId: w.alex.userId })
    const olive = await makeUser('Olive Private')
    await as(olive)('account.update', { findVisibility: 'connections' })
    await notFound(w.viewer, olive.userId)
    await connect(w.viewer, w.pat)
    await as(w.pat)('account.update', { findVisibility: 'connections' })
    expect((await as(w.viewer)('players.profile', { userId: w.pat.userId })).connection).toBe('connected')
    await as(w.pat)('account.update', { findVisibility: 'none' })
    await notFound(w.viewer, w.pat.userId)
  })

  it('shows a non-coach viewer only providers and tennis players, the same adults Players search finds', async () => {
    const w = await world()
    const quiet = await makeUser('Quiet Adult')
    await show(quiet)
    await db.query(`UPDATE users SET plays_tennis = false WHERE id = $1`, [quiet.userId])
    await notFound(w.viewer, quiet.userId)
    expect((await as(w.alex)('players.profile', { userId: quiet.userId })).name).toBe('Quiet Adult')
    expect((await as(w.viewer)('players.search', { query: 'Quiet' })).results).toEqual([])
    expect((await as(w.alex)('players.search', { query: 'Quiet' })).results.map((r) => r.name)).toEqual(['Quiet Adult'])
  })

  it('requires adult confirmation on the new paths: an onboarded account without it is not an adult-only result and not a profile, while legacy search is unchanged', async () => {
    const w = await world()
    const odd = await makeUser('Odd Unconfirmed')
    await show(odd)
    await as(w.viewer)('players.profile', { userId: odd.userId })
    await db.query(`UPDATE users SET adult_confirmed_at = NULL WHERE id = $1`, [odd.userId])
    await notFound(w.viewer, odd.userId)
    await notFound(w.alex, odd.userId)
    expect((await as(w.viewer)('players.search', { query: 'Odd', adultOnly: true })).results).toEqual([])
    expect((await as(w.alex)('players.search', { query: 'Odd', adultOnly: true })).results).toEqual([])
    expect((await as(w.viewer)('players.search', { query: 'Odd' })).results.map((r) => r.name)).toEqual(['Odd Unconfirmed'])
    expect((await as(w.viewer)('players.search', { query: '', adultOnly: true })).results.map((r) => r.userId)).not.toContain(odd.userId)
  })

  it('answers private and no-store when signed in, like the other Find reads', () => {
    const route = readFileSync('src/app/api/commands/[name]/route.ts', 'utf8')
    const set = /const PRIVATE_WHEN_SIGNED_IN = new Set\(\[([^\]]*)\]\)/.exec(route)![1]
    expect(set).toContain("'players.profile'")
  })
})
