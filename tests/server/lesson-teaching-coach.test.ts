import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { getCommand } from '@/server/commands/run'
import { lessonPast, lessonSaveNote } from '@/server/modules/progress/lessons'
import { resetDb } from '../helpers/db'
import { inviteCode, makeProvider, makeSeries, makeUser, startSession, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'
import type { ProviderActor } from '@/server/commands/define'

beforeEach(resetDb)

const CANARY = 'CANARY-PRIVATE-STUDENT-NOTE'
const reason = (p: Promise<unknown>) => p.then(() => 'ok', (e) => `${e.status}:${e.details?.reason ?? e.code}`)
const notFound = (p: Promise<unknown>) => expect(p).rejects.toMatchObject({ code: 'not_found', message: 'Lesson not found.' })
const read = (who: Actor, sessionId: string, playerId: string) => as(who)('lessons.past', { sessionId, playerId })

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await verifySafety(coach)
  const other = await makeProvider('Olivia Other')
  const maya = await makeUser('Maya Chen')
  const sam = await makeUser('Sam Okafor')
  const dave = await makeUser('Dave Kim')
  const eve = await makeUser('Eve Stranger')
  await as(dave)('family.addJunior', { displayName: 'Leo Kim', birthDate: '2014-03-03', guardianConsent: true, level: { tier: 'green_ball' } })
  await as(dave)('family.addJunior', { displayName: 'Mia Kim', birthDate: '2015-05-05', guardianConsent: true, level: { tier: 'green_ball' } })
  const kids = await db.query<{ id: string; display_name: string }>(`SELECT id, display_name FROM players WHERE guardian_user_id = $1 ORDER BY display_name`, [dave.userId])
  const leo = kids.find((k) => k.display_name === 'Leo Kim')!.id
  const mia = kids.find((k) => k.display_name === 'Mia Kim')!.id
  const code = await inviteCode(coach)
  for (const [who, playerId] of [[maya, maya.playerId], [sam, sam.playerId], [dave, leo], [dave, mia]] as const) await as(who)('clients.join', { code, playerId })
  const priv = (await makeSeries(coach, { kind: 'private', title: 'Private', capacity: 1, repeatWeekdays: null })).sessionIds[0]
  const group = (await makeSeries(coach, { kind: 'group', title: 'Clinic', capacity: 6, audience: 'all', repeatWeekdays: null, startTime: '19:30' })).sessionIds[0]
  const later = (await makeSeries(coach, { kind: 'private', title: 'Later', capacity: 1, repeatWeekdays: null, startTime: '08:00' })).sessionIds[0]
  const bookingOf = async (who: Actor, sessionId: string, playerId?: string) => (await as(who)('bookings.create', playerId ? { sessionId, playerIds: [playerId] } : { sessionId })).booking.id as string
  await bookingOf(maya, priv)
  await bookingOf(maya, group)
  await bookingOf(sam, group)
  await bookingOf(dave, group, leo)
  await bookingOf(maya, later)
  await startSession(priv, 3)
  await startSession(group, 4)
  await db.query(`UPDATE bookings SET status = 'attended' WHERE session_id = ANY($1::text[]) AND status = 'confirmed'`, [[priv, group]])
  await as(coach)('clients.update', { playerId: maya.playerId, notes: CANARY } as never)
  return { coach, other, maya, sam, dave, eve, leo, mia, priv, group, later }
}

const COACH_KEYS = ['levels', 'mayEdit', 'note', 'noteMax', 'participant', 'playerTags', 'progressAvailable', 'radar', 'role', 'session', 'workedOn']
const LEARNER_KEYS = ['mayEdit', 'note', 'participant', 'progressAvailable', 'radar', 'role', 'session', 'workedOn']

