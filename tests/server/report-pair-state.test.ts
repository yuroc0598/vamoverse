import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

// Pair-state on reads: blocked 'none' | 'byMe' | 'byThem' on the provider
// page, person page and profile read. Derives ONLY from the blocks tables
// (report-blind; every value reachable by plain Block), flag-independent,
// mutual rows read 'byMe'.

beforeEach(resetDb)
afterEach(() => { vi.unstubAllEnvs() })

const y = new Date().getUTCFullYear()

async function world() {
  const coach = await makeProvider('Alex Rivera', { coaching: true })
  await verifySafety(coach)
  const slug = (await db.query<{ slug: string }>(`SELECT slug FROM providers WHERE id = $1`, [coach.providerId]))[0]!.slug
  const dave = await makeUser('Dave Kim')
  const kid = (await as(dave)('family.addJunior', {
    displayName: 'Noah Kim', birthDate: `${y - 10}-03-01`, guardianConsent: true, level: { tier: 'green_ball' as const },
  })).id as string
  const { sessionIds: [sessionId] } = await makeSeries(coach, { capacity: 4, startTime: '09:00', audience: 'all' })
  await as(dave)('bookings.create', { sessionId, playerIds: [kid] })
  const threadId = ((await as(coach)('messages.start', { playerId: kid })) as unknown as { threadId: string }).threadId
  return { coach, slug, dave, kid, threadId }
}

describe('schedule.public pair state', () => {
  it('reads none by default, none signed out', async () => {
    const w = await world()
    expect((await as(w.dave)('schedule.public', { slug: w.slug })).blocked).toBe('none')
    expect((await as(null)('schedule.public', { slug: w.slug })).blocked).toBe('none')
  })

  it('reads byMe after I block, byThem after they block me, byMe on mutual', async () => {
    const w = await world()
    await as(w.dave)('messages.block', { threadId: w.threadId })
    expect((await as(w.dave)('schedule.public', { slug: w.slug })).blocked).toBe('byMe')
    expect((await as(w.coach)('schedule.public', { slug: w.slug })).blocked).toBe('none')
    await as(w.dave)('messages.unblock', { threadId: w.threadId })
    await as(w.coach)('messages.block', { threadId: w.threadId })
    expect((await as(w.dave)('schedule.public', { slug: w.slug })).blocked).toBe('byThem')
    await as(w.dave)('messages.block', { threadId: w.threadId })
    expect((await as(w.dave)('schedule.public', { slug: w.slug })).blocked).toBe('byMe')
  })

  it('is flag-independent (same values with reportV3 off)', async () => {
    const w = await world()
    vi.stubEnv('VAMO_REPORT_V3', '0')
    await as(w.dave)('messages.block', { threadId: w.threadId })
    expect((await as(w.dave)('schedule.public', { slug: w.slug })).blocked).toBe('byMe')
  })
})

describe('people.get pair state', () => {
  it('reads none/byMe/byThem against the contact user', async () => {
    const w = await world()
    expect((await as(w.coach)('people.get', { playerId: w.kid })).blocked).toBe('none')
    await as(w.coach)('messages.block', { threadId: w.threadId })
    expect((await as(w.coach)('people.get', { playerId: w.kid })).blocked).toBe('byMe')
    await as(w.coach)('messages.unblock', { threadId: w.threadId })
    await as(w.dave)('messages.block', { threadId: w.threadId })
    expect((await as(w.coach)('people.get', { playerId: w.kid })).blocked).toBe('byThem')
  })
})

describe('clients.get pair state', () => {
  it('reads none/byMe/byThem against the contact user', async () => {
    const w = await world()
    expect((await as(w.coach)('clients.get', { playerId: w.kid })).blocked).toBe('none')
    await as(w.coach)('messages.block', { threadId: w.threadId })
    expect((await as(w.coach)('clients.get', { playerId: w.kid })).blocked).toBe('byMe')
    await as(w.coach)('messages.unblock', { threadId: w.threadId })
    await as(w.dave)('messages.block', { threadId: w.threadId })
    expect((await as(w.coach)('clients.get', { playerId: w.kid })).blocked).toBe('byThem')
  })
})

describe('players.profile pair state', () => {
  it('reads none for visible profiles; blocked counterparts stay not-found', async () => {
    const w = await world()
    await as(w.dave)('account.update', { findVisibility: 'everyone' })
    expect((await as(w.coach)('players.profile', { userId: w.dave.userId })).blocked).toBe('none')
    await as(w.coach)('messages.block', { threadId: w.threadId })
    await expect(as(w.coach)('players.profile', { userId: w.dave.userId })).rejects.toMatchObject({ status: 404 })
  })
})

describe('players.search invite omission', () => {
  it('omits a pairwise-blocked counterpart silently', async () => {
    const w = await world()
    await as(w.dave)('account.update', { findVisibility: 'everyone' })
    const before = await as(w.coach)('players.search', { query: 'Dave Kim' })
    expect(before.results.some((r: { userId: string }) => r.userId === w.dave.userId)).toBe(true)
    await as(w.coach)('messages.block', { threadId: w.threadId })
    const after = await as(w.coach)('players.search', { query: 'Dave Kim' })
    expect(after.results.some((r: { userId: string }) => r.userId === w.dave.userId)).toBe(false)
  })
})
