import { db } from '@/server/db'
import { beforeEach, describe, expect, it } from 'vitest'
import { daysFromToday, weekdayOf, zonedToUtc } from '@/lib/time'
import { publicAvailability, readAvailability } from '@/server/modules/availability/derive'
import { commands } from '@/server/commands/registry'
import type { ProviderActor } from '@/server/commands/define'
import { resetDb } from '../helpers/db'
import { forceBooking, makeProvider, makeSeries, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

const NY = 'America/New_York'
const LA = 'America/Los_Angeles'
const SECRET = 'SECRET-NOTE-9f3a'

async function coachWith(opts: { coaching?: boolean; hitting?: boolean; privateMinutes?: number | null; hittingMinutes?: number | null; gap?: number; zone?: string } = {}) {
  const coach = await makeProvider('Coach', { coaching: opts.coaching ?? true, hitting: opts.hitting ?? false })
  await db.query(`UPDATE providers SET private_minutes = $2, hitting_minutes = $3, gap_minutes = $4, timezone = $5 WHERE id = $1`,
    [coach.providerId, opts.privateMinutes === undefined ? 60 : opts.privateMinutes, opts.hittingMinutes === undefined ? 45 : opts.hittingMinutes, opts.gap ?? 0, opts.zone ?? LA])
  return coach
}

const setHours = (coach: ProviderActor, hours: { weekday: number; startTime: string; endTime: string; courtId?: string }[]) => as(coach)('hours.set', { hours })
const read = (coach: ProviderActor, from: string, to: string, now: string, role?: 'private' | 'hitting') => readAvailability(db, coach.providerId, { from, to, role }, new Date(now))
const iso = (date: string, time: string, zone: string) => zonedToUtc(date, time, zone).toISOString()

describe('availability.days (read-only, existing weekly hours)', () => {
  it('derives dated fragments after bookings, time off, the gap between lessons and the minimum', async () => {
    const coach = await coachWith({ gap: 15 })
    const date = daysFromToday(2)
    await setHours(coach, [{ weekday: weekdayOf(date), startTime: '08:00', endTime: '13:00' }])
    await makeSeries(coach, { kind: 'private', capacity: 1, title: 'Private', methods: ['cash'], priceCents: 9000, startDate: date, startTime: '10:00', durationMinutes: 60 })
    const r = await as(coach)('availability.days', { from: date, to: date })
    const day = r.days[0]
    expect(r.timezone).toBe(LA)
    expect(day).toMatchObject({ date, state: 'known', unknownBecause: null, past: false })
    expect(day.occurrences).toHaveLength(1)
    expect(day.occurrences[0].collapsed).toBe(false)
    expect(day.occurrences[0].source).toMatchObject({ startsAt: iso(date, '08:00', LA), endsAt: iso(date, '13:00', LA), startTime: '08:00', endTime: '13:00' })
    expect(day.occurrences[0].fragments.map((f) => [f.startsAt, f.endsAt, f.startTime, f.endTime, f.clipped])).toEqual([
      [iso(date, '08:00', LA), iso(date, '09:45', LA), '08:00', '09:45', true],
      [iso(date, '11:15', LA), iso(date, '13:00', LA), '11:15', '13:00', true],
    ])
    expect(r.gapMinutes).toBe(15)
    expect(r.minimum).toMatchObject({ role: 'private', minutes: 60 })
    expect(r.revision).toBe(1)
    expect(r.capabilities.create).toEqual({ allowed: false, blockedBy: ['courts_none_listed'] })
    expect(r.capabilities.edit.allowed).toBe(false)
    expect(r.capabilities.remove.allowed).toBe(false)
  })

  it('drops fragments shorter than the minimum and keeps unclipped spans unclipped', async () => {
    const coach = await coachWith({ privateMinutes: 90 })
    const date = daysFromToday(3)
    await setHours(coach, [{ weekday: weekdayOf(date), startTime: '09:00', endTime: '10:00' }, { weekday: weekdayOf(date), startTime: '13:00', endTime: '15:00' }])
    const day = (await read(coach, date, date, `${daysFromToday(0)}T12:00:00Z`)).days[0]
    expect(day.occurrences.map((o) => [o.source.startTime, o.fragments.length])).toEqual([['09:00', 0], ['13:00', 1]])
    expect(day.occurrences[1].fragments[0]).toMatchObject({ clipped: false, startTime: '13:00', endTime: '15:00' })
  })

  it('never offers past days or the part of today that has passed', async () => {
    const coach = await coachWith({ zone: NY, privateMinutes: 30 })
    await as(coach)('courts.save', { name: 'Acorn Park' })
    await setHours(coach, [{ weekday: 1, startTime: '09:00', endTime: '17:00' }])
    const r = await read(coach, '2026-05-25', '2026-06-01', '2026-06-01T15:00:30Z')
    const [past, today] = [r.days[0], r.days[7]]
    expect(past).toMatchObject({ date: '2026-05-25', past: true, state: 'known', occurrences: [] })
    expect(today.occurrences[0].fragments[0]).toMatchObject({ startsAt: '2026-06-01T15:01:00.000Z', endsAt: '2026-06-01T21:00:00.000Z', startTime: '11:01', endTime: '17:00', clipped: true })
  })

  it('keeps every fragment inside its own provider-local day across both DST changes', async () => {
    const coach = await coachWith({ zone: NY, privateMinutes: 30 })
    await setHours(coach, [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, startTime: '00:00', endTime: '23:59' })))
    for (const [from, to] of [['2026-03-02', '2026-03-15'], ['2026-10-26', '2026-11-08']]) {
      const r = await read(coach, from, to, '2026-02-01T12:00:00Z')
      expect(r.days).toHaveLength(14)
      for (const day of r.days) {
        expect(day.occurrences).toHaveLength(1)
        for (const f of day.occurrences[0].fragments) {
          expect(f.startsAt >= day.startsAt && f.endsAt <= day.endsAt).toBe(true)
          expect(f.startsAt.endsWith('Z') && f.endsAt.endsWith('Z')).toBe(true)
        }
      }
    }
    const hours = (r: Awaited<ReturnType<typeof read>>, date: string) => { const d = r.days.find((x) => x.date === date)!; return (Date.parse(d.endsAt) - Date.parse(d.startsAt)) / 3_600_000 }
    const spring = await read(coach, '2026-03-08', '2026-03-08', '2026-02-01T12:00:00Z')
    const fall = await read(coach, '2026-11-01', '2026-11-01', '2026-02-01T12:00:00Z')
    expect([hours(spring, '2026-03-08'), hours(fall, '2026-11-01')]).toEqual([23, 25])
  })

  it('pins the spring-forward span in real minutes', async () => {
    const coach = await coachWith({ zone: NY, privateMinutes: 30 })
    await setHours(coach, [{ weekday: 0, startTime: '01:00', endTime: '04:00' }])
    const f = (await read(coach, '2026-03-08', '2026-03-08', '2026-02-01T12:00:00Z')).days[0].occurrences[0].fragments[0]
    expect([f.startsAt, f.endsAt, f.startTime, f.endTime, f.startOffset, f.endOffset]).toEqual(['2026-03-08T06:00:00.000Z', '2026-03-08T08:00:00.000Z', '01:00', '04:00', null, null])
  })

  it('pins both folds of the fall-back hour with offsets only where the wall time repeats', async () => {
    const coach = await coachWith({ zone: NY, privateMinutes: 30 })
    await setHours(coach, [{ weekday: 0, startTime: '01:00', endTime: '02:00' }])
    const whole = (await read(coach, '2026-11-01', '2026-11-01', '2026-02-01T12:00:00Z')).days[0].occurrences[0]
    expect(whole.source).toMatchObject({ startsAt: '2026-11-01T05:00:00.000Z', endsAt: '2026-11-01T07:00:00.000Z' })
    expect(whole.fragments[0]).toMatchObject({ startOffset: '-04:00', endOffset: null })

    await setHours(coach, [{ weekday: 0, startTime: '00:30', endTime: '03:00' }])
    await db.query(`INSERT INTO provider_time_off (id, provider_id, starts_at, ends_at, weekly, note) VALUES ('blk_fold', $1, '2026-11-01T05:30:00Z', '2026-11-01T06:15:00Z', false, NULL)`, [coach.providerId])
    const split = (await read(coach, '2026-11-01', '2026-11-01', '2026-02-01T12:00:00Z')).days[0]
    expect(split.occurrences[0].fragments.map((f) => [f.startsAt, f.endsAt, f.startTime, f.endTime, f.startOffset, f.endOffset])).toEqual([
      ['2026-11-01T04:30:00.000Z', '2026-11-01T05:30:00.000Z', '00:30', '01:30', null, '-04:00'],
      ['2026-11-01T06:15:00.000Z', '2026-11-01T08:00:00.000Z', '01:15', '03:00', '-05:00', null],
    ])
    expect(split.busy.map((b) => [b.startsAt, b.endsAt])).toEqual([['2026-11-01T05:30:00.000Z', '2026-11-01T06:15:00.000Z']])
  })

  it('returns an explicit prerequisite, never an empty day, when the context length is missing', async () => {
    const coach = await coachWith({ privateMinutes: null })
    const date = daysFromToday(2)
    await setHours(coach, [{ weekday: weekdayOf(date), startTime: '09:00', endTime: '12:00' }])
    const r = await as(coach)('availability.days', { from: date, to: date })
    expect(r.prerequisite).toEqual({ step: 'offer', reason: 'length_missing', role: 'private' })
    expect(r.days[0]).toMatchObject({ state: 'unknown', unknownBecause: 'length_missing', occurrences: [] })
    expect(r.minimum.minutes).toBeNull()
    expect(r.capabilities.create.blockedBy).toContain('length_missing')
  })

  it('uses the context length for a provider who offers both and never falls back across roles', async () => {
    const coach = await coachWith({ coaching: true, hitting: true, privateMinutes: 60, hittingMinutes: 30 })
    const date = daysFromToday(2)
    await setHours(coach, [{ weekday: weekdayOf(date), startTime: '09:00', endTime: '09:45' }])
    const none = await as(coach)('availability.days', { from: date, to: date })
    expect(none.prerequisite).toEqual({ step: 'offer', reason: 'role_required', role: null })
    expect(none.days[0]).toMatchObject({ state: 'unknown', unknownBecause: 'role_required', occurrences: [] })
    const coaching = await as(coach)('availability.days', { from: date, to: date, role: 'private' })
    expect(coaching.days[0].occurrences[0].fragments).toEqual([])
    expect(coaching.minimum).toMatchObject({ role: 'private', minutes: 60 })
    const hitting = await as(coach)('availability.days', { from: date, to: date, role: 'hitting' })
    expect(hitting.days[0].occurrences[0].fragments).toHaveLength(1)
    expect(hitting.minimum).toMatchObject({ role: 'hitting', minutes: 30 })
    await db.query(`UPDATE providers SET hitting_minutes = NULL WHERE id = $1`, [coach.providerId])
    const missing = await as(coach)('availability.days', { from: date, to: date, role: 'hitting' })
    expect(missing.prerequisite).toEqual({ step: 'offer', reason: 'length_missing', role: 'hitting' })
    expect(missing.days[0].occurrences).toEqual([])
  })

  it('rejects a role the provider does not offer and bad ranges', async () => {
    const coach = await coachWith()
    await expect(as(coach)('availability.days', { from: daysFromToday(0), to: daysFromToday(0), role: 'hitting' })).rejects.toMatchObject({ details: { reason: 'role_not_offered' } })
    await expect(as(coach)('availability.days', { from: daysFromToday(0), to: daysFromToday(60) })).rejects.toMatchObject({ details: { reason: 'range_invalid' } })
    await expect(as(coach)('availability.days', { from: daysFromToday(3), to: daysFromToday(1) })).rejects.toMatchObject({ details: { reason: 'range_invalid' } })
    await expect(as(await makeUser('Maya'))('availability.days', { from: daysFromToday(0), to: daysFromToday(0) })).rejects.toBeDefined()
  })

  it('resolves courts: first listed when unset, explicit by id, none listed is not bookable', async () => {
    const coach = await coachWith()
    const date = daysFromToday(2)
    const other = weekdayOf(daysFromToday(3))
    await setHours(coach, [{ weekday: weekdayOf(date), startTime: '09:00', endTime: '12:00' }])
    const empty = await as(coach)('availability.days', { from: date, to: date })
    expect(empty.courts).toEqual({ state: 'confirmed_empty', orderedBy: 'name', list: [] })
    expect(empty.days[0].occurrences[0].court).toEqual({ intent: 'default', state: 'none_listed', id: null, name: null })
    expect(empty.days[0].occurrences[0].fragments[0].bookable).toBe(false)
    expect(empty.capabilities.create.blockedBy).toContain('courts_none_listed')

    const acorn = await as(coach)('courts.save', { name: 'Acorn Park' })
    const beta = await as(coach)('courts.save', { name: 'Beta Club' })
    await setHours(coach, [{ weekday: weekdayOf(date), startTime: '09:00', endTime: '12:00' }, { weekday: other, startTime: '09:00', endTime: '12:00', courtId: beta.id }])
    const both = await as(coach)('availability.days', { from: date, to: daysFromToday(3) })
    expect(both.courts.list.map((c) => c.name)).toEqual(['Acorn Park', 'Beta Club'])
    expect(both.days[0].occurrences[0].court).toEqual({ intent: 'default', state: 'resolved', id: acorn.id, name: 'Acorn Park' })
    expect(both.days[1].occurrences[0].court).toEqual({ intent: 'explicit', state: 'resolved', id: beta.id, name: 'Beta Club' })
    expect(both.days[0].occurrences[0].fragments[0].bookable).toBe(true)

    await as(coach)('courts.save', { id: acorn.id, name: 'Zulu Park' })
    const renamed = await as(coach)('availability.days', { from: date, to: daysFromToday(3) })
    expect(renamed.courts.list.map((c) => c.name)).toEqual(['Beta Club', 'Zulu Park'])
    expect(renamed.days[0].occurrences[0].court).toMatchObject({ intent: 'default', id: beta.id, name: 'Beta Club' })
    expect(renamed.days[1].occurrences[0].court).toMatchObject({ intent: 'explicit', id: beta.id })
  })

  it('keeps the private note out of every non-detail payload and shows a neutral Busy label', async () => {
    const coach = await coachWith()
    const date = daysFromToday(2)
    await setHours(coach, [{ weekday: weekdayOf(date), startTime: '13:00', endTime: '17:00' }])
    await as(coach)('timeOff.add', { date, startTime: '15:00', endTime: '15:30', weekly: false, note: SECRET })
    await as(coach)('timeOff.add', { date, startTime: '09:00', endTime: '10:00', weekly: true, note: `${SECRET} weekly` })
    const owner = await as(coach)('availability.days', { from: date, to: date })
    expect(owner.days[0].busy).toHaveLength(2)
    expect(owner.days[0].busy.every((b) => b.label === 'Busy')).toBe(true)
    expect(Object.keys(owner.days[0].busy[0]).sort()).toEqual(['endOffset', 'endsAfterDay', 'endsAt', 'id', 'label', 'startOffset', 'startsAt', 'startsBeforeDay', 'weekly'])
    expect(owner.days[0].occurrences[0].fragments.map((f) => [f.startTime, f.endTime])).toEqual([['13:00', '15:00'], ['15:30', '17:00']])
    const calendar = await as(coach)('calendar.days', { from: date, to: date })
    const pub = await publicAvailability(db, coach.providerId, { from: date, to: date })
    for (const payload of [owner, calendar, pub]) expect(JSON.stringify(payload)).not.toContain('SECRET-NOTE')
    expect(calendar.days[0].blocks.map((b) => [b.title, b.hasNote]).sort()).toEqual([['Busy', true], ['Busy', true]])
    expect(calendar.days[0].blocks.every((b) => !('note' in b))).toBe(true)
    const detail = await as(coach)('timeOff.list', {})
    expect(detail.map((b) => b.note).sort()).toEqual([SECRET, `${SECRET} weekly`])
  })

  it('shows a Busy span that straddles midnight on both days with exact bounds', async () => {
    const coach = await coachWith()
    const date = daysFromToday(2)
    const next = daysFromToday(3)
    await db.query(`INSERT INTO provider_time_off (id, provider_id, starts_at, ends_at, weekly, note) VALUES ('blk_straddle', $1, $2, $3, false, NULL)`,
      [coach.providerId, iso(date, '23:00', LA), iso(next, '01:00', LA)])
    const r = await as(coach)('availability.days', { from: date, to: next })
    expect(r.days.map((d) => d.busy.map((b) => [b.startsBeforeDay, b.endsAfterDay]))).toEqual([[[false, true]], [[true, false]]])
    expect(r.days[0].busy[0]).toMatchObject({ startsAt: iso(date, '23:00', LA), endsAt: iso(next, '01:00', LA) })
  })

  it('lists every booked or event span that overlaps the day, including one that started the day before', async () => {
    const coach = await coachWith()
    const date = daysFromToday(2)
    const next = daysFromToday(3)
    const { sessionIds: [id] } = await makeSeries(coach, { kind: 'private', capacity: 1, title: 'Late', methods: ['cash'], priceCents: 9000, startDate: date, startTime: '22:30', durationMinutes: 120 })
    const r = await as(coach)('availability.days', { from: date, to: next })
    expect(r.days.map((d) => d.occupied.map((o) => [o.startsBeforeDay, o.endsAfterDay]))).toEqual([[[false, true]], [[true, false]]])
    expect(r.days[1].occupied[0]).toMatchObject({ startsAt: iso(date, '22:30', LA), endsAt: iso(next, '00:30', LA) })
    const items = (await as(coach)('calendar.days', { from: date, to: next })).days
    expect(items.map((d) => d.items.map((i) => i.id))).toEqual([[`session:${id}`], []])
    for (const d of r.days) for (const o of d.occupied) expect(Date.parse(o.endsAt)).toBeGreaterThan(Date.parse(o.startsAt))
    expect(Object.keys(r.days[0].occupied[0]).sort()).toEqual(['endOffset', 'endsAfterDay', 'endsAt', 'startOffset', 'startsAt', 'startsBeforeDay'])
  })

  it('projects public-safe fragments from the same derivation, unknown when a prerequisite is missing', async () => {
    const coach = await coachWith()
    const date = daysFromToday(2)
    await setHours(coach, [{ weekday: weekdayOf(date), startTime: '09:00', endTime: '12:00' }])
    const none = await publicAvailability(db, coach.providerId, { from: date, to: date })
    expect(none.known).toBe(true)
    expect(none.days[0].fragments).toEqual([])
    await as(coach)('courts.save', { name: 'Acorn Park' })
    const pub = await publicAvailability(db, coach.providerId, { from: date, to: date })
    expect(pub.days[0].fragments).toEqual([{ startsAt: iso(date, '09:00', LA), endsAt: iso(date, '12:00', LA), courtName: 'Acorn Park' }])
    expect(Object.keys(pub).sort()).toEqual(['days', 'known', 'timezone'])
    await db.query(`UPDATE providers SET private_minutes = NULL WHERE id = $1`, [coach.providerId])
    const unknown = await publicAvailability(db, coach.providerId, { from: date, to: date })
    expect(unknown).toMatchObject({ known: false, days: [{ fragments: [] }] })
  })

  it('reports overlapping legacy rules as a typed unknown day instead of dropping or double-drawing them', async () => {
    const coach = await coachWith()
    const date = daysFromToday(2)
    const weekday = weekdayOf(date)
    await db.query(`INSERT INTO provider_hours (provider_id, weekday, start_time, end_time) VALUES ($1, $2, '09:00', '12:00'), ($1, $2, '11:00', '14:00'), ($1, $3, '09:00', '12:00')`, [coach.providerId, weekday, (weekday + 1) % 7])
    const r = await as(coach)('availability.days', { from: date, to: daysFromToday(3) })
    expect(r.days[0]).toMatchObject({ state: 'unknown', unknownBecause: 'rules_overlap', occurrences: [] })
    expect(r.days[1]).toMatchObject({ state: 'known', occurrences: [expect.objectContaining({ key: expect.stringContaining('09:00') })] })
    expect(r.days[0].writable).toBe(false)
    expect(r.days[1].writable).toBe(false)
    expect(r.prerequisite).toBeNull()
  })

  it('keeps a rule that falls entirely inside the spring-forward gap as an occurrence with no fragment', async () => {
    const coach = await coachWith({ zone: NY, privateMinutes: 15 })
    await setHours(coach, [{ weekday: 0, startTime: '02:10', endTime: '02:50' }])
    const o = (await read(coach, '2026-03-08', '2026-03-08', '2026-02-01T12:00:00Z')).days[0].occurrences
    expect(o).toHaveLength(1)
    expect(o[0].collapsed).toBe(true)
    expect(o[0].source.startsAt).toBe(o[0].source.endsAt)
    expect(o[0].fragments).toEqual([])
  })

  it('fails closed with a typed unknown when weekly time off cannot be represented on the spring clock-change day', async () => {
    const coach = await coachWith({ zone: NY, privateMinutes: 30 })
    await setHours(coach, [{ weekday: 0, startTime: '09:00', endTime: '17:00' }])
    await db.query(`INSERT INTO provider_time_off (id, provider_id, starts_at, ends_at, weekly, note) VALUES ('blk_spring', $1, '2026-03-01T06:00:00Z', '2026-03-01T09:00:00Z', true, NULL)`, [coach.providerId])
    const r = await read(coach, '2026-03-01', '2026-03-15', '2026-02-01T12:00:00Z')
    const sundays = r.days.filter((d) => d.weekday === 0)
    expect(sundays.map((d) => [d.date, d.state, d.unknownBecause])).toEqual([['2026-03-01', 'known', null], ['2026-03-08', 'unknown', 'time_off_clock_change'], ['2026-03-15', 'known', null]])
    expect(sundays[1]).toMatchObject({ occurrences: [], busy: [] })
    expect(sundays[0].busy).toHaveLength(1)
    expect(sundays[2].busy.map((b) => [b.startsAt, b.endsAt])).toEqual([['2026-03-15T05:00:00.000Z', '2026-03-15T08:00:00.000Z']])
    expect(sundays[1].writable).toBe(false)
  })

  it('fails closed with a typed unknown when weekly time off cannot be represented on the fall clock-change day', async () => {
    const coach = await coachWith({ zone: NY, privateMinutes: 30 })
    await setHours(coach, [{ weekday: 0, startTime: '09:00', endTime: '17:00' }])
    await db.query(`INSERT INTO provider_time_off (id, provider_id, starts_at, ends_at, weekly, note) VALUES ('blk_fall', $1, '2026-10-25T04:00:00Z', '2026-10-25T07:00:00Z', true, NULL)`, [coach.providerId])
    const r = await read(coach, '2026-10-25', '2026-11-08', '2026-02-01T12:00:00Z')
    const sundays = r.days.filter((d) => d.weekday === 0)
    expect(sundays.map((d) => [d.date, d.state, d.unknownBecause])).toEqual([['2026-10-25', 'known', null], ['2026-11-01', 'unknown', 'time_off_clock_change'], ['2026-11-08', 'known', null]])
    expect(sundays[1]).toMatchObject({ occurrences: [], busy: [] })
  })

  it('keeps weekly time off that does not touch a clock change known, including the week of the change', async () => {
    const coach = await coachWith({ zone: NY, privateMinutes: 30 })
    await setHours(coach, [{ weekday: 0, startTime: '09:00', endTime: '17:00' }])
    await db.query(`INSERT INTO provider_time_off (id, provider_id, starts_at, ends_at, weekly, note) VALUES ('blk_noon', $1, '2026-03-01T17:00:00Z', '2026-03-01T18:00:00Z', true, NULL)`, [coach.providerId])
    const r = await read(coach, '2026-03-01', '2026-03-15', '2026-02-01T12:00:00Z')
    expect(r.days.every((d) => d.state === 'known')).toBe(true)
    expect(r.days.filter((d) => d.weekday === 0).map((d) => d.busy[0].startsAt)).toEqual(['2026-03-01T17:00:00.000Z', '2026-03-08T16:00:00.000Z', '2026-03-15T16:00:00.000Z'])
  })

  it('marks a day unknown when the unfaithful span, widened by the gap on both sides, reaches it, on both clock changes', async () => {
    const week = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, startTime: '00:00', endTime: '23:59' }))
    const states = (r: Awaited<ReturnType<typeof read>>) => r.days.map((d) => [d.date, d.state === 'unknown' ? d.unknownBecause : 'known'])

    const spring = await coachWith({ zone: NY, privateMinutes: 15, gap: 30 })
    await setHours(spring, week)
    await as(spring)('timeOff.add', { date: '2026-03-08', startTime: '00:10', endTime: '03:00', weekly: true, note: SECRET })
    const springRead = await read(spring, '2026-03-12', '2026-03-17', '2026-02-01T12:00:00Z')
    expect(states(springRead)).toEqual([
      ['2026-03-12', 'known'], ['2026-03-13', 'known'], ['2026-03-14', 'time_off_clock_change'],
      ['2026-03-15', 'time_off_clock_change'], ['2026-03-16', 'known'], ['2026-03-17', 'known'],
    ])
    expect(springRead.days[2]).toMatchObject({ occurrences: [], busy: [] })
    expect(JSON.stringify(springRead)).not.toContain('SECRET-NOTE')
    const saturday = (await read(spring, '2026-03-14', '2026-03-14', '2026-02-01T12:00:00Z')).days[0]
    expect(saturday.unknownBecause).toBe('time_off_clock_change')

    await db.query(`UPDATE providers SET gap_minutes = 0 WHERE id = $1`, [spring.providerId])
    const noGap = await read(spring, '2026-03-12', '2026-03-17', '2026-02-01T12:00:00Z')
    expect(states(noGap)).toEqual([
      ['2026-03-12', 'known'], ['2026-03-13', 'known'], ['2026-03-14', 'known'],
      ['2026-03-15', 'time_off_clock_change'], ['2026-03-16', 'known'], ['2026-03-17', 'known'],
    ])
    expect(noGap.days[2].occurrences[0].fragments.map((f) => [f.startTime, f.endTime])).toEqual([['00:00', '23:59']])

    const fall = await coachWith({ zone: NY, privateMinutes: 15, gap: 30 })
    await setHours(fall, week)
    await as(fall)('timeOff.add', { date: '2026-11-01', startTime: '00:10', endTime: '03:00', weekly: true })
    const fallRead = await read(fall, '2026-11-06', '2026-11-09', '2026-02-01T12:00:00Z')
    expect(states(fallRead)).toEqual([
      ['2026-11-06', 'known'], ['2026-11-07', 'time_off_clock_change'], ['2026-11-08', 'time_off_clock_change'], ['2026-11-09', 'known'],
    ])
    await db.query(`UPDATE providers SET gap_minutes = 0 WHERE id = $1`, [fall.providerId])
    const fallNoGap = await read(fall, '2026-11-06', '2026-11-09', '2026-02-01T12:00:00Z')
    expect(states(fallNoGap)).toEqual([
      ['2026-11-06', 'known'], ['2026-11-07', 'known'], ['2026-11-08', 'time_off_clock_change'], ['2026-11-09', 'known'],
    ])
  })

  it('subtracts the provider’s own confirmed bookings as a player, but not ones made for someone else or cancelled', async () => {
    const coach = await coachWith()
    const other = await makeProvider('Other Coach')
    const date = daysFromToday(2)
    await setHours(coach, [{ weekday: weekdayOf(date), startTime: '08:00', endTime: '14:00' }])
    const personal = (await makeSeries(other, { kind: 'private', capacity: 1, title: 'Zed Secret Lesson', methods: ['cash'], priceCents: 9000, startDate: date, startTime: '10:00', durationMinutes: 60 })).sessionIds[0]
    const forKid = (await makeSeries(other, { kind: 'private', capacity: 1, title: 'Kid Lesson', methods: ['cash'], priceCents: 9000, startDate: date, startTime: '12:00', durationMinutes: 60 })).sessionIds[0]
    const attended = (await makeSeries(other, { kind: 'private', capacity: 1, title: 'Attended Lesson', methods: ['cash'], priceCents: 9000, startDate: date, startTime: '09:00', durationMinutes: 30 })).sessionIds[0]
    const cancelled = (await makeSeries(other, { kind: 'private', capacity: 1, title: 'Cancelled Lesson', methods: ['cash'], priceCents: 9000, startDate: date, startTime: '13:00', durationMinutes: 60 })).sessionIds[0]
    const spans = async () => (await as(coach)('availability.days', { from: date, to: date })).days[0].occurrences[0].fragments.map((f) => [f.startTime, f.endTime])
    expect(await spans()).toEqual([['08:00', '14:00']])
    const mine = await forceBooking(personal, coach)
    expect(await spans()).toEqual([['08:00', '10:00'], ['11:00', '14:00']])
    const kid = await as(coach)('family.addJunior', { displayName: 'Kid Chen', birthDate: new Date(Date.now() - 11 * 365.25 * 86_400_000).toISOString().slice(0, 10), gender: 'male', guardianConsent: true, level: { tier: 'green_ball' } })
    await forceBooking(forKid, { ...coach, playerId: kid.id, displayName: 'Kid Chen' })
    expect(await db.query(`SELECT 1 FROM bookings WHERE session_id = $1 AND booked_by_user_id = $2 AND player_id = $3`, [forKid, coach.userId, kid.id])).toHaveLength(1)
    const done = await forceBooking(attended, coach)
    await db.query(`UPDATE bookings SET status = 'attended' WHERE id = $1`, [done])
    const gone = await forceBooking(cancelled, coach)
    await db.query(`UPDATE bookings SET status = 'cancelled' WHERE id = $1`, [gone])
    expect(await spans()).toEqual([['08:00', '10:00'], ['11:00', '14:00']])
    const r = await as(coach)('availability.days', { from: date, to: date })
    expect(r.days[0].occupied.map((o) => [o.startsAt, o.endsAt])).toEqual([[iso(date, '10:00', LA), iso(date, '11:00', LA)]])
    for (const payload of [r, await publicAvailability(db, coach.providerId, { from: date, to: date })]) {
      expect(JSON.stringify(payload)).not.toMatch(/Zed Secret|Kid Lesson|Cancelled Lesson|Attended Lesson|Kid Chen|Other Coach/)
    }
    await db.query(`UPDATE bookings SET status = 'cancelled' WHERE id = $1`, [mine])
    expect(await spans()).toEqual([['08:00', '14:00']])
  })

  it('registers the provider read, the public open-times read, the slot pay quote read and the five write commands, and nothing else', () => {
    expect(Object.keys(commands).filter((n) => n.startsWith('availability.')).sort()).toEqual(['availability.add', 'availability.block', 'availability.days', 'availability.edit', 'availability.open', 'availability.remove', 'availability.setGap', 'availability.slotQuote'])
  })
})
