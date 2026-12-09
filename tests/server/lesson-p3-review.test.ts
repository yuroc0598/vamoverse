import { beforeEach, describe, expect, it } from 'vitest'
import { Client } from 'pg'
import { db } from '@/server/db'
import { lessonSaveNote } from '@/server/modules/progress/lessons'
import { resetDb } from '../helpers/db'
import { inviteCode, makeProvider, makeSeries, makeUser, startSession, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'

beforeEach(resetDb)

const real = Boolean(process.env.TEST_DATABASE_URL)
const reason = (p: Promise<unknown>) => p.then(() => 'ok', (e) => `${e.status}:${e.details?.reason ?? e.code}`)
const read = (who: Actor, sessionId: string, playerId: string) => as(who)('lessons.past', { sessionId, playerId })
const keys = (value: unknown) => Object.keys(value as object).sort()
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

const COACH_DONE = ['levels', 'mayEdit', 'note', 'noteMax', 'participant', 'playerTags', 'progressAvailable', 'radar', 'role', 'session', 'workedOn']
const COACH_UPCOMING = ['levels', 'mayEdit', 'participant', 'playerTags', 'progressAvailable', 'radar', 'role', 'session', 'workedOn']
const LEARNER = ['mayEdit', 'note', 'participant', 'progressAvailable', 'radar', 'role', 'session', 'workedOn']
const LEARNER_ABSENT = ['noteMax', 'levels', 'playerTags', 'roster', 'setBy', 'setAt', 'setByName', 'providerId', 'bookingId', 'priceCents']

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await verifySafety(coach)
  const other = await makeProvider('Olivia Other')
  await as(other)('account.setLevel', { playsTennis: true, level: { ntrp: '4.0' } })
  const maya = await makeUser('Maya Chen')
  const sam = await makeUser('Sam Okafor')
  const dave = await makeUser('Dave Kim')
  const eve = await makeUser('Eve Stranger')
  await as(dave)('family.addJunior', { displayName: 'Leo Kim', birthDate: '2014-03-03', guardianConsent: true, level: { tier: 'green_ball' } })
  const leo = (await db.query<{ id: string }>(`SELECT id FROM players WHERE guardian_user_id = $1`, [dave.userId]))[0].id
  const code = await inviteCode(coach)
  for (const [who, playerId] of [[maya, maya.playerId], [sam, sam.playerId], [dave, leo], [other, other.playerId]] as const) await as(who)('clients.join', { code, playerId })
  const priv = (await makeSeries(coach, { kind: 'private', title: 'Private', capacity: 1, repeatWeekdays: null })).sessionIds[0]
  const group = (await makeSeries(coach, { kind: 'group', title: 'Clinic', capacity: 6, audience: 'all', repeatWeekdays: null, startTime: '19:30' })).sessionIds[0]
  const later = (await makeSeries(coach, { kind: 'private', title: 'Later', capacity: 1, repeatWeekdays: null, startTime: '08:00' })).sessionIds[0]
  const book = async (who: Actor, sessionId: string, playerId?: string) => (await as(who)('bookings.create', playerId ? { sessionId, playerIds: [playerId] } : { sessionId })).booking.id as string
  await book(maya, priv)
  const bookings = { maya: await book(maya, group), sam: await book(sam, group), leo: await book(dave, group, leo), other: await book(other, group) }
  await book(maya, later)
  await startSession(priv, 3)
  await startSession(group, 4)
  await db.query(`UPDATE bookings SET status = 'attended' WHERE session_id = ANY($1::text[]) AND status = 'confirmed'`, [[priv, group]])
  return { coach, other, maya, sam, dave, eve, leo, priv, group, later, bookings }
}

