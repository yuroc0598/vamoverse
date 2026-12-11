import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { inviteCode, makeProvider, makeSeries, makeUser, startSession, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'

beforeEach(resetDb)

const reason = (p: Promise<unknown>) => p.then(() => 'ok', (e) => `${e.status}:${e.details?.reason ?? e.code}`)
const ids = (rows: { sessionId: string }[]) => rows.map((r) => r.sessionId)

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await verifySafety(coach)
  const other = await makeProvider('Olivia Other')
  const maya = await makeUser('Maya Chen')
  const sam = await makeUser('Sam Okafor')
  const dave = await makeUser('Dave Kim')
  await as(dave)('family.addJunior', { displayName: 'Leo Kim', birthDate: '2014-03-03', guardianConsent: true, level: { tier: 'green_ball' } })
  const leo = (await db.query<{ id: string }>(`SELECT id FROM players WHERE guardian_user_id = $1`, [dave.userId]))[0].id
  const code = await inviteCode(coach)
  await as(maya)('clients.join', { code, playerId: maya.playerId })
  await as(sam)('clients.join', { code, playerId: sam.playerId })
  await as(dave)('clients.join', { code, playerId: leo })
  const mine = (await makeSeries(coach, { kind: 'private', title: 'Private', capacity: 1, repeatWeekdays: null })).sessionIds[0]
  const clinic = (await makeSeries(coach, { kind: 'group', title: 'Clinic', capacity: 4, audience: 'all', repeatWeekdays: null, startTime: '19:30' })).sessionIds[0]
  const olivia = (await makeSeries(other, { kind: 'private', title: 'Olivia private', capacity: 1, repeatWeekdays: null, startTime: '17:00' })).sessionIds[0]
  await as(maya)('bookings.create', { sessionId: mine })
  await as(dave)('bookings.create', { sessionId: clinic, playerIds: [leo] })
  await as(maya)('bookings.create', { sessionId: clinic })
  await as(sam)('bookings.create', { sessionId: clinic })
  await as(maya)('bookings.create', { sessionId: olivia })
  await startSession(mine, 3)
  await startSession(clinic, 4)
  await startSession(olivia, 8)
  await db.query(`UPDATE bookings SET status = 'attended' WHERE status = 'confirmed'`)
  await as(coach)('lessons.saveNote', { sessionId: mine, playerId: maya.playerId, note: 'shared recap' })
  await as(coach)('lessons.saveNote', { sessionId: clinic, playerId: maya.playerId, note: 'CANARY-MAYA-CLINIC' })
  await as(coach)('lessons.saveNote', { sessionId: clinic, playerId: leo, note: 'CANARY-LEO-CLINIC' })
  return { coach, other, maya, sam, dave, leo, mine, clinic, olivia }
}
type World = Awaited<ReturnType<typeof world>>