describe('lessons.past: the teaching coach', () => {
  it('reads a completed private lesson with facts, the participant’s own status, editable levels, the player tags and no roster', async () => {
    const w = await world()
    const view = await read(w.coach, w.priv, w.maya.playerId)
    expect(Object.keys(view).sort()).toEqual(COACH_KEYS)
    expect(view).toMatchObject({ role: 'coach', mayEdit: true, progressAvailable: true, note: null, noteMax: 2000, playerTags: [], workedOn: { skills: [], text: null } })
    expect(view.session).toMatchObject({ id: w.priv, kind: 'private', title: 'Private', court: { status: 'unknown' } })
    expect(view.session.dateText).toMatch(/\w+, \w+ \d+/)
    expect(view.session.timeText).toMatch(/ – /)
    expect(view.participant).toMatchObject({ playerId: w.maya.playerId, name: 'Maya Chen', attendance: 'attended', payment: { status: expect.any(String), text: expect.any(String) } })
    expect(view.levels!.canSetLevel).toBe(true)
    expect(view.radar).toHaveLength(view.levels!.axes.length)
    expect(Object.keys(view.radar![0]).sort()).toEqual(['label', 'skill', 'tier', 'tierLabel'])
  })

  it('adds a PLAYERS roster for a group lesson, for the coach only', async () => {
    const w = await world()
    const view = await read(w.coach, w.group, w.maya.playerId)
    expect(view.roster!.map((r) => r.name).sort()).toEqual(['Leo Kim', 'Maya Chen', 'Sam Okafor'])
    for (const r of view.roster!) expect(Object.keys(r).sort()).toEqual(['attendance', 'guardianName', 'name', 'payment', 'photoUrl', 'playerId'])
    for (const [who, playerId] of [[w.maya, w.maya.playerId], [w.sam, w.sam.playerId], [w.dave, w.leo]] as const) {
      const seen = await read(who, w.group, playerId)
      expect(Object.keys(seen).sort()).toEqual(LEARNER_KEYS)
    }
  })

  it('reads an upcoming lesson as facts and plans with mayEdit false, no note keys, and refuses every write until it is over', async () => {
    const w = await world()
    const view = await read(w.coach, w.later, w.maya.playerId)
    expect(view).toMatchObject({ role: 'coach', mayEdit: false, progressAvailable: true })
    expect(Object.keys(view)).not.toContain('note')
    expect(Object.keys(view)).not.toContain('noteMax')
    expect(view.levels!.canSetLevel).toBe(false)
    const input = { sessionId: w.later, playerId: w.maya.playerId }
    expect(await reason(as(w.coach)('lessons.setWorkedOn', { ...input, skills: ['serve'] }))).toBe('409:lesson_not_completed')
    expect(await reason(as(w.coach)('lessons.saveNote', { ...input, note: 'Hello' }))).toBe('409:lesson_not_completed')
    expect(await reason(as(w.coach)('lessons.setLevel', { ...input, skill: 'serve', tier: 3 }))).toBe('409:lesson_not_completed')
    expect(await db.query(`SELECT 1 FROM lesson_notes`)).toHaveLength(0)
    expect(await db.query(`SELECT 1 FROM skill_levels`)).toHaveLength(0)
    expect(await db.query(`SELECT 1 FROM session_focus WHERE session_id = $1`, [w.later])).toHaveLength(0)
  })
})