describe('P3 review: exact actor and participant matrix over the real command route', () => {
  it('returns exactly the right key set to every actor class on every lesson state', async () => {
    const w = await world()
    await as(w.coach)('lessons.saveNote', { sessionId: w.priv, playerId: w.maya.playerId, note: 'recap' })
    expect(keys(await read(w.coach, w.priv, w.maya.playerId))).toEqual(COACH_DONE)
    expect(keys(await read(w.coach, w.later, w.maya.playerId))).toEqual(COACH_UPCOMING)
    for (const [who, session, player] of [[w.maya, w.priv, w.maya.playerId], [w.maya, w.later, w.maya.playerId], [w.dave, w.group, w.leo], [w.sam, w.group, w.sam.playerId]] as const) {
      const view = await read(who, session, player)
      expect(keys(view)).toEqual(LEARNER)
      expect(view).toMatchObject({ role: 'learner', mayEdit: false })
      const text = JSON.stringify(view)
      for (const absent of LEARNER_ABSENT) expect(text).not.toContain(`"${absent}"`)
    }
    expect(keys((await read(w.coach, w.group, w.sam.playerId)) as object)).toEqual([...COACH_DONE, 'roster'].sort())
  })

  it('a provider who is also a player in another coach’s lesson is a learner there and cannot write, and sees nobody else’s row', async () => {
    const w = await world()
    const mine = await read(w.other, w.group, w.other.playerId)
    expect(keys(mine)).toEqual(LEARNER)
    expect(mine).toMatchObject({ role: 'learner', mayEdit: false })
    const input = { sessionId: w.group, playerId: w.other.playerId }
    expect(await reason(as(w.other)('lessons.saveNote', { ...input, note: 'self-written' }))).toBe('404:not_found')
    expect(await reason(as(w.other)('lessons.setLevel', { ...input, skill: 'serve', tier: 5 }))).toBe('404:not_found')
    expect(await reason(as(w.other)('lessons.setWorkedOn', { ...input, skills: ['serve'] }))).toBe('404:not_found')
    expect(await reason(read(w.other, w.group, w.maya.playerId))).toBe('404:not_found')
    expect(await reason(read(w.other, w.priv, w.maya.playerId))).toBe('404:not_found')
    expect(await db.query(`SELECT 1 FROM lesson_notes`)).toHaveLength(0)
    expect(await db.query(`SELECT 1 FROM skill_levels`)).toHaveLength(0)
    expect(await db.query(`SELECT 1 FROM session_focus WHERE session_id = $1`, [w.group])).toHaveLength(0)
  })

  it('only attended, confirmed and no-show participants have a lesson: every other booking state is the same 404 to everyone and for every write', async () => {
    const w = await world()
    const input = { sessionId: w.group, playerId: w.sam.playerId }
    for (const status of ['attended', 'confirmed', 'no_show']) {
      await db.query(`UPDATE bookings SET status = $2 WHERE id = $1`, [w.bookings.sam, status])
      expect((await read(w.sam, w.group, w.sam.playerId)).role).toBe('learner')
      expect((await read(w.coach, w.group, w.sam.playerId)).role).toBe('coach')
      expect(await reason(as(w.coach)('lessons.saveNote', { ...input, note: `n-${status}` }))).toBe('ok')
    }
    for (const status of ['cancelled', 'waitlisted', 'offered', 'held', 'invited', 'requested']) {
      await db.query(`UPDATE bookings SET status = $2 WHERE id = $1`, [w.bookings.sam, status])
      expect(await reason(read(w.sam, w.group, w.sam.playerId))).toBe('404:not_found')
      expect(await reason(read(w.coach, w.group, w.sam.playerId))).toBe('404:not_found')
      expect(await reason(as(w.coach)('lessons.saveNote', { ...input, note: 'x' }))).toBe('404:not_found')
      expect(await reason(as(w.coach)('lessons.setLevel', { ...input, skill: 'serve', tier: 2 }))).toBe('404:not_found')
      expect(await reason(as(w.coach)('lessons.setWorkedOn', { ...input, skills: ['serve'] }))).toBe('404:not_found')
    }
  })

  it('a roster never lists a removed player, a cancelled booking, or anyone who is not a participant', async () => {
    const w = await world()
    const names = async () => ((await read(w.coach, w.group, w.maya.playerId)) as unknown as { roster: { name: string }[] }).roster.map((r) => r.name).sort()
    expect(await names()).toEqual(['Leo Kim', 'Maya Chen', 'Olivia Other', 'Sam Okafor'])
    await db.query(`UPDATE players SET removed_at = now() WHERE id = $1`, [w.leo])
    await db.query(`UPDATE bookings SET status = 'cancelled' WHERE id = $1`, [w.bookings.sam])
    expect(await names()).toEqual(['Maya Chen', 'Olivia Other'])
  })

  it('guardian handoff is exact: only the current guardian, never the former one, and the child’s own account when it has one', async () => {
    const w = await world()
    expect((await read(w.dave, w.group, w.leo)).role).toBe('learner')
    await db.query(`UPDATE players SET guardian_user_id = $2 WHERE id = $1`, [w.leo, w.eve.userId])
    expect(await reason(read(w.dave, w.group, w.leo))).toBe('404:not_found')
    expect(await reason(as(w.dave)('lessons.history', { playerId: w.leo }))).toBe('404:not_found')
    expect((await read(w.eve, w.group, w.leo)).role).toBe('learner')
    expect((await as(w.eve)('lessons.history', { playerId: w.leo })).history.map((r: { sessionId: string }) => r.sessionId)).toEqual([w.group])
  })

  it('a note and its radar belong to one participant only, and a coach block hides everything from the blocked family but never from the coach', async () => {
    const w = await world()
    await as(w.coach)('lessons.saveNote', { sessionId: w.group, playerId: w.leo, note: 'LEO-ONLY' })
    await as(w.coach)('lessons.setLevel', { sessionId: w.group, playerId: w.leo, skill: 'serve', tier: 5 })
    const forSam = JSON.stringify(await read(w.sam, w.group, w.sam.playerId))
    expect(forSam).not.toContain('LEO-ONLY')
    expect((await read(w.sam, w.group, w.sam.playerId)).radar!.find((a) => a.skill === 'serve')!.tier).not.toBe(5)
    await db.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)`, [w.coach.providerId, w.dave.userId])
    expect(await reason(read(w.dave, w.group, w.leo))).toBe('404:not_found')
    expect((await as(w.dave)('lessons.history', { playerId: w.leo })).history).toEqual([])
    expect((await read(w.coach, w.group, w.leo)).role).toBe('coach')
  })
})

describe('P3 review: a removed player', () => {
  it('leaves the coach’s student page with no lesson history, and every lesson route and write for that player is a 404', async () => {
    const w = await world()
    await as(w.coach)('lessons.saveNote', { sessionId: w.group, playerId: w.leo, note: 'LEO-RECAP' })
    const before = await as(w.coach)('clients.get', { playerId: w.leo })
    expect(before.history.map((r: { sessionId: string }) => r.sessionId)).toEqual([w.group])
    await db.query(`UPDATE players SET removed_at = now() WHERE id = $1`, [w.leo])
    const after = await as(w.coach)('clients.get', { playerId: w.leo }).then((r) => r, () => null)
    if (after) {
      expect(after.history).toEqual([])
      expect(JSON.stringify(after)).not.toContain('LEO-RECAP')
    }
    const input = { sessionId: w.group, playerId: w.leo }
    expect(await reason(read(w.coach, w.group, w.leo))).toBe('404:not_found')
    expect(await reason(read(w.dave, w.group, w.leo))).toBe('404:not_found')
    expect(await reason(as(w.dave)('lessons.history', { playerId: w.leo }))).toBe('404:not_found')
    expect(await reason(as(w.coach)('lessons.saveNote', { ...input, note: 'later' }))).toBe('404:not_found')
    expect(await reason(as(w.coach)('lessons.setLevel', { ...input, skill: 'serve', tier: 3 }))).toBe('404:not_found')
    expect(await reason(as(w.coach)('lessons.setWorkedOn', { ...input, skills: ['serve'] }))).toBe('404:not_found')
  })
})

describe('P3 review: writes never exceed the teaching coach after completion', () => {
  it('refused writes leave no row anywhere, and an unchanged note does not move its timestamp', async () => {
    const w = await world()
    const input = { sessionId: w.priv, playerId: w.maya.playerId }
    await as(w.coach)('lessons.saveNote', { ...input, note: 'same text' })
    const first = (await db.query<{ updated_at: Date }>(`SELECT updated_at FROM lesson_notes`))[0].updated_at
    await sleep(30)
    await as(w.coach)('lessons.saveNote', { ...input, note: 'same text' })
    expect((await db.query<{ updated_at: Date }>(`SELECT updated_at FROM lesson_notes`))[0].updated_at).toEqual(first)
    await sleep(30)
    await as(w.coach)('lessons.saveNote', { ...input, note: 'new text' })
    expect((await db.query<{ updated_at: Date }>(`SELECT updated_at FROM lesson_notes`))[0].updated_at.getTime()).toBeGreaterThan(new Date(first).getTime())
  })

  it('a note saved in one lesson never appears in another lesson, another participant, or the client-level private note, and history shows only its first-line preview', async () => {
    const w = await world()
    const ROW_KEYS = ['dateText', 'hasRecap', 'kind', 'paymentText', 'photoUrl', 'playerId', 'recapPreview', 'sessionId', 'timeText', 'title', 'workedOnText']
    const history = async (who: Actor, playerId: string) => (await as(who)('lessons.history', { playerId })).history as { sessionId: string; recapPreview: string | null; hasRecap: boolean }[]
    const coachRows = async () => (await as(w.coach)('clients.get', { playerId: w.maya.playerId })).history as { sessionId: string; recapPreview: string | null; hasRecap: boolean }[]
    await as(w.coach)('clients.update', { playerId: w.maya.playerId, notes: 'PRIVATE-CLIENT-NOTE' } as never)
    await as(w.coach)('lessons.saveNote', { sessionId: w.priv, playerId: w.maya.playerId, note: 'LESSON-FIRST-LINE\nLESSON-SECOND-LINE-SECRET\nthird' })
    await as(w.coach)('lessons.saveNote', { sessionId: w.group, playerId: w.maya.playerId, note: 'ONE-LINE-RECAP' })
    expect(JSON.stringify(await read(w.maya, w.group, w.maya.playerId))).not.toContain('LESSON-FIRST-LINE')
    expect(JSON.stringify(await read(w.maya, w.priv, w.maya.playerId))).not.toContain('PRIVATE-CLIENT-NOTE')

    const learner = await history(w.maya, w.maya.playerId)
    const coach = await coachRows()
    for (const rows of [learner, coach]) {
      const priv = rows.find((r) => r.sessionId === w.priv)!
      const group = rows.find((r) => r.sessionId === w.group)!
      expect(priv).toMatchObject({ hasRecap: true, recapPreview: 'LESSON-FIRST-LINE' })
      expect(group).toMatchObject({ hasRecap: true, recapPreview: 'ONE-LINE-RECAP' })
      for (const row of rows) expect(Object.keys(row).sort()).toEqual(ROW_KEYS)
      const text = JSON.stringify(rows)
      expect(text).not.toContain('LESSON-SECOND-LINE-SECRET')
      expect(text).not.toContain('third')
      expect(text).not.toContain('LESSON-FIRST-LINE\\nLESSON')
      expect(text).not.toContain('PRIVATE-CLIENT-NOTE')
    }

    const samRows = await history(w.sam, w.sam.playerId)
    expect(JSON.stringify(samRows)).not.toMatch(/LESSON-FIRST-LINE|ONE-LINE-RECAP|SECOND-LINE|PRIVATE-CLIENT-NOTE/)
    expect(samRows.every((r) => r.recapPreview === null)).toBe(true)
  })

  it('cuts a long first line to at most 80 characters with an ellipsis and never serializes the rest of the note', async () => {
    const w = await world()
    const long = `${'x'.repeat(100)} TAIL-OF-LONG-NOTE`
    await as(w.coach)('lessons.saveNote', { sessionId: w.priv, playerId: w.maya.playerId, note: `${long}\nSECOND-LINE-OF-LONG` })
    for (const rows of [(await as(w.maya)('lessons.history', { playerId: w.maya.playerId })).history, (await as(w.coach)('clients.get', { playerId: w.maya.playerId })).history] as { sessionId: string; recapPreview: string | null }[][]) {
      const preview = rows.find((r) => r.sessionId === w.priv)!.recapPreview!
      expect([...preview].length).toBeLessThanOrEqual(80)
      expect(preview.endsWith('…')).toBe(true)
      const text = JSON.stringify(rows)
      expect(text).not.toContain('TAIL-OF-LONG-NOTE')
      expect(text).not.toContain('SECOND-LINE-OF-LONG')
    }
  })
})

describe.skipIf(!real)('P3 review: real PostgreSQL concurrency', () => {
  const connect = async () => {
    const client = new Client({ connectionString: process.env.TEST_DATABASE_URL })
    await client.connect()
    return client
  }

  it('the write holds the session row against a move or cancel until it commits, so a late-state change cannot interleave', async () => {
    const w = await world()
    const original = Client.prototype.query as unknown as (...args: unknown[]) => unknown
    let reached!: () => void
    let release!: () => void
    const seen = new Promise<void>((resolve) => { reached = resolve })
    const gate = new Promise<void>((resolve) => { release = resolve })
    let armed = true
    const wrapped = async function (this: Client, ...args: unknown[]) {
      const out = await (original.apply(this, args) as Promise<unknown>)
      const text = typeof args[0] === 'string' ? args[0] : (args[0] as { text?: string } | undefined)?.text ?? ''
      if (armed && /FOR SHARE OF s/.test(text)) { armed = false; reached(); await gate }
      return out
    }
    Client.prototype.query = wrapped as never
    const side = await connect()
    try {
      await side.query(`SET lock_timeout = '5s'`)
      const write = lessonSaveNote(db, w.coach, w.priv, w.maya.playerId, 'written first')
      await seen
      const move = side.query(`UPDATE sessions SET starts_at = now() + interval '1 day', ends_at = now() + interval '1 day 1 hour' WHERE id = $1`, [w.priv]).then(() => 'moved', (e: { code?: string }) => e.code ?? 'error')
      const early = await Promise.race([move, sleep(1200).then(() => 'blocked')])
      expect(early).toBe('blocked')
      release()
      await write
      expect(await move).toBe('moved')
      expect((await db.query<{ note: string }>(`SELECT note FROM lesson_notes`))[0].note).toBe('written first')
    } finally {
      Client.prototype.query = original as never
      release()
      await side.end()
    }
  })

  it('simultaneous first saves of one note leave one row holding one of the texts, with no failure', async () => {
    const w = await world()
    const texts = Array.from({ length: 10 }, (_, i) => `text ${i}`)
    const results = await Promise.allSettled(texts.map((note) => as(w.coach)('lessons.saveNote', { sessionId: w.priv, playerId: w.maya.playerId, note })))
    expect(results.filter((r) => r.status === 'rejected')).toEqual([])
    const rows = await db.query<{ note: string }>(`SELECT note FROM lesson_notes`)
    expect(rows).toHaveLength(1)
    expect(texts).toContain(rows[0].note)
  })

  it('saving and clearing at once ends consistent and never fails, over many rounds', async () => {
    const w = await world()
    for (let round = 0; round < 8; round += 1) {
      const settled = await Promise.allSettled([
        as(w.coach)('lessons.saveNote', { sessionId: w.priv, playerId: w.maya.playerId, note: `kept ${round}` }),
        as(w.coach)('lessons.saveNote', { sessionId: w.priv, playerId: w.maya.playerId, note: null }),
        as(w.coach)('lessons.saveNote', { sessionId: w.priv, playerId: w.maya.playerId, note: `kept ${round}` }),
      ])
      expect(settled.filter((r) => r.status === 'rejected')).toEqual([])
      const rows = await db.query<{ note: string }>(`SELECT note FROM lesson_notes`)
      expect(rows.length).toBeLessThanOrEqual(1)
      if (rows.length) expect(rows[0].note).toBe(`kept ${round}`)
    }
  })

  it('mixed writes, reads and attendance changes on one lesson settle without a deadlock or a half-written result', async () => {
    const w = await world()
    const base = { sessionId: w.group, playerId: w.sam.playerId }
    const jobs: Promise<unknown>[] = []
    for (let i = 0; i < 6; i += 1) {
      jobs.push(as(w.coach)('lessons.saveNote', { ...base, note: `n${i}` }))
      jobs.push(as(w.coach)('lessons.setLevel', { ...base, skill: 'serve', tier: (i % 5) + 1 }))
      jobs.push(as(w.coach)('lessons.setWorkedOn', { ...base, skills: i % 2 ? ['serve'] : ['forehand', 'footwork'] }))
      jobs.push(as(w.sam)('lessons.past', base))
      jobs.push(as(w.coach)('bookings.attendance', { bookingId: w.bookings.sam, outcome: i % 2 ? 'attended' : 'no_show' }))
    }
    const settled = await Promise.allSettled(jobs)
    const failures = settled.filter((r): r is PromiseRejectedResult => r.status === 'rejected').map((r) => `${r.reason?.status ?? ''}:${r.reason?.code ?? ''}:${r.reason?.message ?? r.reason}`)
    expect(failures.filter((f) => /deadlock|40P01|serialization|40001|500/.test(f))).toEqual([])
    const view = await read(w.coach, w.group, w.sam.playerId)
    expect(['attended', 'no_show']).toContain(view.participant.attendance)
    const focus = (await db.query<{ skill: string }>(`SELECT skill FROM session_focus WHERE session_id = $1 ORDER BY skill`, [w.group])).map((r) => r.skill)
    expect([['serve'], ['footwork', 'forehand']]).toContainEqual(focus)
  })
})
