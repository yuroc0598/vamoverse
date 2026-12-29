import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/lib/api'
import type { AppError } from '@/web/errors'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { db } from '../helpers/db'
import { randomUUID } from 'crypto'
import { webSession } from '../helpers/web'
import { webCookieName } from '@/web/cookies'
import { ask } from '@/web/ask'
import { addAvailability, blockTime, editAvailability, listAvailability, removeAvailability, addTimeOff, addCourt, listCourts, removeCourt } from '@/api/sdk.gen'
import type { AvailabilityWrite } from '@/api/types.gen'
import { addDays, zonedToUtc } from '@/lib/time'
import { daysFromToday, nextFallBack } from '../helpers/days'
import type { ProviderActor } from '../helpers/factories'
import { CalendarGrid } from '@/components/calendar-grid/calendar-grid'
import { outcomeOf, type AddInput, type BlockInput, type EditInput, type RemoveInput, type WriteOutcome, type Writer } from '@/lib/calendar-grid/availability-client'
import { planRemove, planWrite, seedFromHeld, settleWrite, type LiveRead, type Settle } from '@/lib/calendar-grid/controller'
import { draftForFragment, draftForSlot, resolvedCourtId, type Draft } from '@/lib/calendar-grid/form'
import { gridFrom, type GridDay, type GridResult, type SourceDay } from '@/lib/calendar-grid/read'
import { emptySlots } from '@/lib/calendar-grid/slots'
import { resetDb } from '../helpers/db'
import { makeProvider } from '../helpers/factories'
import { sourcesFor } from '../helpers/calendar-sources'
import { as } from '../helpers/run'

beforeEach(resetDb)
const request = vi.hoisted(() => ({ headers: new Headers() }))
vi.mock('next/headers', () => ({
  headers: async () => request.headers,
  cookies: async () => {
    const pairs = (request.headers.get('cookie') ?? '').split(';').map((c) => c.trim().split('=')).filter(([k]) => k)
    const jar = new Map(pairs.map(([k, ...v]) => [k, v.join('=')]))
    return { get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined), getAll: () => [...jar].map(([name, value]) => ({ name, value })) }
  },
}))


const LA = 'America/Los_Angeles'
const D = daysFromToday(3)
const FALL = nextFallBack()
const iso = (date: string, time: string) => zonedToUtc(date, time, LA).toISOString()

async function coach(opts: { minutes?: number | null } = {}) {
  const c = await makeProvider('Coach')
  await db.query(`UPDATE providers SET private_minutes = $2, timezone = $3 WHERE id = $1`, [c.providerId, opts.minutes === undefined ? 60 : opts.minutes, LA])
  const court = await as(c)(addCourt, { body: { name: 'Acorn Park' } })
  return { c, court }
}

