import { beforeEach, describe, expect, it } from 'vitest'
import { addDays, todayIn, weekdayOf } from '@/lib/time'
import { db } from '@/server/db'
import { newId } from '@/server/ids'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'

beforeEach(resetDb)

const SNAPSHOT_TABLES = ['offerings', 'sessions', 'events', 'event_days', 'courts', 'bookings', 'event_registrations', 'conversations', 'conversation_members', 'messages', 'notifications', 'chat_group_pins', 'chat_group_announcements', 'providers']

async function snapshot() {
  const out: Record<string, string> = {}
  for (const table of SNAPSHOT_TABLES) {
    out[table] = (await db.query<{ h: string }>(`SELECT md5(COALESCE(string_agg(x::text, '|' ORDER BY x::text), '')) AS h FROM ${table} x`))[0].h
  }
  return out
}

const detailRows = async () => (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM chat_group_details`))[0].n

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await verifySafety(coach)
  const [maya, sam, stranger] = await Promise.all([makeUser('Maya Chen'), makeUser('Sam Okafor'), makeUser('Rae Outsider')])
  const series = await makeSeries(coach, {
    title: 'Clinic', audience: 'all', capacity: 10, description: 'Drills and points', locationName: 'Fremont Courts', locationNote: 'Park by gate B',
    repeatWeekdays: [weekdayOf(addDays(todayIn('America/Los_Angeles'), 2))], endDate: addDays(todayIn('America/Los_Angeles'), 30), startTime: '18:00',
  })
  for (const who of [maya, sam]) await as(who)('bookings.create', { sessionId: series.sessionIds[0] })
  const { threadId } = await as(coach)('messages.start', { sessionId: series.sessionIds[0] })
  return { coach, maya, sam, stranger, series, threadId }
}

type W = Awaited<ReturnType<typeof world>>

const details = (who: Actor, threadId: string) => as(who)('messages.groupDetails', { threadId })

const save = (who: Actor, threadId: string, over: Record<string, unknown> = {}) => as(who)('messages.updateGroupDetails', {
  threadId, time: 'Saturdays 9:00 AM', place: { name: 'Riverside Courts', note: 'Court 4' }, description: 'Bring water', plan: 'Footwork, then serve routines', ...over,
} as never)

describe('messages.updateGroupDetails: the owner saves display facts', () => {
  it('saves Time, Place, Description and Plan for an offering group, returns only { changed }, and a separate Details read shows them with nothing else changed', async () => {
    const w = await world()
    const before = await snapshot()
    expect(await save(w.coach, w.threadId)).toEqual({ changed: true })
    expect(await snapshot()).toEqual(before)
    const seen = await details(w.maya, w.threadId)
    expect(seen).toMatchObject({ time: 'Saturdays 9:00 AM', place: { name: 'Riverside Courts', note: 'Court 4' }, description: 'Bring water', plan: 'Footwork, then serve routines' })
    expect((await db.query<{ locationName: string; description: string }>(`SELECT location_name AS "locationName", description FROM offerings WHERE id = $1`, [w.series.offering.id]))[0]).toEqual({ locationName: 'Fremont Courts', description: 'Drills and points' })
    expect((await details(w.coach, w.threadId)).can.edit).toBe(true)
  })

  it('saves for an event group and for a student group that starts blank', async () => {
    const w = await world()
    const start = addDays(todayIn('America/Los_Angeles'), 14)
    const created = await as(w.coach)('events.create', {
      title: 'Camp', audience: 'adults', methods: [], capacity: 10, description: 'A week of drills', locationName: 'Own location', locationNote: 'Meet at the pro shop',
      schedule: { startDate: start, endDate: addDays(start, 2), startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Whole week', priceCents: 0 }], waiverBody: null,
    } as never)
    await as(w.coach)('events.publish', { eventId: created.event.id })
    const optionId = (await as(w.coach)('events.get', { eventId: created.event.id })).options[0].id
    await as(w.maya)('events.register', { eventId: created.event.id, optionId, playerId: w.maya.playerId, photoConsent: true, waiver: null } as never)
    const eventThread = (await as(w.coach)('messages.start', { eventId: created.event.id })).threadId
    expect(await save(w.coach, eventThread, { time: 'Mornings', place: { name: 'Bay Courts', note: null }, description: null, plan: null })).toEqual({ changed: true })
    expect(await details(w.maya, eventThread)).toMatchObject({ kind: 'event', time: 'Mornings', place: { name: 'Bay Courts', note: null }, description: null, plan: null })
    const groupThread = (await as(w.coach)('groups.create', { name: 'Drill crew', playerIds: [w.maya.playerId!] })).threadId
    expect(await details(w.maya, groupThread)).toMatchObject({ time: null, place: null, description: null, plan: null })
    expect(await save(w.coach, groupThread, { description: null })).toEqual({ changed: true })
    expect(await details(w.maya, groupThread)).toMatchObject({ kind: 'group', time: 'Saturdays 9:00 AM', place: { name: 'Riverside Courts', note: 'Court 4' }, description: null, plan: 'Footwork, then serve routines' })
  })
})

describe('messages.updateGroupDetails: refusals write nothing', () => {
  const expectUntouched = async (before: Record<string, string>, rows: number) => {
    expect(await snapshot()).toEqual(before)
    expect(await detailRows()).toBe(rows)
  }

  it('refuses a member, an outsider, an unknown thread and a 1:1 thread', async () => {
    const w = await world()
    const before = await snapshot()
    await expect(save(w.maya, w.threadId)).rejects.toMatchObject({ code: 'forbidden' })
    await expect(save(w.stranger, w.threadId)).rejects.toMatchObject({ code: 'not_found' })
    await expect(save(w.coach, 'cnv_missing')).rejects.toMatchObject({ code: 'not_found' })
    const direct = (await as(w.maya)('messages.start', { providerId: w.coach.providerId })).threadId
    const withDirect = await snapshot()
    await expect(save(w.coach, direct)).rejects.toMatchObject({ code: 'bad_request' })
    await expect(save(w.maya, direct)).rejects.toMatchObject({ code: 'forbidden' })
    expect(await snapshot()).toEqual(withDirect)
    expect(withDirect).not.toEqual(before)
    expect(await detailRows()).toBe(0)
  })

  it('refuses the owner once the group has ended, and can.edit is false then', async () => {
    const w = await world()
    expect((await details(w.coach, w.threadId)).can.edit).toBe(true)
    await db.query(`UPDATE sessions SET status = 'cancelled' WHERE offering_id = $1`, [w.series.offering.id])
    const before = await snapshot()
    await expect(save(w.coach, w.threadId)).rejects.toMatchObject({ code: 'forbidden', details: { reason: 'group_ended' } })
    await expectUntouched(before, 0)
    expect(await details(w.coach, w.threadId)).toMatchObject({ ended: true, can: { edit: false } })
  })

  it('rejects invalid input before anything is written', async () => {
    const w = await world()
    const before = await snapshot()
    const bad: Record<string, unknown>[] = [
      { time: '' }, { time: '   ' }, { time: 'x'.repeat(121) }, { place: { name: '', note: null } }, { place: { name: 'x'.repeat(121), note: null } },
      { place: { name: 'Court', note: 'x'.repeat(501) } }, { place: { name: 'Court', note: null, extra: 1 } }, { description: 'x'.repeat(4001) }, { plan: 'x'.repeat(2001) },
      { time: 5 }, { plan: undefined }, { extra: true },
    ]
    for (const over of bad) await expect(save(w.coach, w.threadId, over)).rejects.toMatchObject({ code: 'bad_request' })
    await expect(as(w.coach)('messages.updateGroupDetails', { threadId: w.threadId, time: 'x', place: { name: 'y', note: null }, description: null } as never)).rejects.toMatchObject({ code: 'bad_request' })
    await expectUntouched(before, 0)
  })

  it('refuses an accepted event co-host, who is not the owner, and writes nothing', async () => {
    const w = await world()
    const nina = await makeUser('Nina Park')
    const start = addDays(todayIn('America/Los_Angeles'), 14)
    const created = await as(w.coach)('events.create', {
      title: 'Camp', audience: 'adults', methods: [], capacity: 10,
      schedule: { startDate: start, endDate: addDays(start, 2), startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Whole week', priceCents: 0 }], waiverBody: null,
    } as never)
    await as(w.coach)('events.publish', { eventId: created.event.id })
    const optionId = (await as(w.coach)('events.get', { eventId: created.event.id })).options[0].id
    await as(w.maya)('events.register', { eventId: created.event.id, optionId, playerId: w.maya.playerId, photoConsent: true, waiver: null } as never)
    await db.query(`INSERT INTO event_hosts (id, event_id, user_id, role, status) VALUES ($1, $2, $3, 'cohost', 'accepted')`, [newId('eho'), created.event.id, nina.userId])
    const { threadId } = await as(w.coach)('messages.start', { eventId: created.event.id })
    const before = await snapshot()
    await expect(save(nina, threadId)).rejects.toMatchObject({ code: 'forbidden' })
    expect(await snapshot()).toEqual(before)
    expect(await detailRows()).toBe(0)
    expect((await details(nina, threadId)).can.edit).toBe(false)
    expect(await save(w.coach, threadId)).toEqual({ changed: true })
  })

  it('accepts the largest venue note and published Description Details can return: an untouched Save echoes them exactly and a Time/Place-only edit never truncates them', async () => {
    const w = await world()
    const note = `${'n'.repeat(499)}z`
    const description = `${'d'.repeat(3999)}z`
    const start = addDays(todayIn('America/Los_Angeles'), 14)
    const created = await as(w.coach)('events.create', {
      title: 'Camp', audience: 'adults', methods: [], capacity: 10, description, locationName: 'Own location', locationNote: note,
      schedule: { startDate: start, endDate: addDays(start, 2), startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Whole week', priceCents: 0 }], waiverBody: null,
    } as never)
    await as(w.coach)('events.publish', { eventId: created.event.id })
    const optionId = (await as(w.coach)('events.get', { eventId: created.event.id })).options[0].id
    await as(w.maya)('events.register', { eventId: created.event.id, optionId, playerId: w.maya.playerId, photoConsent: true, waiver: null } as never)
    const threadId = (await as(w.coach)('messages.start', { eventId: created.event.id })).threadId
    const shown = await details(w.maya, threadId)
    expect(shown.description).toBe(description)
    expect(shown.place!.note).toBe(note)
    const before = await snapshot()
    expect(await save(w.coach, threadId, { time: shown.time, place: shown.place, description: shown.description, plan: shown.plan })).toEqual({ changed: false })
    expect(await detailRows()).toBe(0)
    expect(await snapshot()).toEqual(before)
    expect(await save(w.coach, threadId, { time: 'Mornings', place: { name: 'Bay Courts', note: shown.place!.note }, description: shown.description, plan: shown.plan })).toEqual({ changed: true })
    expect(await db.query(`SELECT time_text, place_name, length(place_note)::int AS note_length, description FROM chat_group_details`)).toEqual([{ time_text: 'Mornings', place_name: 'Bay Courts', note_length: 500, description: null }])
    expect(await details(w.maya, threadId)).toMatchObject({ time: 'Mornings', place: { name: 'Bay Courts', note }, description })
    expect(await snapshot()).toEqual(before)
    expect((await db.query<{ description: string; locationNote: string }>(`SELECT description, location_note AS "locationNote" FROM events WHERE id = $1`, [created.event.id]))[0]).toEqual({ description, locationNote: note })
    expect(await save(w.coach, threadId, { time: 'Mornings', place: { name: 'Bay Courts', note: shown.place!.note }, description: `${description.slice(0, 3999)}y`, plan: shown.plan })).toEqual({ changed: true })
    expect((await details(w.maya, threadId)).description).toBe(`${description.slice(0, 3999)}y`)
  })

  it('a member sees can.edit false and a stranger cannot read', async () => {
    const w = await world()
    expect((await details(w.maya, w.threadId)).can.edit).toBe(false)
    expect((await details(w.sam, w.threadId)).can).toMatchObject({ edit: false, announce: false, pin: false })
  })
})

describe('messages.updateGroupDetails: stored overrides and derived facts', () => {
  const current = async (w: W) => {
    const d = await details(w.maya, w.threadId)
    return { time: d.time, place: d.place, description: d.description, plan: d.plan }
  }

  it('a Save with exactly the shown values changes nothing and never freezes derived data', async () => {
    const w = await world()
    const shown = await current(w)
    expect(await save(w.coach, w.threadId, { time: shown.time, place: shown.place, description: shown.description, plan: shown.plan })).toEqual({ changed: false })
    expect(await detailRows()).toBe(0)
    await db.query(`UPDATE offerings SET location_name = 'Moved Courts' WHERE id = $1`, [w.series.offering.id])
    expect((await current(w)).place).toMatchObject({ name: 'Moved Courts' })
  })

  it('clears the Description without bringing the published text back, and restoring the published text drops the override', async () => {
    const w = await world()
    const shown = await current(w)
    expect(shown.description).toBe('Drills and points')
    expect(await save(w.coach, w.threadId, { time: shown.time, place: shown.place, description: null, plan: null })).toEqual({ changed: true })
    expect((await current(w)).description).toBeNull()
    expect((await db.query<{ description: string | null }>(`SELECT description FROM chat_group_details`))[0].description).toBe('')
    expect((await db.query<{ description: string }>(`SELECT description FROM offerings WHERE id = $1`, [w.series.offering.id]))[0].description).toBe('Drills and points')
    const stamp = async () => (await db.query<{ at: string }>(`SELECT updated_at::text AS at FROM chat_group_details`))[0].at
    const first = await stamp()
    expect(await save(w.coach, w.threadId, { time: shown.time, place: shown.place, description: null, plan: null })).toEqual({ changed: false })
    expect(await stamp()).toBe(first)
    expect(await save(w.coach, w.threadId, { time: shown.time, place: shown.place, description: 'Drills and points', plan: null })).toEqual({ changed: true })
    expect((await db.query<{ description: string | null }>(`SELECT description FROM chat_group_details`))[0].description).toBeNull()
    expect((await current(w)).description).toBe('Drills and points')
  })

  it('setting a Time or Place equal to the derived value clears that override', async () => {
    const w = await world()
    const derived = await current(w)
    await save(w.coach, w.threadId, { time: 'Custom time', place: { name: 'Custom', note: null }, description: derived.description, plan: null })
    expect(await db.query(`SELECT time_text, place_name, place_note FROM chat_group_details`)).toEqual([{ time_text: 'Custom time', place_name: 'Custom', place_note: null }])
    expect(await save(w.coach, w.threadId, { time: derived.time, place: derived.place, description: derived.description, plan: null })).toEqual({ changed: true })
    expect(await db.query(`SELECT time_text, place_name, place_note FROM chat_group_details`)).toEqual([{ time_text: null, place_name: null, place_note: null }])
    expect(await current(w)).toEqual(derived)
  })

  it('leaves a legacy plan/description row alone and a place note never falls back to the venue note', async () => {
    const w = await world()
    await db.query(`INSERT INTO chat_group_details (conversation_id, plan, description) VALUES ($1, 'Serve first', 'Group notes')`, [w.threadId])
    const shown = await current(w)
    expect(shown).toMatchObject({ plan: 'Serve first', description: 'Group notes' })
    expect(await save(w.coach, w.threadId, { time: shown.time, place: shown.place, description: 'Group notes', plan: 'Serve first, then points' })).toEqual({ changed: true })
    expect(await db.query(`SELECT plan, description, time_text, place_name FROM chat_group_details`)).toEqual([{ plan: 'Serve first, then points', description: 'Group notes', time_text: null, place_name: null }])
    expect(await save(w.coach, w.threadId, { time: shown.time, place: { name: 'Own place', note: null }, description: 'Group notes', plan: 'Serve first, then points' })).toEqual({ changed: true })
    expect((await current(w)).place).toEqual({ name: 'Own place', note: null })
  })

  it('an untouched Save of source text with surrounding whitespace changes nothing and never freezes a trimmed override', async () => {
    const w = await world()
    await db.query(`UPDATE offerings SET description = '  Drills and points  ', location_name = ' Fremont Courts ', location_note = '  Park by gate B  ' WHERE id = $1`, [w.series.offering.id])
    await db.query(`INSERT INTO chat_group_details (conversation_id, plan) VALUES ($1, '  Serve first  ')`, [w.threadId])
    const shown = await current(w)
    expect(shown.description).toBe('  Drills and points  ')
    expect(shown.place).toEqual({ name: ' Fremont Courts ', note: '  Park by gate B  ' })
    expect(shown.plan).toBe('  Serve first  ')
    const before = await snapshot()
    const stored = async () => (await db.query<{ text: string }>(`SELECT row_to_json(d)::text AS text FROM chat_group_details d`))[0].text
    const row = await stored()
    expect(await save(w.coach, w.threadId, { time: shown.time, place: shown.place, description: shown.description, plan: shown.plan })).toEqual({ changed: false })
    expect(await stored()).toBe(row)
    expect(await snapshot()).toEqual(before)
    expect(await save(w.coach, w.threadId, { time: 'Custom time', place: shown.place, description: shown.description, plan: shown.plan })).toEqual({ changed: true })
    expect(await db.query(`SELECT time_text, place_name, place_note, description, plan FROM chat_group_details`)).toEqual([{ time_text: 'Custom time', place_name: null, place_note: null, description: null, plan: '  Serve first  ' }])
  })

  it('an explicit Clear persists across a later published Description change, including over whitespace-only published text, while an already blank field stays a no-op', async () => {
    const w = await world()
    const published = (text: string) => db.query(`UPDATE offerings SET description = $2 WHERE id = $1`, [w.series.offering.id, text])
    const stored = async () => (await db.query<{ description: string | null }>(`SELECT description FROM chat_group_details`))[0]?.description
    const shown = await current(w)
    await save(w.coach, w.threadId, { time: shown.time, place: shown.place, description: null, plan: null })
    expect(await stored()).toBe('')
    await published('Changed published text')
    expect((await current(w)).description).toBeNull()
    await resetDb()
    const v = await world()
    await db.query(`UPDATE offerings SET description = '   ' WHERE id = $1`, [v.series.offering.id])
    const blank = await details(v.maya, v.threadId)
    expect(blank.description).toBe('   ')
    const none = async () => (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM chat_group_details`))[0].n
    expect(await save(v.coach, v.threadId, { time: blank.time, place: blank.place, description: null, plan: null })).toEqual({ changed: false })
    expect(await none()).toBe(0)
    await db.query(`INSERT INTO chat_group_details (conversation_id, description) VALUES ($1, 'Group notes')`, [v.threadId])
    expect(await save(v.coach, v.threadId, { time: blank.time, place: blank.place, description: null, plan: null })).toEqual({ changed: true })
    expect((await db.query<{ description: string | null }>(`SELECT description FROM chat_group_details`))[0].description).toBe('')
    await db.query(`UPDATE offerings SET description = 'Published later' WHERE id = $1`, [v.series.offering.id])
    expect((await details(v.maya, v.threadId)).description).toBeNull()
    expect(await save(v.coach, v.threadId, { time: blank.time, place: blank.place, description: 'Published later', plan: null })).toEqual({ changed: true })
    expect((await db.query<{ description: string | null }>(`SELECT description FROM chat_group_details`))[0].description).toBeNull()
    expect((await details(v.maya, v.threadId)).description).toBe('Published later')
  })

  it('never syncs members: a Save succeeds and refuses without creating, ending or re-joining any member row', async () => {
    const w = await world()
    await db.query(`DELETE FROM conversation_members WHERE conversation_id = $1`, [w.threadId])
    const none = async () => (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM conversation_members WHERE conversation_id = $1`, [w.threadId]))[0].n
    expect(await save(w.coach, w.threadId)).toEqual({ changed: true })
    expect(await none()).toBe(0)
    await expect(save(w.maya, w.threadId, { time: 'Other' })).rejects.toMatchObject({ code: 'not_found' })
    expect(await save(w.coach, w.threadId)).toEqual({ changed: false })
    expect(await none()).toBe(0)
  })

  it('concurrent Saves and Details reads all finish and leave one consistent saved state', async () => {
    const w = await world()
    const outcomes = await Promise.allSettled([
      ...Array.from({ length: 6 }, (_, i) => save(w.coach, w.threadId, { time: `Time ${i}`, plan: `Plan ${i}` })),
      ...Array.from({ length: 6 }, () => details(w.maya, w.threadId)),
    ])
    expect(outcomes.map((o) => o.status)).toEqual(Array(12).fill('fulfilled'))
    const row = (await db.query<{ time: string; plan: string }>(`SELECT time_text AS time, plan FROM chat_group_details`))[0]
    expect(row.time.replace('Time ', '')).toBe(row.plan.replace('Plan ', ''))
  })
})