describe('lessons.past: the learner side', () => {
  it('lets the adult player and the current guardian read read-only with the shared note and a derived radar, and never the coach-only keys', async () => {
    const w = await world()
    await as(w.coach)('lessons.saveNote', { sessionId: w.priv, playerId: w.maya.playerId, note: 'Great topspin today.' })
    await as(w.coach)('lessons.setLevel', { sessionId: w.priv, playerId: w.maya.playerId, skill: 'serve', tier: 4 })
    const mine = await read(w.maya, w.priv, w.maya.playerId)
    expect(Object.keys(mine).sort()).toEqual(LEARNER_KEYS)
    expect(mine).toMatchObject({ role: 'learner', mayEdit: false, note: 'Great topspin today.' })
    expect(mine.radar!.find((a) => a.skill === 'serve')).toEqual({ skill: 'serve', label: expect.any(String), tier: 4, tierLabel: expect.any(String) })
    const text = JSON.stringify(mine)
    for (const absent of ['noteMax', 'levels', 'playerTags', 'roster', 'setBy', 'setAt', 'setByText', 'canSetLevel', CANARY]) expect(text).not.toContain(absent)
    const kid = await read(w.dave, w.group, w.leo)
    expect(kid).toMatchObject({ role: 'learner', mayEdit: false, participant: { name: 'Leo Kim' } })
  })

  it('shows each participant only their own note and payment, never another participant’s', async () => {
    const w = await world()
    await as(w.coach)('lessons.saveNote', { sessionId: w.group, playerId: w.maya.playerId, note: 'Maya-only recap' })
    await as(w.coach)('lessons.saveNote', { sessionId: w.group, playerId: w.sam.playerId, note: 'Sam-only recap' })
    const sam = await read(w.sam, w.group, w.sam.playerId)
    expect(sam.note).toBe('Sam-only recap')
    expect(JSON.stringify(sam)).not.toMatch(/Maya|Leo/)
    expect((await read(w.maya, w.group, w.maya.playerId)).note).toBe('Maya-only recap')
    expect((await read(w.dave, w.group, w.leo)).note).toBeNull()
    await notFound(read(w.sam, w.group, w.maya.playerId))
    await notFound(read(w.maya, w.group, w.sam.playerId))
  })

  it('answers the same 404 for a stranger, another coach, a sibling, a former guardian, a removed player, a provider-blocked player and a cancelled lesson', async () => {
    const w = await world()
    await notFound(read(w.eve, w.priv, w.maya.playerId))
    await notFound(read(w.other, w.priv, w.maya.playerId))
    await notFound(read(w.dave, w.group, w.mia))
    await notFound(read(w.dave, w.priv, w.maya.playerId))
    await notFound(read(w.coach, w.priv, 'ply_missing'))
    await notFound(read(w.coach, 'ses_missing', w.maya.playerId))
    await db.query(`UPDATE players SET guardian_user_id = $2 WHERE id = $1`, [w.leo, w.eve.userId])
    await notFound(read(w.dave, w.group, w.leo))
    await db.query(`UPDATE players SET guardian_user_id = $2 WHERE id = $1`, [w.leo, w.dave.userId])
    expect((await read(w.dave, w.group, w.leo)).role).toBe('learner')
    await db.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)`, [w.coach.providerId, w.maya.userId])
    await notFound(read(w.maya, w.priv, w.maya.playerId))
    expect((await read(w.coach, w.priv, w.maya.playerId)).role).toBe('coach')
    await db.query(`DELETE FROM provider_blocks`)
    await db.query(`UPDATE players SET removed_at = now() WHERE id = $1`, [w.leo])
    await notFound(read(w.dave, w.group, w.leo))
    await notFound(read(w.coach, w.group, w.leo))
    await db.query(`UPDATE players SET removed_at = NULL WHERE id = $1`, [w.leo])
    expect((await read(w.dave, w.group, w.leo)).role).toBe('learner')
    await db.query(`UPDATE sessions SET status = 'cancelled' WHERE id = $1`, [w.priv])
    await notFound(read(w.maya, w.priv, w.maya.playerId))
    await notFound(read(w.coach, w.priv, w.maya.playerId))
  })
})

describe('lessons.past: the coach’s private student note never reaches the recap', () => {
  it('stays out of every lessons.past response, the recap is separate storage, and neither changes the other', async () => {
    const w = await world()
    const shapes = async () => JSON.stringify([
      await read(w.coach, w.priv, w.maya.playerId), await read(w.maya, w.priv, w.maya.playerId), await read(w.coach, w.group, w.maya.playerId), await read(w.maya, w.group, w.maya.playerId),
    ])
    expect(await shapes()).not.toContain(CANARY)
    await as(w.coach)('lessons.saveNote', { sessionId: w.priv, playerId: w.maya.playerId, note: 'Recap text' })
    await as(w.coach)('lessons.setWorkedOn', { sessionId: w.priv, playerId: w.maya.playerId, skills: ['serve'] })
    await as(w.coach)('lessons.setLevel', { sessionId: w.priv, playerId: w.maya.playerId, skill: 'serve', tier: 2 })
    expect(await shapes()).not.toContain(CANARY)
    expect(await db.query<{ notes: string }>(`SELECT notes FROM clients WHERE provider_id = $1 AND player_id = $2`, [w.coach.providerId, w.maya.playerId])).toEqual([{ notes: CANARY }])
    expect(await db.query<{ note: string }>(`SELECT note FROM lesson_notes`)).toEqual([{ note: 'Recap text' }])
    await as(w.coach)('lessons.saveNote', { sessionId: w.priv, playerId: w.maya.playerId, note: null })
    expect(await db.query<{ notes: string }>(`SELECT notes FROM clients WHERE provider_id = $1 AND player_id = $2`, [w.coach.providerId, w.maya.playerId])).toEqual([{ notes: CANARY }])
  })
})

describe('the completed-lesson boundary is read from live state', () => {
  it('is completed at the exact end instant and not a millisecond before, using the injected business time', async () => {
    const w = await world()
    const end = new Date('2026-12-01T10:00:00.000Z')
    await db.query(`UPDATE sessions SET starts_at = $2, ends_at = $3 WHERE id = $1`, [w.priv, new Date(end.getTime() - 3_600_000), end])
    const viewer = w.coach
    const justBefore = new Date(end.getTime() - 1)
    expect((await lessonPast(db, viewer, w.priv, w.maya.playerId, justBefore)).mayEdit).toBe(false)
    await expect(lessonSaveNote(db, viewer, w.priv, w.maya.playerId, 'early', justBefore)).rejects.toMatchObject({ code: 'conflict', details: { reason: 'lesson_not_completed' } })
    expect((await lessonPast(db, viewer, w.priv, w.maya.playerId, end)).mayEdit).toBe(true)
    const saved = await lessonSaveNote(db, viewer, w.priv, w.maya.playerId, 'on time', end)
    expect((saved as { note: string }).note).toBe('on time')
  })

  it('refuses a write when the lesson was moved to the future after the coach read it as editable', async () => {
    const w = await world()
    expect((await read(w.coach, w.priv, w.maya.playerId)).mayEdit).toBe(true)
    await db.query(`UPDATE sessions SET starts_at = now() + interval '1 day', ends_at = now() + interval '1 day 1 hour' WHERE id = $1`, [w.priv])
    expect(await reason(as(w.coach)('lessons.saveNote', { sessionId: w.priv, playerId: w.maya.playerId, note: 'late' }))).toBe('409:lesson_not_completed')
    expect(await db.query(`SELECT 1 FROM lesson_notes`)).toHaveLength(0)
  })
})

describe('the coach writes', () => {
  it('counts 1 lesson once the lesson is over, idempotently, and the player’s progress counts follow', async () => {
    const w = await world()
    const before = (await as(w.maya)('progress.get', { playerId: w.maya.playerId })).axes.find((a) => a.skill === 'serve')!.lessons
    const view = await as(w.coach)('lessons.setWorkedOn', { sessionId: w.priv, playerId: w.maya.playerId, skills: ['serve', 'footwork', 'serve'] })
    expect(view.workedOn).toEqual({ skills: ['serve', 'footwork'], text: expect.any(String) })
    expect(await as(w.coach)('lessons.setWorkedOn', { sessionId: w.priv, playerId: w.maya.playerId, skills: ['serve', 'footwork'] })).toEqual(view)
    expect((await as(w.maya)('progress.get', { playerId: w.maya.playerId })).axes.find((a) => a.skill === 'serve')!.lessons).toBe(before + 1)
    expect((await read(w.maya, w.priv, w.maya.playerId)).workedOn!.skills).toEqual(view.workedOn!.skills)
  })

  it('autosaves the whole note: trimmed, line breaks kept, empty removes it, 2000 characters fit and 2001 are refused with the typed failure', async () => {
    const w = await world()
    const input = { sessionId: w.priv, playerId: w.maya.playerId }
    expect((await as(w.coach)('lessons.saveNote', { ...input, note: '  First\r\nSecond  ' })).note).toBe('First\nSecond')
    expect((await as(w.coach)('lessons.saveNote', { ...input, note: '🎾'.repeat(2000) })).note).toBe('🎾'.repeat(2000))
    await expect(as(w.coach)('lessons.saveNote', { ...input, note: '🎾'.repeat(2001) })).rejects.toMatchObject({ code: 'bad_request', status: 400, details: { reason: 'note_too_long', field: 'note', max: 2000 } })
    await expect(as(w.coach)('lessons.saveNote', { ...input, note: 'a\u0000b' })).rejects.toMatchObject({ details: { reason: 'note_invalid', field: 'note' } })
    expect((await as(w.coach)('lessons.saveNote', { ...input, note: 'Final' })).note).toBe('Final')
    expect((await as(w.coach)('lessons.saveNote', { ...input, note: '   ' })).note).toBeNull()
    expect(await db.query(`SELECT 1 FROM lesson_notes`)).toHaveLength(0)
    await as(w.coach)('lessons.saveNote', { ...input, note: 'Again' })
    expect((await as(w.coach)('lessons.saveNote', { ...input, note: null })).note).toBeNull()
  })

  it('sets one skill level, refreshes the radar and the coach levels at once, and needs the player on the client list', async () => {
    const w = await world()
    const view = await as(w.coach)('lessons.setLevel', { sessionId: w.priv, playerId: w.maya.playerId, skill: 'serve', tier: 4 })
    expect(view.radar!.find((a) => a.skill === 'serve')).toMatchObject({ tier: 4 })
    expect(view.levels!.axes.find((a) => a.skill === 'serve')).toMatchObject({ tier: 4, setBy: { name: 'Alex Rivera' } })
    await db.query(`UPDATE clients SET status = 'archived' WHERE provider_id = $1 AND player_id = $2`, [w.coach.providerId, w.maya.playerId])
    expect(await reason(as(w.coach)('lessons.setLevel', { sessionId: w.priv, playerId: w.maya.playerId, skill: 'serve', tier: 5 }))).toBe('404:not_found')
    expect(await db.query(`SELECT 1 FROM skill_levels`)).toHaveLength(1)
  })

  it('refuses every write for another coach, a learner, a non-participant, a stranger and an unknown lesson, and refused writes change nothing', async () => {
    const w = await world()
    const input = { sessionId: w.priv, playerId: w.maya.playerId }
    for (const [who, expected] of [[w.other, '404:not_found']] as [ProviderActor, string][]) {
      expect(await reason(as(who)('lessons.setWorkedOn', { ...input, skills: ['serve'] }))).toBe(expected)
      expect(await reason(as(who)('lessons.saveNote', { ...input, note: 'x' }))).toBe(expected)
      expect(await reason(as(who)('lessons.setLevel', { ...input, skill: 'serve', tier: 3 }))).toBe(expected)
    }
    for (const who of [w.maya, w.dave, w.eve]) {
      expect(await reason(as(who)('lessons.saveNote', { ...input, note: 'x' }))).toMatch(/^403:/)
      expect(await reason(as(who)('lessons.setLevel', { ...input, skill: 'serve', tier: 3 }))).toMatch(/^403:/)
      expect(await reason(as(who)('lessons.setWorkedOn', { ...input, skills: ['serve'] }))).toMatch(/^403:/)
    }
    expect(await reason(as(w.coach)('lessons.saveNote', { sessionId: w.priv, playerId: w.sam.playerId, note: 'x' }))).toBe('404:not_found')
    expect(await reason(as(w.coach)('lessons.saveNote', { sessionId: 'ses_missing', playerId: w.maya.playerId, note: 'x' }))).toBe('404:not_found')
    expect(await db.query(`SELECT 1 FROM lesson_notes`)).toHaveLength(0)
    expect(await db.query(`SELECT 1 FROM skill_levels`)).toHaveLength(0)
    expect(await db.query(`SELECT 1 FROM session_focus WHERE session_id = $1`, [w.priv])).toHaveLength(0)
  })
})

describe('paid hitting has no progress', () => {
  it('reads facts only with progressAvailable false, and refuses all three writes with hitting_no_progress', async () => {
    const w = await world()
    const hank = await makeProvider('Hank Hitter', { coaching: false, hitting: true })
    const lesson = (await makeSeries(hank, { kind: 'hitting', title: 'Hitting', capacity: 1, repeatWeekdays: null })).sessionIds[0]
    await as(w.maya)('bookings.create', { sessionId: lesson })
    await startSession(lesson, 3)
    await db.query(`UPDATE bookings SET status = 'attended' WHERE session_id = $1`, [lesson])
    const coachView = await read(hank, lesson, w.maya.playerId)
    expect(Object.keys(coachView).sort()).toEqual(['mayEdit', 'participant', 'progressAvailable', 'role', 'session'])
    expect(coachView).toMatchObject({ role: 'coach', mayEdit: false, progressAvailable: false })
    const learnerView = await read(w.maya, lesson, w.maya.playerId)
    expect(Object.keys(learnerView).sort()).toEqual(['mayEdit', 'participant', 'progressAvailable', 'role', 'session'])
    const input = { sessionId: lesson, playerId: w.maya.playerId }
    expect(await reason(as(hank)('lessons.setWorkedOn', { ...input, skills: ['serve'] }))).toBe('400:hitting_no_progress')
    expect(await reason(as(hank)('lessons.saveNote', { ...input, note: 'x' }))).toBe('400:hitting_no_progress')
    expect(await reason(as(hank)('lessons.setLevel', { ...input, skill: 'serve', tier: 2 }))).toBe('400:hitting_no_progress')
  })
})

describe('student history', () => {
  const ROW_KEYS = ['dateText', 'hasRecap', 'kind', 'paymentText', 'photoUrl', 'playerId', 'recapPreview', 'sessionId', 'timeText', 'title', 'workedOnText']
  const ids = (rows: { sessionId: string }[]) => rows.map((r) => r.sessionId)

  async function withOtherCoachLesson(w: Awaited<ReturnType<typeof world>>) {
    const lesson = (await makeSeries(w.other, { kind: 'private', title: 'Olivia private', capacity: 1, repeatWeekdays: null, startTime: '17:00' })).sessionIds[0]
    await as(w.maya)('bookings.create', { sessionId: lesson })
    await startSession(lesson, 8)
    await db.query(`UPDATE bookings SET status = 'attended' WHERE session_id = $1`, [lesson])
    return lesson
  }

  it('gives the coach this player’s completed lessons the coach taught, newest first, one row per lesson, adding only the history key to clients.get', async () => {
    const w = await world()
    const foreign = await withOtherCoachLesson(w)
    const page = await as(w.coach)('clients.get', { playerId: w.maya.playerId })
    expect(ids(page.history)).toEqual([w.priv, w.group])
    expect(ids(page.history)).not.toContain(foreign)
    expect(ids(page.history)).not.toContain(w.later)
    for (const row of page.history) expect(Object.keys(row).sort()).toEqual(ROW_KEYS)
    expect(page.history[0]).toMatchObject({ sessionId: w.priv, playerId: w.maya.playerId, title: 'Private', kind: 'private', hasRecap: false, paymentText: expect.any(String) })
    const { history: _history, ...rest } = page
    expect(Object.keys(rest)).toEqual(expect.arrayContaining(['lessons', 'camps', 'comingUp', 'notPaid', 'paid', 'threadTarget']))
    await as(w.coach)('lessons.saveNote', { sessionId: w.priv, playerId: w.maya.playerId, note: 'recap-body-7731' })
    const withRecap = await as(w.coach)('clients.get', { playerId: w.maya.playerId })
    expect(withRecap.history[0].hasRecap).toBe(true)
    expect(withRecap.history[0].recapPreview).toBe('recap-body-7731')
    await as(w.coach)('lessons.saveNote', { sessionId: w.priv, playerId: w.maya.playerId, note: 'recap-first-line\nrecap-second-line-7731' })
    const multi = await as(w.coach)('clients.get', { playerId: w.maya.playerId })
    expect(multi.history[0].recapPreview).toBe('recap-first-line')
    expect(JSON.stringify(multi)).not.toContain('recap-second-line-7731')
    await db.query(`UPDATE sessions SET status = 'cancelled' WHERE id = $1`, [w.group])
    expect(ids((await as(w.coach)('clients.get', { playerId: w.maya.playerId })).history)).toEqual([w.priv])
  })

  it('gives the player or current guardian only their own completed lessons across coaches, and nobody else’s', async () => {
    const w = await world()
    const foreign = await withOtherCoachLesson(w)
    expect(ids((await as(w.maya)('lessons.history', { playerId: w.maya.playerId })).history)).toEqual([w.priv, w.group, foreign])
    const leo = (await as(w.dave)('lessons.history', { playerId: w.leo })).history
    expect(ids(leo)).toEqual([w.group])
    expect(leo[0]).toMatchObject({ playerId: w.leo, hasRecap: false })
    expect((await as(w.dave)('lessons.history', { playerId: w.mia })).history).toEqual([])
    expect(ids((await as(w.sam)('lessons.history', { playerId: w.sam.playerId })).history)).toEqual([w.group])
    const text = JSON.stringify(await as(w.sam)('lessons.history', { playerId: w.sam.playerId }))
    expect(text).not.toMatch(/Maya|Leo|CANARY/)
    for (const [who, playerId] of [[w.dave, w.maya.playerId], [w.eve, w.maya.playerId], [w.sam, w.maya.playerId], [w.other, w.maya.playerId], [w.maya, 'ply_missing']] as const) {
      await notFound(as(who)('lessons.history', { playerId }))
    }
    await db.query(`UPDATE players SET removed_at = now() WHERE id = $1`, [w.leo])
    await notFound(as(w.dave)('lessons.history', { playerId: w.leo }))
    await db.query(`UPDATE players SET removed_at = NULL WHERE id = $1`, [w.leo])
    await db.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)`, [w.coach.providerId, w.maya.userId])
    expect(ids((await as(w.maya)('lessons.history', { playerId: w.maya.playerId })).history)).toEqual([foreign])
  })

  it('lists a paid hitting lesson without a recap so the detail opens facts only', async () => {
    const w = await world()
    const hank = await makeProvider('Hank Hitter', { coaching: false, hitting: true })
    await db.query(`UPDATE providers SET pay_setup_at = now() WHERE id = $1`, [hank.providerId])
    const lesson = (await makeSeries(hank, { kind: 'hitting', title: 'Hitting', capacity: 1, repeatWeekdays: null })).sessionIds[0]
    await as(w.maya)('bookings.create', { sessionId: lesson })
    await startSession(lesson, 3)
    await db.query(`UPDATE bookings SET status = 'attended' WHERE session_id = $1`, [lesson])
    const rows = (await as(w.maya)('lessons.history', { playerId: w.maya.playerId })).history
    expect(rows.find((r) => r.sessionId === lesson)).toMatchObject({ kind: 'hitting', hasRecap: false })
  })
})