async function writerFor(c: ProviderActor, spy: { operation: unknown; wish: unknown }[] = []): Promise<Writer> {
  const s = await webSession(c.userId)
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.cookie}` })
  const call = async (operation: Parameters<typeof ask>[0], wish: never): Promise<WriteOutcome> => {
    const keyed = { ...(wish as object), headers: { 'Idempotency-Key': randomUUID() } }
    spy.push({ operation, wish: keyed })
    try {
      return { ok: true, ...((await ask(operation, keyed as never)) as unknown as AvailabilityWrite) }
    } catch (error) {
      const { message, status, code, details } = error as AppError
      return outcomeOf(new ApiError(message, status, code, details as Record<string, unknown>))
    }
  }
  const bodyOf = (input: { role: 'private' | 'hitting' | null; occurrenceRef?: string }) =>
    ({ ...input, role: input.role ?? undefined, occurrenceRef: undefined })
  return {
    read: async (range, role) => ({ ok: true, read: await ask(listAvailability, { query: { from: range.from, to: range.to, ...(role ? { role } : {}) } }) }),
    add: (input: AddInput) => call(addAvailability, { body: bodyOf(input) } as never),
    edit: (input: EditInput) => call(editAvailability, { path: { occurrenceRef: input.occurrenceRef }, body: bodyOf(input) } as never),
    remove: (input: RemoveInput) => call(removeAvailability, { path: { occurrenceRef: input.occurrenceRef }, body: bodyOf(input) } as never),
    block: (input: BlockInput) => call(blockTime, { body: bodyOf(input) } as never),
  }
}

type Ui = Awaited<ReturnType<typeof session>>

async function session(c: ProviderActor, dates: string[] = [D]) {
  const spy: { operation: unknown; wish: unknown }[] = []
  const writer = await writerFor(c, spy)
  const range = { from: dates[0], to: dates[dates.length - 1] }
  let read = ((await writer.read(range, null)) as { read: LiveRead }).read
  const view = async (): Promise<Extract<GridResult, { ok: true }>> => {
    const g = gridFrom({ read, days: await sourcesFor(c, dates), dates })
    if (!g.ok) throw new Error(`grid not usable: ${g.reason} ${g.dates.join(',')}`)
    return g
  }
  const reconcile = async () => { read = ((await writer.read(range, read.role)) as { read: LiveRead }).read }
  const day = async (date: string): Promise<GridDay> => (await view()).days.find((d) => d.date === date)!
  const spans = (date: string) => read.days.find((d) => d.date === date)!.occurrences.flatMap((o) => o.fragments.map((f) => `${f.startTime}-${f.endTime}`))

  const submit = async (draft: Draft, currentCourt: { state: string; id: string | null } | null = null): Promise<{ blocked: ReturnType<typeof planWrite> | null; settled: Settle | null; outcome: WriteOutcome | null }> => {
    const g = await view()
    const d = g.days.find((x) => x.date === draft.date)!
    const shown = resolvedCourtId(draft, g.meta.courts.list, currentCourt)
    const plan = planWrite({ draft, frame: d.model.frame, nowMs: Date.now(), minimumMinutes: g.meta.minimumMinutes, courtResolved: shown !== null, revision: read.revision, role: g.meta.role })
    if (plan.kind === 'blocked') return { blocked: plan, settled: null, outcome: null }
    const outcome = plan.kind === 'add' ? await writer.add(plan.input) : await writer.edit(plan.input)
    const settled = settleWrite({ outcome, kind: plan.kind, draft, mode: draft.mode, read, savedStartsAt: plan.startsAt })
    read = settled.read
    await reconcile()
    return { blocked: null, settled, outcome }
  }

  const slotDraft = async (date: string, hour: number, patch: Partial<Draft> = {}): Promise<Draft> => {
    const g = await view()
    const d = g.days.find((x) => x.date === date)!
    return { ...draftForSlot(d.model.frame, hour * 60, g.meta.minimumMinutes), ...patch }
  }

  const fragmentDraft = async (date: string, index = 0, patch: Partial<Draft> = {}) => {
    const d = await day(date)
    const span = d.model.availability.spans[index]
    const fragment = d.fragments[span.key]
    const draft = { ...draftForFragment(d.model.frame, { startMin: span.startMin, endMin: span.endMin, startsAt: fragment.startsAt, endsAt: fragment.endsAt, occurrenceKey: fragment.occurrenceKey, recurrence: fragment.recurrence, court: fragment.court }), ...patch }
    return { draft, fragment, span, day: d }
  }

  const remove = async (date: string, scope: 'once' | 'every_week', index = 0) => {
    const { fragment } = await fragmentDraft(date, index)
    const input = planRemove({ target: { occurrenceKey: fragment.occurrenceKey, startsAt: fragment.startsAt, endsAt: fragment.endsAt }, scope, revision: read.revision, role: read.role })!
    const outcome = await writer.remove(input)
    const settled = settleWrite({ outcome, kind: 'remove', draft: null, mode: 'remove', read, savedStartsAt: null })
    read = settled.read
    await reconcile()
    return { outcome, settled }
  }

  return { c, spy, writer, range, dates, get read() { return read }, set read(r: LiveRead) { read = r }, view, day, spans, submit, slotDraft, fragmentDraft, remove, reconcile }
}

describe('the real server turns writes on, and the read drives the grid', () => {
  it('reports writes allowed with a numeric revision once the length is set, and blocked without it', async () => {
    const { c } = await coach()
    const ui = await session(c)
    const g = await ui.view()
    expect(g.meta.capabilities.create.allowed && g.meta.capabilities.edit.allowed && g.meta.capabilities.remove.allowed).toBe(true)
    expect(typeof ui.read.revision).toBe('number')
    expect(g.meta.minimumMinutes).toBe(60)
    const none = await coach({ minutes: null })
    const blocked = await session(none.c)
    const grid = gridFrom({ read: blocked.read, days: await sourcesFor(none.c, [D]), dates: [D] })
    expect(grid.ok && grid.meta.capabilities.create.allowed && grid.meta.capabilities.edit.allowed && grid.meta.capabilities.remove.allowed).toBe(false)
    expect(blocked.read.prerequisite).toMatchObject({ step: 'offer', reason: 'length_missing' })
  })

  it('a confirmed empty day offers hourly slots and an unknown day offers none', async () => {
    const { c } = await coach()
    const ui = await session(c)
    const d = await ui.day(D)
    expect(d.model.availability.status).toBe('empty')
    const slots = emptySlots(d.model, { today: daysFromToday(0), nowMs: Date.now(), range: { fromMin: 0, toMin: 24 * 60 } })
    expect(slots.length).toBe(24)
    const none = await coach({ minutes: null })
    const unknown = await (await session(none.c)).day(D).catch(() => null)
    expect(unknown === null || emptySlots(unknown.model, { today: daysFromToday(0), nowMs: Date.now(), range: { fromMin: 0, toMin: 1440 } }).length === 0).toBe(true)
  })
})

describe('make available, end to end', () => {
  it('Once from an empty hour shows an Available block there and stops offering that hour', async () => {
    const { c, court } = await coach()
    const ui = await session(c)
    const draft = await ui.slotDraft(D, 9)
    expect([draft.startWall, draft.endWall]).toEqual(['09:00', '10:00'])
    const r0 = ui.read.revision!
    const { settled } = await ui.submit(draft)
    expect(settled).toMatchObject({ mode: null, selection: 'dismiss', toast: 'Saved.', issue: null })
    expect(ui.read.revision).toBeGreaterThan(r0)
    expect(ui.spans(D)).toEqual(['09:00-10:00'])
    const d = await ui.day(D)
    expect(d.model.availability.status).toBe('known')
    expect(Object.values(d.fragments)[0]).toMatchObject({ recurrence: 'once', court: { intent: 'default', state: 'resolved', id: court!.id } })
    expect(emptySlots(d.model, { today: daysFromToday(0), nowMs: Date.now(), range: { fromMin: 480, toMin: 720 } }).map((s) => s.startMin / 60)).toEqual([8, 10, 11])
    expect(ui.spy.map((s) => s.operation)).toEqual([addAvailability])
    expect(JSON.stringify(ui.spy)).not.toMatch(/fragmentId|"range"/)
  })

  it('Every week repeats on the same weekday; adding from a non-first day of a Week sends the date-only payload and reconciles the whole week', async () => {
    const { c } = await coach()
    const week = Array.from({ length: 7 }, (_, i) => addDays(D, i))
    const ui = await session(c, week)
    const draft = await ui.slotDraft(week[3], 13, { recurrence: 'weekly' })
    const { settled } = await ui.submit(draft)
    expect(settled?.toast).toBe('Saved.')
    expect(ui.spy[0].wish).not.toHaveProperty('range')
    expect(ui.spans(week[3])).toEqual(['13:00-14:00'])
    expect(week.filter((d) => ui.spans(d).length).length).toBe(1)
    const next = Array.from({ length: 7 }, (_, i) => addDays(week[0], 7 + i))
    const later = await session(c, next)
    expect(later.spans(next[3])).toEqual(['13:00-14:00'])
    expect((await later.day(next[3])).fragments[Object.keys((await later.day(next[3])).fragments)[0]].recurrence).toBe('weekly')
  })

  it('an explicit court is stored and shown; the picker choice survives the round trip', async () => {
    const { c } = await coach()
    const other = await as(c)(addCourt, { body: { name: 'Zed Club' } })
    const ui = await session(c)
    const draft = await ui.slotDraft(D, 10, { courtId: other.id, courtTouched: true })
    await ui.submit(draft)
    const d = await ui.day(D)
    expect(Object.values(d.fragments)[0].court).toMatchObject({ intent: 'explicit', state: 'resolved', id: other.id, name: 'Zed Club' })
  })
})

describe('edit and remove, end to end', () => {
  it('Once changes only the selected date of a weekly rule; Every week then changes the series and keeps the skipped date', async () => {
    const { c } = await coach()
    const weeks = [D, addDays(D, 7), addDays(D, 14)]
    const ui = await session(c, Array.from({ length: 15 }, (_, i) => addDays(D, i)))
    await ui.submit(await ui.slotDraft(D, 9, { recurrence: 'weekly' }))
    expect(weeks.map((d) => ui.spans(d))).toEqual([['09:00-10:00'], ['09:00-10:00'], ['09:00-10:00']])
    const second = await ui.fragmentDraft(weeks[1], 0, { endWall: '11:00', recurrence: 'once' })
    const r = await ui.submit(second.draft, second.fragment.court)
    expect(r.settled?.toast).toBe('Saved.')
    expect(ui.spy.at(-1)).toMatchObject({ operation: editAvailability, wish: { path: { occurrenceRef: second.fragment.occurrenceKey }, body: { scope: 'once', visible: { startsAt: second.fragment.startsAt, endsAt: second.fragment.endsAt } } } })
    expect(weeks.map((d) => ui.spans(d))).toEqual([['09:00-10:00'], ['09:00-11:00'], ['09:00-10:00']])
    const third = await ui.fragmentDraft(weeks[2], 0, { startWall: '10:00', endWall: '12:00', recurrence: 'weekly' })
    await ui.submit(third.draft, third.fragment.court)
    expect(ui.spy.at(-1)).toMatchObject({ wish: { body: { scope: 'every_week' } } })
    expect(weeks.map((d) => ui.spans(d))).toEqual([['10:00-12:00'], ['09:00-11:00'], ['10:00-12:00']])
  })

  it('Remove Just this time takes one date; Remove Every week takes the series; a one-time block removes itself', async () => {
    const { c } = await coach()
    const weeks = [D, addDays(D, 7), addDays(D, 14)]
    const ui = await session(c, Array.from({ length: 15 }, (_, i) => addDays(D, i)))
    await ui.submit(await ui.slotDraft(D, 9, { recurrence: 'weekly' }))
    const once = await ui.remove(weeks[1], 'once')
    expect(once.settled).toMatchObject({ toast: 'Removed.', selection: 'dismiss' })
    expect(weeks.map((d) => ui.spans(d))).toEqual([['09:00-10:00'], [], ['09:00-10:00']])
    await ui.remove(weeks[0], 'every_week')
    expect(weeks.map((d) => ui.spans(d))).toEqual([[], [], []])
    await ui.submit(await ui.slotDraft(D, 15))
    expect(ui.spans(D)).toEqual(['15:00-16:00'])
    await ui.remove(D, 'once')
    expect(ui.spans(D)).toEqual([])
    expect(ui.spy.filter((s) => s.operation === removeAvailability).every((s) => !JSON.stringify(s).includes('fragmentId'))).toBe(true)
  })
})

describe('inline refusals keep the form, the selection and the data', () => {
  it('an overlap with another Available block is an end-field error with the server wording; nothing changes', async () => {
    const { c } = await coach()
    const ui = await session(c)
    await ui.submit(await ui.slotDraft(D, 9, { endWall: '12:00' }))
    const before = ui.read.revision
    const draft = await ui.slotDraft(D, 11, { startWall: '11:00', endWall: '13:00' })
    const { settled, outcome } = await ui.submit(draft)
    expect(outcome).toMatchObject({ ok: false, reason: 'overlaps_available', field: 'end', status: 409 })
    expect(settled).toMatchObject({ mode: 'make', draft, selection: 'keep', toast: null, banner: null })
    expect(settled?.issue?.field).toBe('end')
    expect(settled?.issue?.text).toMatch(/^This overlaps Available at /)
    expect(ui.read.revision).toBe(before)
    expect(ui.spans(D)).toEqual(['09:00-12:00'])
  })

  it('a span under the minimum is blocked on the client with the r4 sentence, and the server refuses the same span as an end error', async () => {
    const { c } = await coach()
    const ui = await session(c)
    const short = await ui.slotDraft(D, 9, { endWall: '09:30' })
    const blocked = await ui.submit(short)
    expect(blocked.blocked).toEqual({ kind: 'blocked', issue: { field: 'end', text: 'Pick at least 60 minutes.' } })
    expect(ui.spy).toHaveLength(0)
    const outcome = await ui.writer.add({ revision: ui.read.revision!, role: ui.read.role, date: D, startsAt: iso(D, '09:00'), endsAt: iso(D, '09:30'), recurrence: 'once', court: { mode: 'default' } })
    expect(outcome).toMatchObject({ ok: false, reason: 'below_minimum', field: 'end', message: 'Pick at least 60 minutes.' })
  })

  it('a stale revision on add keeps the sheet and values and refreshes the day; the explicit resubmit then succeeds', async () => {
    const { c } = await coach()
    const ui = await session(c)
    const draft = await ui.slotDraft(D, 9)
    const stale = ui.read.revision!
    await as(c)(addAvailability, { body: { date: D, startsAt: iso(D, '14:00'), endsAt: iso(D, '15:00'), recurrence: 'once', court: { mode: 'default' }, revision: stale } })
    const first = await ui.submit(draft)
    expect(first.outcome).toMatchObject({ ok: false, reason: 'stale_revision', field: 'none', status: 409 })
    expect(first.settled).toMatchObject({ mode: 'make', draft, issue: null, selection: 'keep' })
    expect(first.settled?.banner).toBeTruthy()
    expect(ui.read.revision).toBeGreaterThan(stale)
    expect(ui.spans(D)).toEqual(['14:00-15:00'])
    const again = await ui.submit(draft)
    expect(again.settled?.toast).toBe('Saved.')
    expect(ui.spans(D)).toEqual(['09:00-10:00', '14:00-15:00'])
  })

  it('a stale fragment on edit holds the draft and selection on the refreshed day; reselecting carries the entered values, and the explicit resubmit succeeds', async () => {
    const { c } = await coach()
    const ui = await session(c)
    await ui.submit(await ui.slotDraft(D, 9, { endWall: '13:00' }))
    const target = await ui.fragmentDraft(D, 0, { startWall: '09:30', endWall: '12:00' })
    await as(c)(addTimeOff, { body: { date: D, startTime: '12:00', endTime: '13:00', weekly: false } })
    const first = await ui.submit(target.draft, target.fragment.court)
    expect(first.outcome).toMatchObject({ ok: false, reason: 'stale_fragment', status: 409 })
    expect(first.settled).toMatchObject({ mode: null, draft: null, held: target.draft, selection: 'hold', clearTarget: true })
    expect(first.settled?.banner).toBe('Your calendar changed. Select the available time again.')
    expect(ui.spans(D)).toEqual(['09:00-12:00'])
    const reselected = await ui.fragmentDraft(D, 0)
    const seeded = seedFromHeld(reselected.draft, first.settled!.held)
    expect([seeded.startWall, seeded.endWall]).toEqual(['09:30', '12:00'])
    const second = await ui.submit(seeded, reselected.fragment.court)
    expect(second.settled?.toast).toBe('Saved.')
    expect(ui.spans(D)).toEqual(['09:30-12:00'])
  })

  it('a deleted explicit court stays unresolved: no write is planned until a court is chosen, and nothing silently defaults', async () => {
    const { c } = await coach()
    const other = await as(c)(addCourt, { body: { name: 'Zed Club' } })
    const ui = await session(c)
    await ui.submit(await ui.slotDraft(D, 9, { courtId: other.id, courtTouched: true }))
    await as(c)(removeCourt, { path: { courtId: other.id } })
    await ui.reconcile()
    const target = await ui.fragmentDraft(D, 0, { endWall: '11:00' })
    expect(target.fragment.court).toMatchObject({ intent: 'explicit', state: 'unavailable', id: null })
    const blocked = await ui.submit(target.draft, target.fragment.court)
    expect(blocked.blocked).toEqual({ kind: 'blocked', issue: null })
    const chosen = (await as(c)(listCourts, { query: {} })).items.at(0)!
    const fixed = await ui.submit({ ...target.draft, courtId: chosen.id, courtTouched: true }, target.fragment.court)
    expect(fixed.settled?.toast).toBe('Saved.')
    expect((await ui.day(D)).fragments[Object.keys((await ui.day(D)).fragments)[0]].court).toMatchObject({ intent: 'explicit', state: 'resolved', id: chosen.id })
  })
})

describe('repeated hour on the real server', () => {
  it('a span that crosses both folds is accepted, and the second-fold start is refused on the start field with nothing remapped', async () => {
    const { c } = await coach()
    const ui = await session(c, [FALL])
    const ok = await ui.submit(await ui.slotDraft(FALL, 0, { startWall: '00:30', endWall: '03:00' }))
    expect(ok.outcome).toMatchObject({ ok: true })
    expect(ui.spans(FALL)).toEqual(['00:30-03:00'])
    const day = await ui.day(FALL)
    expect(day.model.frame.lengthMin).toBe(25 * 60)
    const other = await coach()
    const second = await session(other.c, [FALL])
    const refused = await second.submit(await second.slotDraft(FALL, 0, { startWall: '01:30', startPass: 2, endWall: '04:00', endPass: null }))
    expect(refused.outcome).toMatchObject({ ok: false, field: 'start' })
    expect(['fold_unrepresentable', 'boundary_outside_day']).toContain((refused.outcome as { reason: string }).reason)
    expect(refused.settled).toMatchObject({ mode: 'make', selection: 'keep' })
    expect(second.spans(FALL)).toEqual([])
  })
})

describe('the mounted grid, rendered from the real read', () => {
  const props = (ui: Ui, sources: SourceDay[], view: 'day' | 'week') => ({
    view, dates: ui.dates, read: ui.read, sources, today: daysFromToday(0), fallback: createElement('p', { id: 'list' }, 'LIST'), writer: ui.writer, dayHrefs: Object.fromEntries(ui.dates.map((d) => [d, `/calendar?view=day&date=${d}`])),
  })

  it('Day shows hourly slots with one tab stop, the Available block as a button with its name, and never the Busy note', async () => {
    const { c } = await coach()
    await as(c)(addTimeOff, { body: { date: D, startTime: '15:00', endTime: '16:00', weekly: false, note: 'Dentist-secret' } })
    const ui = await session(c)
    await ui.submit(await ui.slotDraft(D, 9))
    const html = renderToStaticMarkup(createElement(CalendarGrid, props(ui, await sourcesFor(c, [D]), 'day')))
    expect(html).not.toContain('LIST')
    expect(html).not.toContain('Dentist-secret')
    expect(html).toContain('>Busy<')
    expect(html.match(/data-slot="/g)!.length).toBeGreaterThan(5)
    expect(html.match(/data-slot="[^"]*"[^>]*tabindex="0"|tabindex="0"[^>]*data-slot="/g)).toHaveLength(1)
    expect(html).toMatch(/aria-label="[^"]*at [^"]*: set availability"/)
    expect(html).not.toMatch(/block time|Block this time/i)
    expect(html).toMatch(/data-span-date="[^"]+" data-span-starts-at="[^"]+"[^>]*aria-label="Available · /)
    expect(html).not.toMatch(/data-slot="[^"]*T540-600"/)
  })

  it('Week scrolls sideways with a fixed gutter and one readable column per day, and a clock-change day links to its Day view', async () => {
    const { c } = await coach()
    const start = addDays(FALL, -4)
    const week = Array.from({ length: 7 }, (_, i) => addDays(start, i))
    const ui = await session(c, week)
    const html = renderToStaticMarkup(createElement(CalendarGrid, props(ui, await sourcesFor(c, week), 'week')))
    expect(html).toContain('data-week')
    expect(html).toContain('overflow-x-auto')
    expect(html).toContain('sticky left-0')
    expect((html.match(/<section /g) ?? []).length).toBe(7)
    expect(html.match(/<section class="min-w-0 flex-1 basis-0/g)).toHaveLength(7)
    expect(html).toContain(`/calendar?view=day&amp;date=${FALL}`)
    const plain = Array.from({ length: 7 }, (_, i) => addDays(D, i))
    const ui2 = await session(c, plain)
    const html2 = renderToStaticMarkup(createElement(CalendarGrid, props(ui2, await sourcesFor(c, plain), 'week')))
    expect(html2).not.toContain('data-day-fallback')
    expect(html2.match(/<a [^>]*data-date="\d{4}-\d{2}-\d{2}"/g)).toHaveLength(7)
    expect(html2.match(/<small[^>]*>(Sun|Mon|Tue|Wed|Thu|Fri|Sat)<\/small>/g)).toHaveLength(7)
    expect(html2).toMatch(/>\d{1,2}[ap]<\/div>/)
    expect(html2).not.toMatch(/>\d{1,2} [AP]M<\/div>/)
    expect(html2.match(/data-day="/g)).toHaveLength(7)
    const lesson = { id: 'wk_lesson', kind: 'lesson' as const, title: 'Week lesson', startsAt: iso(D, '10:00'), endsAt: iso(D, '11:00'), cancelled: false, statusLabel: null, href: '/sessions/ses_week' }
    const withLesson = (await sourcesFor(c, plain)).map((day) => (day.date === D ? { ...day, items: [...day.items, lesson] } : day))
    const html3 = renderToStaticMarkup(createElement(CalendarGrid, props(ui2, withLesson, 'week')))
    expect(html3).toContain(`href="/sessions/ses_week?from=%2Fcalendar%3Fview%3Dweek%26date%3D${plain[0]}"`)
    expect(html3).not.toMatch(/href="\/sessions\/[^"?]+"/)
  })

  it('falls back to the supplied list when the read does not fit the days (mismatched range)', async () => {
    const { c } = await coach()
    const ui = await session(c)
    const html = renderToStaticMarkup(createElement(CalendarGrid, { ...props(ui, await sourcesFor(c, [D]), 'day'), dates: [addDays(D, 1)] }))
    expect(html).toContain('id="list"')
    expect(html).not.toContain('data-slot')
  })
})
