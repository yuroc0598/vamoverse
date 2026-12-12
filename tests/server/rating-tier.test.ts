import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { commands } from '@/server/commands/registry'
import { ensureActor, loadActor, type Actor } from '@/server/modules/users/accounts'
import { newId } from '@/server/ids'
import { resetDb } from '../helpers/db'
import { forceBooking, makeProvider, makeSeries, makeUser, verifyMobile, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

const reload = async (a: Actor) => (await loadActor(db, a.userId))!
const newAccount = async (name = 'Nico') => verifyMobile(await ensureActor(db, { id: newId('usr'), email: `${name.toLowerCase()}@example.com`, name }), `+1415555${String(Math.floor(Math.random() * 9000) + 1000)}`)
async function oldAccount(name = 'Old') {
  const a = await newAccount(name)
  await db.query(`UPDATE users SET onboarded_at = now(), adult_confirmed_at = now() WHERE id = $1`, [a.userId])
  return reload(a)
}

describe('onboarding asks players for a level', () => {
  it('requires a rating or tier when the person plays, and records that they play', async () => {
    const a = await newAccount()
    await expect(as(a)('onboarding.complete', { displayName: 'Nico', adult: true, playsTennis: true })).rejects.toMatchObject({ details: { reason: 'level_required' } })
    const done = (await as(a)('onboarding.complete', { displayName: 'Nico', adult: true, playsTennis: true, level: { ntrp: '4.0' } })).actor
    expect(done).toMatchObject({ needsRatingOrTier: false })
    expect((await db.query(`SELECT plays_tennis FROM users WHERE id = $1`, [a.userId]))[0]).toEqual({ plays_tennis: true })
  })

  it('doesn’t ask coaches or parents who don’t play', async () => {
    const a = await newAccount('Coach')
    const done = (await as(a)('onboarding.complete', { displayName: 'Coach', adult: true, offersCoaching: true, playsTennis: false })).actor
    expect(done).toMatchObject({ needsRatingOrTier: false })
    await expect(as(done!)('provider.settings', {})).resolves.toBeTruthy()
  })

  it('refuses kids’ tiers for adults', async () => {
    const a = await newAccount()
    await expect(as(a)('onboarding.complete', { displayName: 'Nico', adult: true, playsTennis: true, level: { tier: 'orange_ball' } })).rejects.toMatchObject({ details: { reason: 'tier_juniors_only', field: 'level' } })
  })
})

describe('the level gate for existing accounts', () => {
  it('stops an existing player without a level everywhere except the allowlist', async () => {
    const old = await oldAccount()
    expect(old).toMatchObject({ needsRatingOrTier: true, canSkipLevel: true })
    await expect(as(old)('family.list', {})).rejects.toMatchObject({ code: 'forbidden', details: { reason: 'level_required' } })
    await expect(as(old)('account.get', {})).resolves.toBeTruthy()
    await expect(as(old)('profile.tierOptions', {})).resolves.toBeTruthy()
    const saved = await as(old)('account.setLevel', { playsTennis: true, level: { tier: 'beginner' } })
    expect(saved).toMatchObject({ needsRatingOrTier: false })
    await expect(as(saved!)('family.list', {})).resolves.toHaveLength(1)
  })

  it('covers every gated command (checked from the registry)', async () => {
    const exempt = Object.entries(commands)
      .filter(([, c]) => c.access !== 'public' && ((c as { verifiedPhone?: string }).verifiedPhone === 'exempt' || (c as { levelGate?: string }).levelGate === 'exempt'))
      .map(([n]) => n).sort()
    expect(exempt).toEqual(['account.delete', 'account.get', 'account.setLevel', 'account.setPassword', 'account.suggestUsername',
      'auth.completeReset', 'auth.signOutProof', 'devices.register', 'devices.unregister', 'notifications.list', 'notifications.markRead', 'notifications.preferences', 'notifications.setPreferences', 'onboarding.complete', 'qr.connect', 'qr.mine', 'qr.resolve', 'support.send'])
    const old = await oldAccount()
    for (const [name, c] of Object.entries(commands)) {
      if (c.access === 'public' || exempt.includes(name)) continue
      await expect(as(old)(name as never, {} as never), name).rejects.toMatchObject({ details: { reason: 'level_required' } })
    }
  })

  it('returns neutral QR refusals to a scanner who still needs a level', async () => {
    const old = await oldAccount()
    const target = await makeUser('QR Adult')
    const share = await as(target)('qr.mine', {})
    if (!share.eligible) throw new Error('Expected an eligible adult QR fixture')
    await expect(as(old)('qr.resolve', { code: share.code })).resolves.toEqual({ available: false })
    await expect(as(old)('qr.connect', { code: share.code })).resolves.toEqual({ available: false })
    expect((await as(target)('connections.requests', {})).incoming).toEqual([])
  })

  it('lets someone who never booked as a player say they don’t play; they still coach and book for kids, not for themselves', async () => {
    const coach = await makeProvider()
    const { sessionIds: [sessionId] } = await makeSeries(coach)
    const old = await oldAccount('Parent')
    const answered = await as(old)('account.setLevel', { playsTennis: false })
    expect(answered).toMatchObject({ needsRatingOrTier: false })
    await expect(as(answered!)('bookings.create', { sessionId })).rejects.toMatchObject({ details: { reason: 'rating_or_tier_missing' } })
  })

  it('makes anyone who booked as a player before enter a level', async () => {
    const coach = await makeProvider()
    const { sessionIds: [sessionId] } = await makeSeries(coach)
    const old = await oldAccount()
    await forceBooking(sessionId, old)
    const now = await reload(old)
    expect(now.canSkipLevel).toBe(false)
    await expect(as(now)('account.setLevel', { playsTennis: false })).rejects.toMatchObject({ details: { reason: 'cannot_skip_level' } })
    await expect(as(now)('account.setLevel', { playsTennis: true })).rejects.toMatchObject({ details: { reason: 'rating_or_tier_missing' } })
  })
})

describe('profile rules', () => {
  it('keeps a tier only without a rating, and never removes the last level', async () => {
    const maya = await makeUser('Maya')
    const rated = await as(maya)('players.update', { playerId: maya.playerId, ntrp: 3.5 })
    expect(rated).toMatchObject({ ntrp: 3.5, tier: null })
    await expect(as(maya)('players.update', { playerId: maya.playerId, tier: 'beginner' })).rejects.toMatchObject({ details: { reason: 'tier_with_rating' } })
    await expect(as(maya)('players.update', { playerId: maya.playerId, ntrp: null })).rejects.toMatchObject({ details: { reason: 'rating_or_tier_required' } })
    await expect(as(maya)('players.update', { playerId: maya.playerId, ntrp: null, tier: 'advanced' })).resolves.toMatchObject({ ntrp: null, tier: 'advanced' })
  })

  it('lists ratings with their source', async () => {
    const maya = await makeUser('Maya')
    await as(maya)('players.update', { playerId: maya.playerId, utrSingles: 8.2, utrProfileId: '123456', ntrp: 4 })
    const [me] = await as(maya)('family.list', {})
    expect(me.ratings).toEqual([
      { system: 'utr_singles', value: 8.2, source: 'utr_profile_linked' },
      { system: 'ntrp', value: 4, source: 'self_reported' },
    ])
    expect(me.needsRatingOrTier).toBe(false)
  })

  it('leaves juniors without a level unset, and kids’ tiers are for juniors', async () => {
    const dave = await makeUser('Dave')
    const birthDate = `${new Date().getUTCFullYear() - 9}-05-01`
    const kai = await as(dave)('family.addJunior', { displayName: 'Kai', birthDate, guardianConsent: true })
    expect(kai.tier).toBeNull()
    const listed = await as(dave)('family.list', {})
    expect(listed.find((p) => p.id === kai.id)?.needsRatingOrTier).toBe(true)
    await expect(as(dave)('family.addJunior', { displayName: 'Kim', birthDate, guardianConsent: true, level: { ntrp: 4, tier: 'orange_ball' } }))
      .rejects.toMatchObject({ details: { reason: 'tier_with_rating' } })
    const ora = await as(dave)('family.addJunior', { displayName: 'Ora', birthDate, guardianConsent: true, level: { tier: 'orange_ball' } })
    expect(ora.tier).toBe('orange_ball')
  })

  it('offers kids’ tiers only for juniors', async () => {
    const all = (await as(null)('profile.tierOptions', { junior: true })).tiers.map((t) => t.value)
    const adults = (await as(null)('profile.tierOptions', {})).tiers.map((t) => t.value)
    expect(all).toEqual(['red_ball', 'orange_ball', 'green_ball', 'new', 'beginner', 'advanced_beginner', 'intermediate', 'advanced'])
    expect(adults).toEqual(['new', 'beginner', 'advanced_beginner', 'intermediate', 'advanced'])
    const maya = await makeUser('Maya')
    expect((await as(maya)('profile.tierOptions', { playerId: maya.playerId })).tiers.map((t) => t.value)).toEqual(adults)
  })
})

describe('booking with levels', () => {
  it('refuses a player with neither a rating nor a tier, and says so in sessions.view', async () => {
    const coach = await makeProvider()
    await verifySafety(coach)
    const { sessionIds: [sessionId] } = await makeSeries(coach, { audience: 'all' })
    const dave = await makeUser('Dave')
    const kid = await as(dave)('family.addJunior', { displayName: 'Kai', birthDate: '2015-05-01', guardianConsent: true, level: { tier: 'green_ball' } })
    await db.query(`UPDATE players SET tier = NULL WHERE id = $1`, [kid.id])
    const view = await as(dave)('sessions.view', { sessionId })
    expect(view.family.find((p) => p.id === kid.id)).toMatchObject({ needsRatingOrTier: true, eligibility: { eligible: false, reason: 'rating_or_tier_missing' } })
    expect(view.family.find((p) => p.id === dave.playerId)).toMatchObject({ needsRatingOrTier: false, eligibility: { eligible: true } })
    await expect(as(dave)('bookings.create', { sessionId, playerIds: [kid.id] })).rejects.toMatchObject({ details: { reason: 'rating_or_tier_missing', playerId: kid.id } })
  })

  it('books tier-only players straight into tier sessions; others ask and the coach approves', async () => {
    const coach = await makeProvider()
    const { sessionIds: [tierSession] } = await makeSeries(coach, { levelTiers: ['beginner', 'intermediate'], capacity: 4 })
    const { sessionIds: [ratingSession] } = await makeSeries(coach, { levelSystem: 'ntrp', levelMin: 3, levelMax: 4, capacity: 4, startTime: '08:00' })
    const { sessionIds: [both] } = await makeSeries(coach, { levelSystem: 'ntrp', levelMin: 3, levelMax: 4, levelTiers: ['intermediate'], capacity: 4, startTime: '10:00' })
    const tierOnly = await makeUser('Tia')
    expect((await as(tierOnly)('bookings.create', { sessionId: tierSession })).booking.status).toBe('confirmed')
    expect((await as(tierOnly)('bookings.create', { sessionId: ratingSession })).booking.status).toBe('requested')
    expect((await as(tierOnly)('bookings.create', { sessionId: both })).booking.status).toBe('confirmed')
    const rated = await makeUser('Ray')
    await as(rated)('players.update', { playerId: rated.playerId, ntrp: 3.5 })
    expect((await as(rated)('bookings.create', { sessionId: tierSession })).booking.status).toBe('requested')
    expect((await as(rated)('bookings.create', { sessionId: ratingSession })).booking.status).toBe('confirmed')
  })
})