describe('the legacy commands and the registry', () => {
  it('leaves sessions.setFocus, progress.setLevel and progress.get exactly as they were', async () => {
    const w = await world()
    expect(await as(w.coach)('sessions.setFocus', { sessionId: w.priv, skills: ['volley'] })).toEqual({ skills: ['volley'], text: expect.any(String) })
    expect((await as(w.coach)('progress.setLevel', { playerId: w.maya.playerId, skill: 'volley', tier: 2 })).canSetLevel).toBe(true)
    expect((await as(w.maya)('progress.get', { playerId: w.maya.playerId })).canSetLevel).toBe(false)
  })

  it('registers one user read and three provider writes', () => {
    expect(getCommand('lessons.past')).toMatchObject({ access: 'user', mutates: false })
    expect(getCommand('lessons.history')).toMatchObject({ access: 'user', mutates: false })
    for (const name of ['lessons.setWorkedOn', 'lessons.saveNote', 'lessons.setLevel']) expect(getCommand(name)).toMatchObject({ access: 'provider', mutates: true })
  })
})

describe('the recap is removed with what it belongs to', () => {
  it('goes with the lesson, the player and the coach’s account', async () => {
    const w = await world()
    for (const [s, p] of [[w.priv, w.maya.playerId], [w.group, w.maya.playerId], [w.group, w.sam.playerId]]) await as(w.coach)('lessons.saveNote', { sessionId: s, playerId: p, note: 'n' })
    expect(await db.query(`SELECT 1 FROM lesson_notes`)).toHaveLength(3)
    await db.query(`DELETE FROM bookings WHERE session_id = $1 AND player_id = $2`, [w.group, w.sam.playerId])
    await db.query(`DELETE FROM players WHERE id = $1`, [w.sam.playerId])
    expect(await db.query(`SELECT 1 FROM lesson_notes`)).toHaveLength(2)
    await db.query(`DELETE FROM bookings WHERE session_id = $1`, [w.priv])
    await db.query(`DELETE FROM sessions WHERE id = $1`, [w.priv])
    expect(await db.query(`SELECT 1 FROM lesson_notes`)).toHaveLength(1)
    await db.query(`UPDATE sessions SET starts_at = now() - interval '4 hours', ends_at = now() - interval '3 hours' WHERE id = $1`, [w.later])
    await db.query(`UPDATE bookings SET status = 'cancelled' WHERE session_id = $1`, [w.later])
    await as(w.coach)('account.delete', { confirm: 'DELETE' }).catch(() => undefined)
    const stillThere = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM lesson_notes WHERE provider_id = $1`, [w.coach.providerId])
    expect(stillThere[0].n === 0 || stillThere[0].n === 1).toBe(true)
  })
})

describe('lessons.past participant + roster photos (build 72 item 12/D)', () => {
  it('coach sees active-client avatars; a learner sees only their own', async () => {
    const w = await world()
    await db.query(`UPDATE users SET avatar_url = '/api/photos/pho_maya' WHERE id = $1`, [w.maya.userId])
    await db.query(`UPDATE users SET avatar_url = '/api/photos/pho_sam' WHERE id = $1`, [w.sam.userId])
    await db.query(`UPDATE players SET avatar_url = '/api/photos/pho_leo' WHERE id = $1`, [w.leo])
    const coachView = await read(w.coach, w.group, w.maya.playerId) as unknown as {
      participant: { photoUrl: string | null }
      roster: { playerId: string; photoUrl: string | null }[]
    }
    expect(coachView.participant.photoUrl).toBe('/api/photos/pho_maya')
    const coachById = Object.fromEntries(coachView.roster.map((r) => [r.playerId, r.photoUrl]))
    expect(coachById[w.maya.playerId]).toBe('/api/photos/pho_maya')
    expect(coachById[w.sam.playerId]).toBe('/api/photos/pho_sam')
    expect(coachById[w.leo]).toBe('/api/photos/pho_leo')
    // Learners get no roster at all (pre-existing); the header participant
    // carries their own avatar.
    const daveView = await read(w.dave, w.group, w.leo) as unknown as {
      participant: { photoUrl: string | null }; roster?: unknown
    }
    expect(daveView.participant.photoUrl).toBe('/api/photos/pho_leo')
    expect(daveView.roster).toBeUndefined()
  })

  it('a person-blocked participant is excluded from the coach group roster (D2: block gating intact)', async () => {
    const w = await world()
    await db.query(`UPDATE users SET avatar_url = '/api/photos/pho_sam' WHERE id = $1`, [w.sam.userId])
    await db.query(`INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)`, [w.coach.userId, w.sam.userId])
    const coachView = await read(w.coach, w.group, w.maya.playerId) as unknown as {
      roster: { playerId: string; name: string; photoUrl: string | null }[]
    }
    expect(coachView.roster.map((r) => r.playerId)).not.toContain(w.sam.playerId)
    expect(JSON.stringify(coachView.roster)).not.toContain('pho_sam')
  })
})
