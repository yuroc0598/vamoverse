import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { inviteCode, makeProvider, makeSeries, makeUser, startSession, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'
import type { ProviderActor } from '@/server/commands/define'

beforeEach(resetDb)

const reason = (p: Promise<unknown>) => p.then(() => 'ok', (e) => `${e.status}:${e.details?.reason ?? e.code}`)
const ids = (rows: { sessionId: string }[]) => rows.map((r) => r.sessionId)
const personBlock = (blocker: string, blocked: string) => db.query(`INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)`, [blocker, blocked])

async function pastLesson(coach: ProviderActor, who: Actor, over: Record<string, unknown>, hoursAgo: number, startTime = '18:00') {
  const { sessionIds: [id] } = await makeSeries(coach, { repeatWeekdays: null, startTime, ...over })
  await as(who)('bookings.create', { sessionId: id })
  await startSession(id, hoursAgo)
  await db.query(`UPDATE bookings SET status = 'attended' WHERE session_id = $1`, [id])
  return id
}

describe('block scope on the completed-lesson surfaces', () => {
  it('refuses a paid hitting lesson for a person-blocked pair in either direction on reads and all three writes, with the same 404 and nothing written', async () => {
    const hank = await makeProvider('Hank Hitter', { coaching: false, hitting: true })
    await db.query(`UPDATE providers SET pay_setup_at = now() WHERE id = $1`, [hank.providerId])
    const maya = await makeUser('Maya Chen')
    const lesson = await pastLesson(hank, maya, { kind: 'hitting', title: 'Paid hitting', capacity: 1 }, 5)
    const input = { sessionId: lesson, playerId: maya.playerId }
    expect((await as(hank)('lessons.past', input)).role).toBe('coach')
    for (const [blocker, blocked] of [[maya.userId, hank.userId], [hank.userId, maya.userId]]) {
      await db.query(`DELETE FROM user_blocks`)
      await personBlock(blocker, blocked)
      expect(await reason(as(maya)('lessons.past', input))).toBe('404:not_found')
      expect(await reason(as(hank)('lessons.past', input))).toBe('404:not_found')
      expect(await reason(as(hank)('lessons.saveNote', { ...input, note: 'x' }))).toBe('404:not_found')
      expect(await reason(as(hank)('lessons.setWorkedOn', { ...input, skills: ['serve'] }))).toBe('404:not_found')
      expect(await reason(as(hank)('lessons.setLevel', { ...input, skill: 'serve', tier: 2 }))).toBe('404:not_found')
    }
    expect(await db.query(`SELECT 1 FROM lesson_notes`)).toHaveLength(0)
    expect(await db.query(`SELECT 1 FROM skill_levels`)).toHaveLength(0)
    await db.query(`DELETE FROM user_blocks`)
    expect(await reason(as(hank)('lessons.saveNote', { ...input, note: 'x' }))).toBe('400:hitting_no_progress')
  })

  it('filters a blocked coach’s lessons before the 50-row limit, so a long blocked history never hides the unblocked lessons behind it', async () => {
    const heavy = await makeProvider('Heavy Coach')
    await verifySafety(heavy)
    const light = await makeProvider('Light Coach')
    const maya = await makeUser('Maya Chen')
    const mine = [await pastLesson(light, maya, { kind: 'private', title: 'Light A', capacity: 1 }, 400, '09:00'), await pastLesson(light, maya, { kind: 'private', title: 'Light B', capacity: 1 }, 380, '10:00')]
    const { sessionIds } = await makeSeries(heavy, { kind: 'group', title: 'Heavy daily', capacity: 4, audience: 'all', repeatWeekdays: [0, 1, 2, 3, 4, 5, 6] })
    expect(sessionIds.length).toBeGreaterThan(20)
    let n = 0
    for (const id of sessionIds.slice(0, 54)) {
      await as(maya)('bookings.create', { sessionId: id })
      await startSession(id, 10 + n++)
    }
    await db.query(`UPDATE bookings SET status = 'attended' WHERE status = 'confirmed'`)
    const before = (await as(maya)('lessons.history', { playerId: maya.playerId })).history
    expect(before).toHaveLength(Math.min(50, sessionIds.length + 2))
    expect(ids(before)).not.toEqual(expect.arrayContaining(mine))
    await personBlock(heavy.userId, maya.userId)
    expect(ids((await as(maya)('lessons.history', { playerId: maya.playerId })).history)).toEqual([mine[1], mine[0]])
    await db.query(`DELETE FROM user_blocks`)
    await personBlock(maya.userId, heavy.userId)
    expect(ids((await as(maya)('lessons.history', { playerId: maya.playerId })).history)).toEqual([mine[1], mine[0]])
  }, 120_000)

  it('answers history and the coach’s client page with a constant number of statements however many lessons exist, so the block filter is never a per-row query', async () => {
    const coach = await makeProvider('Count Coach')
    const maya = await makeUser('Maya Chen')
    await as(maya)('clients.join', { code: await inviteCode(coach), playerId: maya.playerId })
    const statements = async (fn: () => Promise<unknown>) => {
      const original = db.query
      let count = 0
      db.query = ((sql: string, params?: unknown[]) => { count++; return original.call(db, sql, params) }) as typeof db.query
      try { await fn() } finally { db.query = original }
      return count
    }
    for (let i = 0; i < 3; i++) await pastLesson(coach, maya, { kind: 'private', title: `Count ${i}`, capacity: 1 }, 20 + i * 5, `${String(8 + i).padStart(2, '0')}:00`)
    await db.query(`UPDATE bookings SET status = 'attended'`)
    const learnerFew = await statements(() => as(maya)('lessons.history', { playerId: maya.playerId }))
    const coachFew = await statements(() => as(coach)('clients.get', { playerId: maya.playerId }))
    for (let i = 3; i < 12; i++) await pastLesson(coach, maya, { kind: 'private', title: `Count ${i}`, capacity: 1 }, 20 + i * 5, `${String(8 + (i % 10)).padStart(2, '0')}:${i < 10 ? '00' : '30'}`)
    expect((await as(maya)('lessons.history', { playerId: maya.playerId })).history.length).toBe(12)
    expect(await statements(() => as(maya)('lessons.history', { playerId: maya.playerId }))).toBe(learnerFew)
    expect(await statements(() => as(coach)('clients.get', { playerId: maya.playerId }))).toBe(coachFew)
  }, 120_000)

  it('treats the guardian as the person for a child and never the child’s name: a block on the guardian hides the child’s lessons, and a block on another family changes nothing', async () => {
    const coach = await makeProvider('Guard Coach')
    const dave = await makeUser('Dave Kim')
    const eve = await makeUser('Eve Other')
    await as(dave)('family.addJunior', { displayName: 'Leo Kim', birthDate: '2014-03-03', guardianConsent: true, level: { tier: 'green_ball' } })
    const leo = (await db.query<{ id: string }>(`SELECT id FROM players WHERE guardian_user_id = $1`, [dave.userId]))[0].id
    await db.query(`UPDATE providers SET safety_status = 'verified' WHERE id = $1`, [coach.providerId])
    await as(dave)('clients.join', { code: await inviteCode(coach), playerId: leo })
    const { sessionIds: [id] } = await makeSeries(coach, { kind: 'group', title: 'Juniors', capacity: 4, audience: 'all', repeatWeekdays: null })
    await as(dave)('bookings.create', { sessionId: id, playerIds: [leo] })
    await startSession(id, 4)
    await db.query(`UPDATE bookings SET status = 'attended'`)
    await personBlock(eve.userId, coach.userId)
    expect((await as(dave)('lessons.past', { sessionId: id, playerId: leo })).role).toBe('learner')
    await personBlock(coach.userId, dave.userId)
    expect(await reason(as(dave)('lessons.past', { sessionId: id, playerId: leo }))).toBe('404:not_found')
    expect(await reason(as(coach)('lessons.past', { sessionId: id, playerId: leo }))).toBe('404:not_found')
    expect((await as(coach)('clients.get', { playerId: leo })).history).toEqual([])
    expect((await as(dave)('lessons.history', { playerId: leo })).history).toEqual([])
  })
})
