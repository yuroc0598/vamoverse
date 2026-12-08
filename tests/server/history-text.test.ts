import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { recapPreview, RECAP_PREVIEW_MAX } from '@/server/modules/progress/lessons'
import { resetDb } from '../helpers/db'
import { inviteCode, joinedJunior, makeProvider, makeSeries, makeUser, startSession, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'
import type { ProviderActor } from '@/server/commands/define'

beforeEach(resetDb)

type Row = { sessionId: string; playerId: string; kind: string; hasRecap: boolean; workedOnText: string | null; recapPreview: string | null }
const cp = (text: string) => [...text].length
const personBlock = (blocker: string, blocked: string) => db.query(`INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)`, [blocker, blocked])
const learnerRows = async (who: Actor, playerId: string) => ((await as(who)('lessons.history', { playerId })) as { history: Row[] }).history
const coachRows = async (coach: ProviderActor, playerId: string) => ((await as(coach)('clients.get', { playerId })) as unknown as { history: Row[] }).history
const reason = (p: Promise<unknown>) => p.then(() => 'ok', (e) => `${e.status}:${e.details?.reason ?? e.code}`)

async function pastLesson(coach: ProviderActor, who: Actor, over: Record<string, unknown>, hoursAgo: number, startTime = '18:00') {
  const { sessionIds: [id] } = await makeSeries(coach, { repeatWeekdays: null, startTime, ...over })
  await as(who)('bookings.create', { sessionId: id })
  await startSession(id, hoursAgo)
  await db.query(`UPDATE bookings SET status = 'attended' WHERE session_id = $1`, [id])
  return id
}

async function world() {
  const coach = await makeProvider('Coach Alex')
  await verifySafety(coach)
  const maya = await makeUser('Maya Chen')
  await as(maya)('clients.join', { code: await inviteCode(coach) })
  const lesson = await pastLesson(coach, maya, { kind: 'private', title: 'Private lesson', capacity: 1 }, 30)
  return { coach, maya, lesson }
}

describe('recapPreview', () => {
  it('takes the first non-empty line, trimmed and with inner whitespace collapsed', () => {
    expect(recapPreview('Great footwork today\nWork on the serve toss')).toBe('Great footwork today')
    expect(recapPreview('\n\n   \t Second  line\t here \nthird')).toBe('Second line here')
    expect(recapPreview('Windows line\r\nnext')).toBe('Windows line')
    expect(recapPreview(null)).toBeNull()
    expect(recapPreview('')).toBeNull()
    expect(recapPreview(' \n \t ')).toBeNull()
  })

  it('keeps at most 80 Unicode characters: 80 stays whole, 81 is cut to 79 plus an ellipsis, and no emoji or combined character is split', () => {
    expect(recapPreview('a'.repeat(80))).toBe('a'.repeat(80))
    const cut = recapPreview('a'.repeat(81))!
    expect(cp(cut)).toBe(80)
    expect(cut.endsWith('…')).toBe(true)
    const family = '👨‍👩‍👧'
    for (const lead of [76, 77, 78, 79, 80]) {
      const out = recapPreview(`${'a'.repeat(lead)}${family}${family}tail`)!
      expect(cp(out)).toBeLessThanOrEqual(RECAP_PREVIEW_MAX)
      expect(out.isWellFormed()).toBe(true)
      expect(out).not.toMatch(/\u200d…?$/)
      expect(out.replace('…', '')).toBe(out.replace('…', '').normalize('NFC'))
      expect([...out.replace('…', '')].filter((c) => c === '\u200d').length % 2).toBe(0)
    }
    const flags = recapPreview(`${'a'.repeat(78)}🇺🇸🇫🇷🇩🇪 tail`)!
    expect(cp(flags)).toBeLessThanOrEqual(RECAP_PREVIEW_MAX)
    expect([...flags].filter((c) => /\p{Regional_Indicator}/u.test(c)).length % 2).toBe(0)
    expect(cp(recapPreview('é'.repeat(200))!)).toBeLessThanOrEqual(RECAP_PREVIEW_MAX)
    expect(cp(recapPreview('日本語'.repeat(60))!)).toBeLessThanOrEqual(RECAP_PREVIEW_MAX)
  })
})

describe('history rows carry the worked-on text and a recap preview', () => {
  it('coach and learner rows show the same saved focus wording as the lesson detail and the first line of this participant\'s shared note', async () => {
    const { coach, maya, lesson } = await world()
    const input = { sessionId: lesson, playerId: maya.playerId }
    await as(coach)('lessons.setWorkedOn', { ...input, skills: ['serve', 'footwork'] })
    await as(coach)('lessons.saveNote', { ...input, note: 'Great footwork today\nWork on the serve toss before Friday' })
    const detail = (await as(maya)('lessons.past', input)) as { workedOn: { text: string | null } }
    expect(detail.workedOn.text).toBe('Serve, Footwork')
    for (const rows of [await learnerRows(maya, maya.playerId), await coachRows(coach, maya.playerId)]) {
      expect(rows).toEqual([expect.objectContaining({ sessionId: lesson, hasRecap: true, workedOnText: detail.workedOn.text, recapPreview: 'Great footwork today' })])
    }
  })

  it('is null when there is no focus and no note, and a note shown for a lesson with no focus still previews', async () => {
    const { coach, maya, lesson } = await world()
    expect(await learnerRows(maya, maya.playerId)).toEqual([expect.objectContaining({ hasRecap: false, workedOnText: null, recapPreview: null })])
    await as(coach)('lessons.saveNote', { sessionId: lesson, playerId: maya.playerId, note: 'Only a recap' })
    expect(await coachRows(coach, maya.playerId)).toEqual([expect.objectContaining({ hasRecap: true, workedOnText: null, recapPreview: 'Only a recap' })])
    await as(coach)('lessons.saveNote', { sessionId: lesson, playerId: maya.playerId, note: null })
    expect(await coachRows(coach, maya.playerId)).toEqual([expect.objectContaining({ hasRecap: false, recapPreview: null })])
  })

  it('a long first line is capped at 80 characters in the row and a note starting with blank lines still previews its first real line', async () => {
    const { coach, maya, lesson } = await world()
    await db.query(`INSERT INTO lesson_notes (session_id, player_id, provider_id, note) VALUES ($1, $2, $3, $4)`, [lesson, maya.playerId, coach.providerId, `\n  \n${'Long recap line '.repeat(20)}\nsecond`])
    const [row] = await learnerRows(maya, maya.playerId)
    expect(cp(row.recapPreview!)).toBeLessThanOrEqual(80)
    expect(row.recapPreview!.startsWith('Long recap line Long recap line')).toBe(true)
    await db.query(`UPDATE lesson_notes SET note = $4 WHERE session_id = $1 AND player_id = $2 AND provider_id = $3`, [lesson, maya.playerId, coach.providerId, `\n\n  Second real line\nthird`])
    expect((await learnerRows(maya, maya.playerId))[0].recapPreview).toBe('Second real line')
  })

  it('a hitting lesson never has a focus text or a preview, even if a note row exists', async () => {
    const hank = await makeProvider('Hank Hitter', { coaching: false, hitting: true })
    await db.query(`UPDATE providers SET pay_setup_at = now() WHERE id = $1`, [hank.providerId])
    const maya = await makeUser('Maya Chen')
    const lesson = await pastLesson(hank, maya, { kind: 'hitting', title: 'Paid hitting', capacity: 1 }, 5)
    await db.query(`INSERT INTO lesson_notes (session_id, player_id, provider_id, note) VALUES ($1, $2, $3, 'sneaky')`, [lesson, maya.playerId, hank.providerId])
    await db.query(`INSERT INTO offering_focus (offering_id, skill) SELECT offering_id, 'serve' FROM sessions WHERE id = $1`, [lesson])
    for (const rows of [await learnerRows(maya, maya.playerId), await coachRows(hank, maya.playerId)]) {
      expect(rows).toEqual([expect.objectContaining({ kind: 'hitting', hasRecap: false, workedOnText: null, recapPreview: null })])
    }
  })

  it('isolates participants: in a group lesson each player sees only their own recap, and one player cannot read the other\'s history', async () => {
    const coach = await makeProvider('Coach Alex')
    await verifySafety(coach)
    const maya = await makeUser('Maya Chen')
    const sam = await makeUser('Sam Lee')
    const { sessionIds: [id] } = await makeSeries(coach, { kind: 'group', title: 'Group clinic', capacity: 4, audience: 'all', repeatWeekdays: null, startTime: '18:00' })
    for (const who of [maya, sam]) await as(who)('bookings.create', { sessionId: id })
    await startSession(id, 30)
    await db.query(`UPDATE bookings SET status = 'attended' WHERE session_id = $1`, [id])
    await as(coach)('lessons.setWorkedOn', { sessionId: id, playerId: maya.playerId, skills: ['volley'] })
    await as(coach)('lessons.saveNote', { sessionId: id, playerId: maya.playerId, note: 'Maya recap only' })
    await as(coach)('lessons.saveNote', { sessionId: id, playerId: sam.playerId, note: 'Sam recap only' })
    expect((await learnerRows(maya, maya.playerId))[0]).toMatchObject({ workedOnText: 'Volley', recapPreview: 'Maya recap only' })
    expect((await learnerRows(sam, sam.playerId))[0]).toMatchObject({ workedOnText: 'Volley', recapPreview: 'Sam recap only' })
    expect(JSON.stringify(await learnerRows(maya, maya.playerId))).not.toContain('Sam recap')
    expect(await reason(as(maya)('lessons.history', { playerId: sam.playerId }))).toBe('404:not_found')
    expect((await coachRows(coach, sam.playerId))[0].recapPreview).toBe('Sam recap only')
    expect(JSON.stringify(await coachRows(coach, maya.playerId))).not.toContain('Sam recap')
  })

  it('the current guardian sees a child\'s preview, an unrelated adult cannot, and the Student private notes never reach the rows', async () => {
    const coach = await makeProvider('Coach Alex')
    await verifySafety(coach)
    const { dave, leo } = await joinedJunior(coach)
    const lesson = await pastLesson(coach, dave, { kind: 'private', title: 'Private lesson', capacity: 1, audience: 'all' }, 30)
    await db.query(`UPDATE bookings SET player_id = $2, player_name = 'Leo Kim' WHERE session_id = $1`, [lesson, leo.id])
    await as(coach)('lessons.saveNote', { sessionId: lesson, playerId: leo.id, note: 'Leo hit the ball cleanly' })
    await db.query(`UPDATE clients SET notes = 'PRIVATE-STUDENT-NOTE' WHERE provider_id = $1 AND player_id = $2`, [coach.providerId, leo.id])
    expect((await learnerRows(dave, leo.id))[0].recapPreview).toBe('Leo hit the ball cleanly')
    expect(await reason(as(await makeUser('Stranger'))('lessons.history', { playerId: leo.id }))).toBe('404:not_found')
    expect(JSON.stringify([await learnerRows(dave, leo.id), await coachRows(coach, leo.id)])).not.toContain('PRIVATE-STUDENT-NOTE')
  })

  it('shows nothing for a blocked pair in either direction, a coach-blocked learner, a removed child, or another coach\'s lessons', async () => {
    const { coach, maya, lesson } = await world()
    await as(coach)('lessons.saveNote', { sessionId: lesson, playerId: maya.playerId, note: 'Recap text' })
    const other = await makeProvider('Other Coach')
    await verifySafety(other)
    await pastLesson(other, maya, { kind: 'private', title: 'Other private', capacity: 1 }, 20, '09:00')
    expect((await coachRows(coach, maya.playerId)).map((r) => r.recapPreview)).toEqual(['Recap text'])
    expect((await coachRows(other, maya.playerId)).map((r) => r.recapPreview)).toEqual([null])
    for (const [blocker, blocked] of [[maya.userId, coach.userId], [coach.userId, maya.userId]]) {
      await db.query(`DELETE FROM user_blocks`)
      await personBlock(blocker, blocked)
      expect(JSON.stringify(await learnerRows(maya, maya.playerId))).not.toContain('Recap text')
      expect(JSON.stringify(await coachRows(coach, maya.playerId))).not.toContain('Recap text')
    }
    await db.query(`DELETE FROM user_blocks`)
    await db.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)`, [coach.providerId, maya.userId])
    expect(JSON.stringify(await learnerRows(maya, maya.playerId))).not.toContain('Recap text')
  })

  it('a removed child is refused for the learner and the coach row set carries no preview', async () => {
    const coach = await makeProvider('Coach Alex')
    await verifySafety(coach)
    const { dave, leo } = await joinedJunior(coach)
    const lesson = await pastLesson(coach, dave, { kind: 'private', title: 'Private lesson', capacity: 1, audience: 'all' }, 30)
    await db.query(`UPDATE bookings SET player_id = $2, player_name = 'Leo Kim' WHERE session_id = $1`, [lesson, leo.id])
    await as(coach)('lessons.saveNote', { sessionId: lesson, playerId: leo.id, note: 'Child recap' })
    await db.query(`UPDATE players SET removed_at = now() WHERE id = $1`, [leo.id])
    expect(await reason(as(dave)('lessons.history', { playerId: leo.id }))).toBe('404:not_found')
    expect(JSON.stringify(await coachRows(coach, leo.id).catch(() => []))).not.toContain('Child recap')
  })
})
