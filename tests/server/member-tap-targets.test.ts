import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { addClient } from '@/server/modules/clients/clients'
import { memberTaps } from '@/server/modules/messaging/messages'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'

beforeEach(resetDb)

const everyone = (who: Actor) => as(who)('account.update', { findVisibility: 'everyone' })

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await verifySafety(coach)
  const [maya, dana, pat] = await Promise.all([makeUser('Maya Chen'), makeUser('Dana Cruz'), makeUser('Pat Parent')])
  await Promise.all([everyone(maya), everyone(dana), everyone(pat)])
  const kid = await as(dana)('family.addJunior', { displayName: 'Leo Cruz', birthDate: '2014-03-03', guardianConsent: true, level: { tier: 'green_ball' } })
  const series = await makeSeries(coach, { title: 'Clinic', audience: 'all', capacity: 10 })
  await as(maya)('bookings.create', { sessionId: series.sessionIds[0] })
  await as(dana)('bookings.create', { sessionId: series.sessionIds[0], playerIds: [kid.id] })
  await as(pat)('bookings.create', { sessionId: series.sessionIds[0] })
  const threadId = (await as(coach)('messages.start', { offeringId: series.offering.id })).threadId
  const mayaPlayer = (await db.query<{ id: string }>(`SELECT id FROM players WHERE user_id = $1 AND guardian_user_id IS NULL`, [maya.userId]))[0].id
  await addClient(db, coach.providerId, mayaPlayer, 'booking')
  await db.query(
    `UPDATE clients SET status = 'archived' WHERE provider_id = $1 AND player_id IN (SELECT id FROM players WHERE user_id = $2)`,
    [coach.providerId, pat.userId])
  return { coach, maya, dana, pat, kid, threadId, mayaPlayer }
}

const detailsOf = (who: Actor, threadId: string) => as(who)('messages.groupDetails', { threadId })
describe('member photo tap targets (182)', () => {
  it('gives the coach a student tap for their own active client, keeping the person profile', async () => {
    const w = await world()
    const details = await as(w.coach)('messages.groupDetails', { threadId: w.threadId })
    const maya = details.members.find((m) => m.label === 'Maya Chen')!
    expect(maya.profile).toEqual({ type: 'person', playerId: w.mayaPlayer })
    expect(maya.tap).toEqual({ kind: 'student', playerId: w.mayaPlayer })
    const viaMembers = await as(w.coach)('messages.members', { threadId: w.threadId })
    const mayaMember = viaMembers.members.find((m) => m.label === 'Maya Chen')!
    expect('tap' in mayaMember).toBe(false)
  })

  it('gives a parent of a junior client the junior student tap, and other adults a player tap', async () => {
    const w = await world()
    const members = (await detailsOf(w.coach, w.threadId)).members
    const dana = members.find((m) => m.label === 'Dana Cruz')!
    expect(dana.profile).toBeNull()
    expect(dana.tap).toEqual({ kind: 'student', playerId: w.kid.id })
    const pat = members.find((m) => m.label === 'Pat Parent')!
    expect(pat.tap).toEqual({ kind: 'player', userId: w.pat.userId })
    expect(members.find((m) => m.label === 'Alex Rivera')?.tap).toEqual({ kind: 'provider', slug: expect.any(String) })
  })

  it('gives nicknames an alias tap and blocked or hidden adults null', async () => {
    const w = await world()
    const asMaya = await detailsOf(w.maya, w.threadId)
    const aliases = asMaya.members.filter((m) => !m.me && m.shownAs === 'alias')
    expect(aliases.length).toBeGreaterThan(0)
    for (const m of aliases) expect(m.tap).toEqual({ kind: 'alias' })
    await db.query(`INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)`, [w.coach.userId, w.dana.userId])
    const blocked = (await detailsOf(w.coach, w.threadId)).members.find((m) => m.label === 'Dana Cruz')!
    expect(blocked.tap).toBeNull()
  })

  it('never gives a parent viewer student targets', async () => {
    const w = await world()
    const members = (await detailsOf(w.pat, w.threadId)).members
    expect(members.some((m) => m.tap !== null && (m.tap as { kind: string }).kind === 'student')).toBe(false)
  })

  it('gives the coach a student tap for a minor client on their own account', async () => {
    const w = await world()
    const teen = await makeUser('Teen', { onboard: false })
    const selfId = (await db.query<{ id: string }>(`SELECT id FROM players WHERE user_id = $1`, [teen.userId]))[0].id
    await db.query(`UPDATE players SET birth_date = $2 WHERE id = $1`, [selfId, `${new Date().getFullYear() - 15}-06-01`])
    await addClient(db, w.coach.providerId, selfId, 'booking')
    const taps = await memberTaps(db, w.coach, [{ userId: teen.userId, shownAs: 'real' }])
    expect(taps.get(teen.userId)?.tap).toEqual({ kind: 'student', playerId: selfId })
    expect(taps.get(teen.userId)?.profile).toEqual({ type: 'person', playerId: selfId })
  })
})