const KINDS: [string, (w: World, learner: Actor) => Promise<unknown>][] = [
  ['the coach’s business block', (w, learner) => db.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)`, [w.coach.providerId, learner.userId])],
  ['the learner blocked the coach as a person', (w, learner) => db.query(`INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)`, [learner.userId, w.coach.userId])],
  ['the coach blocked the learner as a person', (w, learner) => db.query(`INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)`, [w.coach.userId, learner.userId])],
]

describe('P3 blocks: every block kind hides the coach’s lessons from the blocked family, in either direction', () => {
  for (const [label, block] of KINDS) {
    it(`${label}: the adult player gets the same 404 and no history from that coach, other coaches are unaffected, and unblocking restores it`, async () => {
      const w = await world()
      expect((await as(w.maya)('lessons.past', { sessionId: w.mine, playerId: w.maya.playerId })).role).toBe('learner')
      await block(w, w.maya)
      expect(await reason(as(w.maya)('lessons.past', { sessionId: w.mine, playerId: w.maya.playerId }))).toBe('404:not_found')
      expect(ids((await as(w.maya)('lessons.history', { playerId: w.maya.playerId })).history)).toEqual([w.olivia])
      expect((await as(w.maya)('lessons.past', { sessionId: w.olivia, playerId: w.maya.playerId })).role).toBe('learner')
      await db.query(`DELETE FROM provider_blocks`)
      await db.query(`DELETE FROM user_blocks`)
      expect((await as(w.maya)('lessons.past', { sessionId: w.mine, playerId: w.maya.playerId })).role).toBe('learner')
      expect(ids((await as(w.maya)('lessons.history', { playerId: w.maya.playerId })).history)).toEqual([w.mine, w.clinic, w.olivia])
    })

    it(`${label}: a blocked guardian loses the child’s lessons from that coach and keeps nothing else changed`, async () => {
      const w = await world()
      expect((await as(w.dave)('lessons.past', { sessionId: w.clinic, playerId: w.leo })).role).toBe('learner')
      await block(w, w.dave)
      expect(await reason(as(w.dave)('lessons.past', { sessionId: w.clinic, playerId: w.leo }))).toBe('404:not_found')
      expect((await as(w.dave)('lessons.history', { playerId: w.leo })).history).toEqual([])
    })
  }
})

describe('P3 blocks: legacy booking and payment access is unchanged by any block kind', () => {
  for (const [label, block] of KINDS) {
    it(`${label}: bookings.mine, bookings.get and payments.mine answer exactly as before`, async () => {
      const w = await world()
      const booking = (await db.query<{ id: string }>(`SELECT id FROM bookings WHERE session_id = $1 AND player_id = $2`, [w.mine, w.maya.playerId]))[0].id
      const snapshot = async () => JSON.stringify([
        await as(w.maya)('bookings.mine', { scope: 'past' }),
        await as(w.maya)('bookings.get', { bookingId: booking }),
        await as(w.maya)('payments.mine', {}),
      ])
      const before = await snapshot()
      await block(w, w.maya)
      expect(await snapshot()).toBe(before)
    })
  }
})

const PERSON_KINDS = KINDS.slice(1)
const rosterNames = async (w: World, playerId: string) => ((await as(w.coach)('lessons.past', { sessionId: w.clinic, playerId })) as unknown as { roster: { name: string }[] }).roster.map((r) => r.name).sort()

describe('P3 blocks: a person block in either direction also hides the pair from the coach’s own lesson surfaces', () => {
  for (const [label, block] of PERSON_KINDS) {
    it(`${label}: the coach gets the removed-player 404 on read and on all three writes for the adult player, and nothing is written`, async () => {
      const w = await world()
      const noteBefore = (await db.query<{ note: string }>(`SELECT note FROM lesson_notes WHERE session_id = $1 AND player_id = $2`, [w.mine, w.maya.playerId]))[0].note
      expect((await as(w.coach)('lessons.past', { sessionId: w.mine, playerId: w.maya.playerId })).role).toBe('coach')
      await block(w, w.maya)
      const input = { sessionId: w.mine, playerId: w.maya.playerId }
      expect(await reason(as(w.coach)('lessons.past', input))).toBe('404:not_found')
      expect(await reason(as(w.coach)('lessons.saveNote', { ...input, note: 'after the block' }))).toBe('404:not_found')
      expect(await reason(as(w.coach)('lessons.setLevel', { ...input, skill: 'serve', tier: 4 }))).toBe('404:not_found')
      expect(await reason(as(w.coach)('lessons.setWorkedOn', { ...input, skills: ['serve'] }))).toBe('404:not_found')
      expect((await db.query<{ note: string }>(`SELECT note FROM lesson_notes WHERE session_id = $1 AND player_id = $2`, [w.mine, w.maya.playerId]))[0].note).toBe(noteBefore)
      expect(await db.query(`SELECT 1 FROM skill_levels`)).toHaveLength(0)
      expect(await db.query(`SELECT 1 FROM session_focus WHERE session_id = $1`, [w.mine])).toHaveLength(0)
      await db.query(`DELETE FROM user_blocks`)
      expect((await as(w.coach)('lessons.past', input)).role).toBe('coach')
    })

    it(`${label}: for a child the guardian is the person: the coach is refused for the child on read and writes, and a block against the child’s sibling pair does not leak`, async () => {
      const w = await world()
      await block(w, w.dave)
      const input = { sessionId: w.clinic, playerId: w.leo }
      expect(await reason(as(w.coach)('lessons.past', input))).toBe('404:not_found')
      expect(await reason(as(w.coach)('lessons.saveNote', { ...input, note: 'after the block' }))).toBe('404:not_found')
      expect(await reason(as(w.coach)('lessons.setLevel', { ...input, skill: 'serve', tier: 4 }))).toBe('404:not_found')
      expect(await reason(as(w.coach)('lessons.setWorkedOn', { ...input, skills: ['serve'] }))).toBe('404:not_found')
      expect((await db.query<{ note: string }>(`SELECT note FROM lesson_notes WHERE session_id = $1 AND player_id = $2`, [w.clinic, w.leo]))[0].note).toBe('CANARY-LEO-CLINIC')
      expect((await as(w.coach)('lessons.past', { sessionId: w.clinic, playerId: w.maya.playerId })).role).toBe('coach')
    })

    it(`${label}: a group roster leaves the blocked participant out without an error, and the canary notes never appear for the blocked pair`, async () => {
      const w = await world()
      expect(await rosterNames(w, w.sam.playerId)).toEqual(['Leo Kim', 'Maya Chen', 'Sam Okafor'])
      await block(w, w.maya)
      expect(await rosterNames(w, w.sam.playerId)).toEqual(['Leo Kim', 'Sam Okafor'])
      await db.query(`DELETE FROM user_blocks`)
      await block(w, w.dave)
      expect(await rosterNames(w, w.sam.playerId)).toEqual(['Maya Chen', 'Sam Okafor'])
      const text = JSON.stringify([
        await as(w.coach)('lessons.past', { sessionId: w.clinic, playerId: w.sam.playerId }),
        await as(w.coach)('lessons.past', { sessionId: w.clinic, playerId: w.maya.playerId }),
        await as(w.coach)('clients.get', { playerId: w.leo }),
      ])
      expect(text).not.toContain('CANARY-LEO-CLINIC')
    })

    it(`${label}: clients.get still answers with every other key unchanged, and its lesson history leaves the blocked pair out`, async () => {
      const w = await world()
      const split = (page: { history: { sessionId: string }[]; blocked?: string }) => { const { history, blocked, ...rest } = page; return { history, blocked, rest: JSON.stringify(rest) } }
      const before = split(await as(w.coach)('clients.get', { playerId: w.maya.playerId }))
      expect(before.blocked).toBe('none')
      expect(ids(before.history)).toEqual([w.mine, w.clinic])
      await block(w, w.maya)
      const after = split(await as(w.coach)('clients.get', { playerId: w.maya.playerId }))
      expect(after.history).toEqual([])
      expect(after.rest).toBe(before.rest)
      expect(after.blocked).toBe(label.startsWith('the learner blocked the coach') ? 'byThem' : 'byMe')
      expect(JSON.stringify(await as(w.coach)('clients.get', { playerId: w.maya.playerId }))).not.toContain('CANARY-MAYA-CLINIC')
    })
  }
})

describe('P3 blocks: the coach’s own business block never hides the coach’s own teaching record from the coach', () => {
  it('a business-blocked adult and guardian: the coach still reads, writes, sees the roster and the client history, while the family is hidden from the coach’s recap', async () => {
    const w = await world()
    await db.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2), ($1, $3)`, [w.coach.providerId, w.maya.userId, w.dave.userId])
    expect((await as(w.coach)('lessons.past', { sessionId: w.mine, playerId: w.maya.playerId })).role).toBe('coach')
    expect((await as(w.coach)('lessons.past', { sessionId: w.clinic, playerId: w.leo })).role).toBe('coach')
    expect(await reason(as(w.coach)('lessons.saveNote', { sessionId: w.mine, playerId: w.maya.playerId, note: 'coach can still write' }))).toBe('ok')
    expect(await reason(as(w.coach)('lessons.setLevel', { sessionId: w.clinic, playerId: w.leo, skill: 'serve', tier: 3 }))).toBe('ok')
    expect(await rosterNames(w, w.sam.playerId)).toEqual(['Leo Kim', 'Maya Chen', 'Sam Okafor'])
    expect(ids((await as(w.coach)('clients.get', { playerId: w.maya.playerId })).history)).toEqual([w.mine, w.clinic])
    expect(await reason(as(w.maya)('lessons.past', { sessionId: w.mine, playerId: w.maya.playerId }))).toBe('404:not_found')
    expect(await reason(as(w.dave)('lessons.past', { sessionId: w.clinic, playerId: w.leo }))).toBe('404:not_found')
  })
})
