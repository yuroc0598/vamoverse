import { afterEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { applyDays, planRemove, planWrite, seedFromHeld, settleWrite, type LiveRead } from '@/lib/calendar-grid/controller'
import { ApiError } from '@/lib/api'
import { addAvailability, editAvailability, removeAvailability } from '@/api/sdk.gen'
import { messageFor, httpWriter, STALE_REASONS, type WriteOutcome } from '@/lib/calendar-grid/availability-client'

const sentWrites = vi.hoisted(() => [] as { operation: unknown; wish: unknown; key: unknown }[])
const writeAnswers = vi.hoisted(() => ({ queue: [] as (() => Promise<unknown>)[] }))
vi.mock('@/lib/client/actions', async (original) => ({
  ...(await original<typeof import('@/lib/client/actions')>()),
  send: async (operation: unknown, wish: unknown, key?: unknown) => {
    sentWrites.push({ operation, wish, key })
    return writeAnswers.queue.shift()!()
  },
}))
import { candidates, checkDraft, courtChoice, draftForFragment, draftForSlot, instantOf, offsetChoices, resolveWall, resolvedCourtId, type Draft } from '@/lib/calendar-grid/form'
import { mayMoveFocus, targetAfterRemoval } from '@/lib/calendar-grid/focus'
import { dayFrame } from '@/lib/calendar-grid/frame'
import { buildDay } from '@/lib/calendar-grid/model'
import { emptySlots } from '@/lib/calendar-grid/slots'
import { EditorSheet, RemoveSheet, SlotMenu, ViewSheet, type EditorProps } from '@/components/calendar-grid/availability-sheet'

const TZ = 'America/Los_Angeles'
const DAY = '2030-06-12'
const frame = dayFrame(DAY, TZ)
const NOW = Date.parse('2030-06-11T00:00:00Z')

const bounds = (f: ReturnType<typeof dayFrame>) => ({ startsAt: new Date(f.startMs).toISOString(), endsAt: new Date(f.endMs).toISOString() })

describe('wall time, repeated hour and gap handling', () => {
  const fall = dayFrame('2026-11-01', TZ)
  const spring = dayFrame('2026-03-08', TZ)

  it('a repeated wall time has two candidates and needs an explicit choice; both name their real offsets', () => {
    expect(candidates(fall, '01:30')).toEqual([90, 150])
    expect(resolveWall(fall, '01:30', null)).toEqual({ ok: false, reason: 'choose' })
    expect(resolveWall(fall, '01:30', 1)).toMatchObject({ ok: true, min: 90 })
    expect(resolveWall(fall, '01:30', 2)).toMatchObject({ ok: true, min: 150 })
    expect(offsetChoices(fall, '01:30')).toEqual([{ pass: 1, label: 'GMT−7' }, { pass: 2, label: 'GMT−8' }])
    expect(offsetChoices(fall, '09:00')).toEqual([])
    expect(instantOf(fall, 90)).toBe('2026-11-01T08:30:00.000Z')
    expect(instantOf(fall, 150)).toBe('2026-11-01T09:30:00.000Z')
  })

  it('a time inside the spring-forward gap does not exist and is never shifted', () => {
    expect(candidates(spring, '02:30')).toEqual([])
    expect(resolveWall(spring, '02:30', null)).toEqual({ ok: false, reason: 'gap' })
    expect(resolveWall(spring, '25:00', null)).toEqual({ ok: false, reason: 'invalid' })
  })

  it('a slot in the second repeated hour starts with the second pass and a normal end has none', () => {
    const draft = draftForSlot(fall, 120, 60)
    expect(draft).toMatchObject({ startWall: '01:00', startPass: 2, endWall: '02:00', endPass: null, mode: 'make', recurrence: 'once', courtTouched: false })
  })

  it('an explicit repeated-hour choice becomes the exact instant; a missing choice blocks the write', () => {
    const base: Draft = { ...draftForSlot(fall, 120, 60), startWall: '01:30', startPass: null, endWall: '03:00', endPass: null }
    const ctx = { frame: fall, nowMs: Date.parse('2026-10-01T00:00:00Z'), minimumMinutes: 60, courtResolved: true }
    expect(checkDraft(base, ctx)).toEqual({ ok: false, issue: null })
    expect(checkDraft({ ...base, startPass: 2 }, ctx)).toMatchObject({ ok: true, startsAt: '2026-11-01T09:30:00.000Z' })
    expect(checkDraft({ ...base, startPass: 1 }, ctx)).toMatchObject({ ok: true, startsAt: '2026-11-01T08:30:00.000Z' })
  })
})

describe('checkDraft follows the r4 order and copy', () => {
  const draft = draftForSlot(frame, 9 * 60, 60)
  const ctx = { frame, nowMs: NOW, minimumMinutes: 60, courtResolved: true }

  it('accepts a valid span as minute-aligned UTC instants', () => {
    expect(checkDraft(draft, ctx)).toEqual({ ok: true, startMin: 540, endMin: 600, startsAt: '2030-06-12T16:00:00.000Z', endsAt: '2030-06-12T17:00:00.000Z' })
  })

  it('end before start or shorter than the minimum is an end error with the r4 sentence', () => {
    expect(checkDraft({ ...draft, endWall: '09:30' }, ctx)).toEqual({ ok: false, issue: { field: 'end', text: 'Pick at least 60 minutes.' } })
    expect(checkDraft({ ...draft, endWall: '08:00' }, ctx)).toEqual({ ok: false, issue: { field: 'end', text: 'Pick at least 60 minutes.' } })
    expect(checkDraft({ ...draft, endWall: '10:00' }, { ...ctx, minimumMinutes: 90 })).toEqual({ ok: false, issue: { field: 'end', text: 'Pick at least 90 minutes.' } })
  })

  it('a start that has passed is a start error, checked after the length', () => {
    expect(checkDraft(draft, { ...ctx, nowMs: Date.parse('2030-06-12T16:00:00Z') })).toEqual({ ok: false, issue: { field: 'start', text: 'Pick a time that hasn’t passed.' } })
    expect(checkDraft({ ...draft, endWall: '09:15' }, { ...ctx, nowMs: Date.parse('2030-06-12T16:30:00Z') })).toMatchObject({ issue: { field: 'end' } })
  })

  it('an unresolved court or an unresolvable time blocks without inventing copy', () => {
    expect(checkDraft(draft, { ...ctx, courtResolved: false })).toEqual({ ok: false, issue: null })
    expect(checkDraft({ ...draft, startWall: '' }, ctx)).toEqual({ ok: false, issue: null })
  })
})

describe('court intent', () => {
  const courts = [{ id: 'c1', name: 'Ace' }, { id: 'c2', name: 'Zed' }]
  const slot = draftForSlot(frame, 9 * 60, 60)
  const fragment = (court: { intent: 'default' | 'explicit'; id: string | null; state: string }) => ({ startMin: 540, endMin: 660, startsAt: '2030-06-12T16:00:00Z', endsAt: '2030-06-12T18:00:00Z', occurrenceKey: 'k', recurrence: 'weekly' as const, court: { ...court, name: null } as never })

  it('an untouched new block is default intent and resolves to the first listed court', () => {
    expect(courtChoice(slot)).toEqual({ mode: 'default' })
    expect(resolvedCourtId(slot, courts, null)).toBe('c1')
    expect(resolvedCourtId(slot, [], null)).toBeNull()
  })

  it('choosing a court makes it explicit; an untouched edit keeps its own intent and court', () => {
    expect(courtChoice({ ...slot, courtId: 'c2', courtTouched: true })).toEqual({ mode: 'explicit', courtId: 'c2' })
    const keepDefault = draftForFragment(frame, fragment({ intent: 'default', id: 'c1', state: 'resolved' }))
    expect(courtChoice(keepDefault)).toEqual({ mode: 'default' })
    const keepExplicit = draftForFragment(frame, fragment({ intent: 'explicit', id: 'c2', state: 'resolved' }))
    expect(courtChoice(keepExplicit)).toEqual({ mode: 'explicit', courtId: 'c2' })
    expect(resolvedCourtId(keepExplicit, courts, { state: 'resolved', id: 'c2' })).toBe('c2')
  })

  it('an explicit block whose court is gone stays unresolved: nothing defaults, Save needs a real choice', () => {
    const gone = draftForFragment(frame, fragment({ intent: 'explicit', id: null, state: 'unavailable' }))
    expect(courtChoice(gone)).toEqual({ mode: 'default' })
    expect(resolvedCourtId(gone, courts, { state: 'unavailable', id: null })).toBeNull()
    expect(resolvedCourtId({ ...gone, courtId: 'c1', courtTouched: true }, courts, { state: 'unavailable', id: null })).toBe('c1')
    expect(resolvedCourtId({ ...gone, courtId: 'nope', courtTouched: true }, courts, { state: 'unavailable', id: null })).toBeNull()
  })
})

describe('empty slots', () => {
  const model = (over: { items?: never[]; blocks?: never[]; availability?: unknown; date?: string } = {}) => {
    const f = dayFrame(over.date ?? DAY, TZ)
    return buildDay({ date: f.date, timeZone: TZ, bounds: bounds(f), items: over.items ?? [], blocks: over.blocks ?? [], availability: over.availability ?? { state: 'empty' } })
  }
  const full = { fromMin: 0, toMin: 24 * 60 }

  it('offers every future hour of a known or confirmed-empty day and none for unknown, invalid or past days', () => {
    expect(emptySlots(model(), { today: DAY, nowMs: NOW, range: { fromMin: 420, toMin: 600 } }).map((s) => [s.startMin, s.endMin])).toEqual([[420, 480], [480, 540], [540, 600]])
    expect(emptySlots(model({ availability: { state: 'unknown' } }), { today: DAY, nowMs: NOW, range: full })).toEqual([])
    expect(emptySlots(model({ availability: { state: 'nonsense' } }), { today: DAY, nowMs: NOW, range: full })).toEqual([])
    expect(emptySlots(model(), { today: '2030-06-13', nowMs: NOW, range: full })).toEqual([])
  })

  it('drops hours that have started and hours that overlap a booked item, Busy or Available', () => {
    const f = dayFrame(DAY, TZ)
    const at = (h: number) => new Date(f.startMs + h * 3_600_000).toISOString()
    const m = model({
      items: [{ id: 'i1', kind: 'lesson', title: 'Lesson', startsAt: at(9), endsAt: at(10), cancelled: false }] as never,
      blocks: [{ id: 'b1', startsAt: at(11), endsAt: at(12) }] as never,
      availability: { state: 'known', fragments: [{ key: 'f1', startsAt: at(13), endsAt: at(14) }] },
    })
    const starts = emptySlots(m, { today: DAY, nowMs: f.startMs + 8.5 * 3_600_000, range: { fromMin: 480, toMin: 900 } }).map((s) => s.startMin / 60)
    expect(starts).toEqual([9, 10, 12, 14].filter((h) => ![9, 11, 13].includes(h)).concat([]))
    expect(starts).toEqual([10, 12, 14])
  })

  it('a repeated hour gives two distinct slots with distinct keys', () => {
    const f = dayFrame('2030-11-03', TZ)
    const slots = emptySlots(model({ date: '2030-11-03' }), { today: '2030-11-03', nowMs: Date.parse('2030-10-01T00:00:00Z'), range: { fromMin: 60, toMin: 240 } })
    expect(f.lengthMin).toBe(25 * 60)
    expect(slots.map((s) => s.startMin)).toEqual([60, 120, 180])
    expect(new Set(slots.map((s) => s.key)).size).toBe(3)
  })
})

describe('controller: write planning', () => {
  const draft = draftForSlot(frame, 9 * 60, 60)
  const base = { frame, nowMs: NOW, minimumMinutes: 60, courtResolved: true, revision: 7, role: 'private' as const }

  it('plans an add with UTC instants, the revision, the role and the court choice (date-only, no refresh range)', () => {
    expect(planWrite({ ...base, draft: { ...draft, recurrence: 'weekly' } })).toEqual({
      kind: 'add', startsAt: '2030-06-12T16:00:00.000Z',
      input: { revision: 7, role: 'private', date: DAY, startsAt: '2030-06-12T16:00:00.000Z', endsAt: '2030-06-12T17:00:00.000Z', recurrence: 'weekly', court: { mode: 'default' } },
    })
  })

  it('plans an edit bound to the exact selected fragment and occurrence; scope follows the rule and the choice', () => {
    const fragment = { startMin: 540, endMin: 660, startsAt: '2030-06-12T16:00:00Z', endsAt: '2030-06-12T18:00:00Z', occurrenceKey: 'r:1@2030-06-12', recurrence: 'weekly' as const, court: { intent: 'explicit' as const, id: 'c2' } }
    const edit = draftForFragment(frame, fragment)
    const plan = planWrite({ ...base, draft: { ...edit, endWall: '10:30', recurrence: 'once' } })
    expect(plan).toMatchObject({ kind: 'edit', input: { occurrenceRef: 'r:1@2030-06-12', scope: 'once', visible: { startsAt: '2030-06-12T16:00:00Z', endsAt: '2030-06-12T18:00:00Z' }, next: { startsAt: '2030-06-12T16:00:00.000Z', endsAt: '2030-06-12T17:30:00.000Z' }, court: { mode: 'explicit', courtId: 'c2' } } })
    expect(planWrite({ ...base, draft: { ...edit, recurrence: 'weekly' } })).toMatchObject({ input: { scope: 'every_week' } })
    const onceRule = draftForFragment(frame, { ...fragment, recurrence: 'once' })
    expect(planWrite({ ...base, draft: { ...onceRule, recurrence: 'weekly' } })).toMatchObject({ input: { scope: 'once' } })
  })

  it('never plans a write without a revision, with a bad span or without a resolved court', () => {
    expect(planWrite({ ...base, revision: undefined, draft })).toEqual({ kind: 'blocked', issue: null })
    expect(planWrite({ ...base, draft: { ...draft, endWall: '09:10' } })).toEqual({ kind: 'blocked', issue: { field: 'end', text: 'Pick at least 60 minutes.' } })
    expect(planWrite({ ...base, courtResolved: false, draft })).toEqual({ kind: 'blocked', issue: null })
    expect(planWrite({ ...base, draft: { ...draft, mode: 'edit', target: null } })).toEqual({ kind: 'blocked', issue: null })
  })

  it('plans a remove only with a target and a revision, and never sends a fragment id', () => {
    const target = { occurrenceKey: 'r:1@2030-06-12', startsAt: '2030-06-12T16:00:00Z', endsAt: '2030-06-12T18:00:00Z' }
    expect(planRemove({ target, scope: 'every_week', revision: 3, role: null })).toEqual({ revision: 3, role: null, occurrenceRef: 'r:1@2030-06-12', scope: 'every_week', visible: { startsAt: target.startsAt, endsAt: target.endsAt } })
    expect(planRemove({ target: null, scope: 'once', revision: 3, role: null })).toBeNull()
    expect(planRemove({ target, scope: 'once', revision: undefined, role: null })).toBeNull()
  })
})

describe('controller: settling outcomes', () => {
  const read = { revision: 1, asOf: 'a0', days: [{ date: DAY, tag: 'old' }, { date: '2030-06-13', tag: 'keep' }] } as unknown as LiveRead
  const draft = draftForSlot(frame, 9 * 60, 60)
  const edit = { ...draft, mode: 'edit' as const }
  const ok = (over: Partial<Extract<WriteOutcome, { ok: true }>> = {}): WriteOutcome => ({ ok: true, unchanged: false, revision: 2, asOf: new Date('2030-06-12T16:00:00.000Z'), days: [{ date: DAY, tag: 'new' } as never], ...over })
  const no = (reason: string, over: Partial<Extract<WriteOutcome, { ok: false }>> = {}): WriteOutcome => ({ ok: false, reason, field: 'none', message: `server says ${reason}`, status: 409, revision: 5, asOf: new Date('2030-06-12T16:00:00.000Z'), days: [{ date: DAY, tag: 'fresh' } as never], details: {}, ...over })

  it('merges only the returned dates and the new revision into the read', () => {
    const next = applyDays(read, { days: [{ date: DAY, tag: 'new' } as never], revision: 9, asOf: new Date('2030-06-12T16:00:00.000Z') })
    expect((next.days as unknown as { tag: string }[]).map((d) => d.tag)).toEqual(['new', 'keep'])
    expect([next.revision, next.asOf]).toEqual([9, new Date('2030-06-12T16:00:00.000Z')])
    expect(applyDays(read, { days: null, revision: 9, asOf: new Date('2030-06-12T16:00:00.000Z') })).toBe(read)
  })

  it('success closes everything, toasts and refocuses the saved span (add, edit) or restores focus (remove)', () => {
    const added = settleWrite({ outcome: ok(), kind: 'add', draft, mode: 'make', read, savedStartsAt: '2030-06-12T16:00:00.000Z' })
    expect(added).toMatchObject({ mode: null, draft: null, issue: null, banner: null, held: null, selection: 'dismiss', toast: 'Saved.', refocusStartsAt: '2030-06-12T16:00:00.000Z', clearTarget: true })
    expect((added.read.days as unknown as { tag: string }[])[0].tag).toBe('new')
    expect(settleWrite({ outcome: ok({ unchanged: true }), kind: 'edit', draft: edit, mode: 'edit', read, savedStartsAt: 'x' }).toast).toBe('Saved.')
    expect(settleWrite({ outcome: ok(), kind: 'remove', draft: null, mode: 'remove', read, savedStartsAt: null })).toMatchObject({ toast: 'Removed.', refocusStartsAt: null, selection: 'dismiss' })
  })

  it('a field refusal keeps the sheet, the draft and the selection and attaches the message to its field', () => {
    const settled = settleWrite({ outcome: no('overlaps_busy', { field: 'end', status: 409 }), kind: 'add', draft, mode: 'make', read, savedStartsAt: null })
    expect(settled).toMatchObject({ mode: 'make', draft, issue: { field: 'end', text: 'server says overlaps_busy' }, banner: null, held: null, selection: 'keep', toast: null })
    expect((settled.read.days as unknown as { tag: string }[])[0].tag).toBe('fresh')
    expect(settled.read.revision).toBe(5)
    expect(settleWrite({ outcome: no('court_unavailable', { field: 'court' }), kind: 'edit', draft: edit, mode: 'edit', read, savedStartsAt: null }).issue).toEqual({ field: 'court', text: 'server says court_unavailable' })
    expect(settleWrite({ outcome: no('something_new', { field: 'none' }), kind: 'add', draft, mode: 'make', read, savedStartsAt: null }).issue).toEqual({ field: 'none', text: 'server says something_new' })
  })

  it('a stale add keeps the sheet and draft with a form message; the user resubmits explicitly', () => {
    for (const reason of STALE_REASONS) {
      expect(settleWrite({ outcome: no(reason), kind: 'add', draft, mode: 'make', read, savedStartsAt: null })).toMatchObject({ mode: 'make', draft, issue: null, banner: `server says ${reason}`, held: null, selection: 'keep', clearTarget: false })
    }
  })

  it('a stale edit holds the draft and the selection on the refreshed day: no retry, no retarget, an explicit reselect is needed', () => {
    const settled = settleWrite({ outcome: no('stale_fragment'), kind: 'edit', draft: edit, mode: 'edit', read, savedStartsAt: null })
    expect(settled).toMatchObject({ mode: null, draft: null, held: edit, selection: 'hold', banner: 'Your calendar changed. Select the available time again.', clearTarget: true, toast: null })
    expect((settled.read.days as unknown as { tag: string }[])[0].tag).toBe('fresh')
    const reselected = { ...draftForSlot(frame, 12 * 60, 60), mode: 'edit' as const, target: { occurrenceKey: 'k', visible: { startsAt: 'a', endsAt: 'b' }, ruleRecurrence: 'weekly' as const, courtIntent: 'default' as const } }
    const seeded = seedFromHeld(reselected, { ...edit, startWall: '10:15', endWall: '11:45', courtId: 'c2', courtTouched: true, recurrence: 'weekly' })
    expect(seeded).toMatchObject({ startWall: '10:15', endWall: '11:45', courtId: 'c2', courtTouched: true, recurrence: 'weekly', target: reselected.target })
    expect(seedFromHeld(reselected, null)).toBe(reselected)
    expect(seedFromHeld({ ...reselected, target: { ...reselected.target, ruleRecurrence: 'once' } }, { ...edit, recurrence: 'weekly' }).recurrence).toBe('once')
  })

  it('the reselect sentence is used only for a stale revision or fragment on Edit or Remove: Add, a missing target and an unknown day keep their own message', () => {
    const reselect = 'Your calendar changed. Select the available time again.'
    for (const reason of ['stale_revision', 'stale_fragment']) {
      expect(settleWrite({ outcome: no(reason), kind: 'edit', draft: edit, mode: 'edit', read, savedStartsAt: null }).banner).toBe(reselect)
      expect(settleWrite({ outcome: no(reason), kind: 'remove', draft: null, mode: 'remove', read, savedStartsAt: null }).banner).toBe(reselect)
      expect(settleWrite({ outcome: no(reason), kind: 'add', draft, mode: 'make', read, savedStartsAt: null }).banner).toBe(`server says ${reason}`)
    }
    for (const reason of ['target_not_active_on_date', 'day_unknown']) {
      expect(settleWrite({ outcome: no(reason), kind: 'edit', draft: edit, mode: 'edit', read, savedStartsAt: null }).banner).toBe(`server says ${reason}`)
      expect(settleWrite({ outcome: no(reason), kind: 'remove', draft: null, mode: 'remove', read, savedStartsAt: null }).banner).toBe(`server says ${reason}`)
    }
  })

  it('a stale or refused remove shows its message above the refreshed day with the selection held', () => {
    expect(settleWrite({ outcome: no('stale_revision'), kind: 'remove', draft: null, mode: 'remove', read, savedStartsAt: null })).toMatchObject({ mode: null, banner: 'Your calendar changed. Select the available time again.', held: null, selection: 'hold' })
    expect(settleWrite({ outcome: no('overlaps_busy'), kind: 'remove', draft: null, mode: 'remove', read, savedStartsAt: null })).toMatchObject({ banner: 'server says overlaps_busy', selection: 'hold' })
  })
})

describe('write adapter', () => {
  const sent = sentWrites
  const answers = writeAnswers
  afterEach(() => { sent.length = 0; answers.queue.length = 0 })
  const ok = (write: object) => async () => write
  const no = (status: number, code: string, message: string, details: Record<string, unknown> = {}) => async () => { throw new ApiError(message, status, code, details) }
  const common = { revision: 4, role: 'private' as const }

  it('posts each operation with the revision and the role (never a range), omits a null role and never sends a fragment id', async () => {
    answers.queue.push(
      ok({ unchanged: false, revision: 5, asOf: new Date('2030-06-12T16:00:00.000Z'), days: [] }),
      ok({ unchanged: false, revision: 5, asOf: new Date('2030-06-12T16:00:00.000Z'), days: [] }),
      ok({ unchanged: false, revision: 5, asOf: new Date('2030-06-12T16:00:00.000Z'), days: [] }),
    )
    await httpWriter.add({ ...common, date: DAY, startsAt: 's', endsAt: 'e', recurrence: 'once', court: { mode: 'default' } })
    await httpWriter.edit({ ...common, role: null, occurrenceRef: 'r', scope: 'once', visible: { startsAt: 'a', endsAt: 'b' }, next: { startsAt: 'c', endsAt: 'd' }, court: { mode: 'explicit', courtId: 'c1' } })
    await httpWriter.remove({ ...common, occurrenceRef: 'r', scope: 'every_week', visible: { startsAt: 'a', endsAt: 'b' } })
    expect(sent.map((c) => c.operation)).toEqual([addAvailability, editAvailability, removeAvailability])
    expect(sent[0].wish).toEqual({ body: { date: DAY, startsAt: 's', endsAt: 'e', recurrence: 'once', court: { mode: 'default' }, revision: 4, role: 'private' } })
    expect(sent[1].wish).toEqual({ path: { occurrenceRef: 'r' }, body: { scope: 'once', visible: { startsAt: 'a', endsAt: 'b' }, next: { startsAt: 'c', endsAt: 'd' }, court: { mode: 'explicit', courtId: 'c1' }, revision: 4 } })
    expect(sent[2].wish).toEqual({ path: { occurrenceRef: 'r' }, body: { scope: 'every_week', visible: { startsAt: 'a', endsAt: 'b' }, revision: 4, role: 'private' } })
    expect(JSON.stringify(sent)).not.toMatch(/fragmentId/)
  })

  it('maps a success and a refusal with its typed field, and r4 sentences for the minimum and the passed start', async () => {
    answers.queue.push(ok({ unchanged: true, revision: 6, asOf: new Date('2030-06-12T16:00:00.000Z'), days: [{ date: DAY }] }))
    expect(await httpWriter.remove({ ...common, occurrenceRef: 'r', scope: 'once', visible: { startsAt: 'a', endsAt: 'b' } })).toEqual({ ok: true, unchanged: true, revision: 6, asOf: new Date('2030-06-12T16:00:00.000Z'), days: [{ date: DAY }] })
    answers.queue.push(no(400, 'bad_request', 'raw', { reason: 'below_minimum', field: 'end', minutes: 75, revision: 8, asOf: '2030-06-12T16:00:00.000Z', days: [{ date: DAY }] }))
    expect(await httpWriter.add({ ...common, date: DAY, startsAt: 's', endsAt: 'e', recurrence: 'once', court: { mode: 'default' } })).toMatchObject({ ok: false, reason: 'below_minimum', field: 'end', message: 'Pick at least 75 minutes.', status: 400, revision: 8, asOf: new Date('2030-06-12T16:00:00.000Z'), days: [{ date: DAY }] })
    expect(messageFor('start_passed', 'raw', {})).toBe('Pick a time that hasn’t passed.')
    expect(messageFor('overlaps_busy', 'This overlaps Busy at 9:00 AM.', {})).toBe('This overlaps Busy at 9:00 AM.')
  })

  it('treats a gate refusal without days, an unknown field and a network failure as non-success with no days', async () => {
    answers.queue.push(no(400, 'bad_request', 'bad', { reason: 'not_minute_aligned', field: 'weird' }))
    expect(await httpWriter.add({ ...common, date: DAY, startsAt: 's', endsAt: 'e', recurrence: 'once', court: { mode: 'default' } })).toMatchObject({ ok: false, reason: 'not_minute_aligned', field: 'none', days: null, revision: null })
    answers.queue.push(async () => { throw new TypeError('offline') })
    expect(await httpWriter.remove({ ...common, occurrenceRef: 'r', scope: 'once', visible: { startsAt: 'a', endsAt: 'b' } })).toMatchObject({ ok: false, reason: 'network', status: 0, days: null })
  })
})

describe('sheets (static markup)', () => {
  const courts = [{ id: 'c1', name: 'Ace' }, { id: 'c2', name: 'Zed' }]
  const draft = draftForSlot(frame, 9 * 60, 60)
  const props: EditorProps = { draft, frame, dateText: 'Wed, Jun 12', courts, shownCourt: 'c1', issue: null, banner: null, saveDisabled: false, busy: false, onDraft: () => {}, onSubmit: () => {}, onClose: () => {} }
  const html = (over: Partial<EditorProps> = {}) => renderToStaticMarkup(createElement(EditorSheet, { ...props, ...over }))

  it('lists the fields in the shared order: Start, End, Court, Once / Every week, Save, in a labelled modal dialog', () => {
    const m = html()
    const at = (text: string) => m.indexOf(text)
    expect([at('>Start<'), at('>End<'), at('>Court<'), at('>Once<'), at('>Every week<'), at('>Save Wed, Jun 12 only<')].every((n, i, all) => n > -1 && (i === 0 || n > all[i - 1]))).toBe(true)
    expect(m).toContain('role="dialog"')
    expect(m).toContain('aria-modal="true"')
    expect(m).toMatch(/aria-label="Make available"/)
    expect(m).toContain('>Make available<')
    expect(html({ draft: { ...draft, mode: 'edit' } })).toContain('>Edit time<')
  })

  it('shows an inline error beside its own field, linked to it, with the entered values kept', () => {
    const m = html({ draft: { ...draft, startWall: '09:00', endWall: '09:20' }, issue: { field: 'end', text: 'Pick at least 60 minutes.' } })
    expect(m).toContain('Pick at least 60 minutes.')
    expect(m).toMatch(/aria-invalid="true"[^>]*aria-describedby="[^"]*-end-error"|aria-describedby="[^"]*-end-error"[^>]*aria-invalid="true"/)
    expect(m).toContain('value="09:20"')
    expect(m.match(/role="alert"/g)).toHaveLength(1)
    expect(m.indexOf('Pick at least')).toBeGreaterThan(m.indexOf('>End<'))
    expect(m.indexOf('Pick at least')).toBeLessThan(m.indexOf('>Court<'))
    const form = html({ issue: { field: 'none', text: 'Something else.' } })
    expect(form).toContain('Something else.')
    expect(form).not.toMatch(/aria-invalid/)
    expect(html({ issue: null, banner: 'The day changed.' })).toContain('The day changed.')
  })

  it('disables Save without a resolved court, marks it unavailable without disabling it while busy so focus stays on it, and disables the court select without courts', () => {
    expect(html({ saveDisabled: true })).toMatch(/<button type="submit"[^>]*disabled=""/)
    expect(html({ busy: true })).toMatch(/<button type="submit"[^>]*aria-disabled="true"/)
    expect(html({ busy: true })).not.toMatch(/<button type="submit"[^>]* disabled=/)
    expect(html({ shownCourt: null })).toMatch(/<option value="" selected=""><\/option>/)
    expect(html({ courts: [], shownCourt: null })).toMatch(/<select id="[^"]*-court" disabled=""/)
    expect(html()).not.toMatch(/<button type="submit"[^>]* (aria-)?disabled=/)
  })

  it('shows an offset choice only on an ambiguous wall time, and none on ordinary times', () => {
    const fall = dayFrame('2026-11-01', TZ)
    const ambiguous = renderToStaticMarkup(createElement(EditorSheet, { ...props, frame: fall, draft: { ...draft, date: '2026-11-01', startWall: '01:30', startPass: null, endWall: '03:00' } }))
    expect(ambiguous).toContain('GMT−7')
    expect(ambiguous).toContain('GMT−8')
    expect(ambiguous).toMatch(/<select aria-labelledby="[^"]*-start-label" aria-invalid="true"/)
    expect(html()).not.toContain('GMT')
  })

  it('locks Every week for an edit of a one-time block and never offers a conversion', () => {
    const target = { occurrenceKey: 'o:1@2030-06-12', visible: { startsAt: 'a', endsAt: 'b' }, ruleRecurrence: 'once' as const, courtIntent: 'default' as const }
    const m = html({ draft: { ...draft, mode: 'edit', target } })
    expect(m).toMatch(/type="radio"[^>]*disabled=""[^>]*\/>Every week|disabled=""[^>]*type="radio"[^>]*\/>Every week/)
    const weekly = html({ draft: { ...draft, mode: 'edit', recurrence: 'weekly', target: { ...target, ruleRecurrence: 'weekly' } } })
    expect(weekly).not.toMatch(/disabled=""[^>]*\/>Every week/)
  })

  it('renders the Available sheet, the recurring-removal prompt and the anchored menu with the r4 words', () => {
    const view = renderToStaticMarkup(createElement(ViewSheet, { dateText: 'Wed, Jun 12', range: '9–10 AM', weekly: true, onEdit: () => {}, onRemove: () => {}, onClose: () => {} }))
    expect(view).toContain('>Available<')
    expect(view).toContain('Wed, Jun 12 · 9–10 AM')
    expect(view).toContain('Every week')
    expect(view.indexOf('>Edit time<')).toBeLessThan(view.indexOf('>Remove<'))
    expect(renderToStaticMarkup(createElement(ViewSheet, { dateText: 'x', range: 'y', weekly: false, onEdit: () => {}, onRemove: () => {}, onClose: () => {} }))).not.toContain('Every week')
    const prompt = renderToStaticMarkup(createElement(RemoveSheet, { dateText: 'Mon, Nov 30', range: '6–7 PM', onJustThis: () => {}, onEveryWeek: () => {}, onClose: () => {} }))
    expect(prompt).toContain('Remove available time?')
    expect(prompt).toContain('Mon, Nov 30 · 6–7 PM')
    expect(prompt.indexOf('>Just this time<')).toBeLessThan(prompt.indexOf('>Every week, all future dates<'))
    const below = renderToStaticMarkup(createElement(SlotMenu, { below: true, top: 70, onMake: () => {}, onClose: () => {} }))
    const above = renderToStaticMarkup(createElement(SlotMenu, { below: false, top: 4, onMake: () => {}, onClose: () => {} }))
    expect([below.includes('data-placement="below"'), above.includes('data-placement="above"')]).toEqual([true, true])
    expect(below).toContain('role="menu"')
    expect(below).toContain('role="menuitem"')
    expect(below).toContain('>Make available<')
    expect(below).not.toContain('Block this time')
  })
})

describe('focus after a removal', () => {
  const keys = ['2030-06-12T420-480', '2030-06-12T540-600', '2030-06-12T600-660', '2030-06-13T540-600']

  it('goes to the newly freed slot at the removed block start, else the first usable slot that day, else the day itself', () => {
    expect(targetAfterRemoval(keys, '2030-06-12', 540)).toEqual({ kind: 'slot', key: '2030-06-12T540-600' })
    expect(targetAfterRemoval(keys, '2030-06-12', 555)).toEqual({ kind: 'slot', key: '2030-06-12T420-480' })
    expect(targetAfterRemoval(keys, '2030-06-14', 540)).toEqual({ kind: 'day' })
    expect(targetAfterRemoval([], '2030-06-12', 540)).toEqual({ kind: 'day' })
  })

  it('moves focus only when it is on the page body or inside the surface that just closed', () => {
    expect(mayMoveFocus({ activeIsBody: true, activeInsideClosingSurface: false })).toBe(true)
    expect(mayMoveFocus({ activeIsBody: false, activeInsideClosingSurface: true })).toBe(true)
    expect(mayMoveFocus({ activeIsBody: false, activeInsideClosingSurface: false })).toBe(false)
  })
})
