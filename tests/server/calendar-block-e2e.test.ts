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
import { addAvailability, blockTime, editAvailability, listAvailability, removeAvailability, listTimeOff, addCourt, getCoachDays, listCoaches, listSessions } from '@/api/sdk.gen'
import type { AvailabilityWrite } from '@/api/types.gen'
import { addDays, zonedToUtc } from '@/lib/time'
import { daysFromToday } from '../helpers/days'
import type { ProviderActor } from '../helpers/factories'
import { CalendarGrid } from '@/components/calendar-grid/calendar-grid'
import { outcomeOf, type AddInput, type BlockInput, type EditInput, type RemoveInput, type WriteOutcome, type Writer } from '@/lib/calendar-grid/availability-client'
import { planBlock, settleBlock, type LiveRead } from '@/lib/calendar-grid/controller'
import { blockedMessage, draftForBlock, type BlockDraft } from '@/lib/calendar-grid/form'
import { gridFrom, type GridResult } from '@/lib/calendar-grid/read'
import { dayFrame } from '@/lib/calendar-grid/frame'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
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
const NOTE = 'private-note-xyz'
const iso = (date: string, time: string) => zonedToUtc(date, time, LA).toISOString()

async function coach(opts: { minutes?: number | null } = {}) {
  const c = await makeProvider('Coach')
  await db.query(`UPDATE providers SET private_minutes = $2, timezone = $3 WHERE id = $1`, [c.providerId, opts.minutes === undefined ? 60 : opts.minutes, LA])
  await as(c)(addCourt, { body: { name: 'Acorn Park' } })
  return c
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
  const draftAt = async (date: string, hour: number, patch: Partial<BlockDraft> = {}): Promise<BlockDraft> => {
    const g = await view()
    return { ...draftForBlock(g.days.find((x) => x.date === date)!.model.frame, hour * 60), ...patch }
  }
  const block = async (draft: BlockDraft, nowMs = Date.now()) => {
    const g = await view()
    const day = g.days.find((x) => x.date === draft.date)!
    const plan = planBlock({ draft, frame: day.model.frame, nowMs, revision: read.revision, role: g.meta.role })
    if (plan.kind === 'blocked') return { plan, outcome: null, settled: null }
    const outcome = await writer.block(plan.input)
    const settled = settleBlock({ outcome, read, message: blockedMessage(draft) })
    read = settled.read
    await reconcile()
    return { plan, outcome, settled }
  }
  const busy = (date: string) => read.days.find((d) => d.date === date)!.busy
  return { c, spy, writer, range, dates, get read() { return read }, view, draftAt, block, busy, reconcile }
}

describe('Block this time: the server capability and the day gate', () => {
  it('a provider gets capabilities.block.allowed, a known future day is blockable and a past day is not', async () => {
    const c = await coach()
    const dates = Array.from({ length: 5 }, (_, i) => daysFromToday(-1 + i))
    const ui = await session(c, dates)
    const g = await ui.view()
    expect(g.meta.blockAllowed).toBe(true)
    expect(g.days.map((d) => d.blockable)).toEqual([false, true, true, true, true])
  })

  it('an unknown day (no private-lesson length) is not blockable even though the command works', async () => {
    const c = await coach({ minutes: null })
    const ui = await session(c)
    const grid = gridFrom({ read: ui.read, days: await sourcesFor(c, [D]), dates: [D] })
    expect(grid.ok).toBe(true)
    if (grid.ok) expect([grid.meta.blockAllowed, grid.days[0].blockable]).toEqual([true, false])
  })
})

describe('Block this time: Once, through the real handler', () => {
  it('creates a neutral Busy, advances the revision, and the note exists nowhere in the read, the grid or any accessible name', async () => {
    const c = await coach()
    const ui = await session(c)
    const before = ui.read.revision!
    const { settled, outcome } = await ui.block(await ui.draftAt(D, 9, { note: `  ${NOTE}  ` }))
    expect(outcome).toMatchObject({ ok: true })
    expect(settled).toMatchObject({ mode: null, selection: 'dismiss', toast: 'Blocked. Your page skips it.' })
    expect(ui.read.revision).toBeGreaterThan(before)
    expect(ui.busy(D)).toHaveLength(1)
    expect(ui.busy(D)[0]).toMatchObject({ label: 'Busy', weekly: false })
    expect(JSON.stringify(ui.read)).not.toContain(NOTE)
    expect(JSON.stringify(outcome)).not.toContain(NOTE)
    const g = await ui.view()
    expect(g.days[0].model.busy).toHaveLength(1)
    const html = renderToStaticMarkup(createElement(CalendarGrid, { view: 'day', dates: [D], read: ui.read, sources: await sourcesFor(c, [D]), today: daysFromToday(0), fallback: createElement('p', null, 'LIST'), writer: ui.writer, dayHrefs: { [D]: `/calendar?view=day&date=${D}` } }))
    expect(html).toContain('Busy')
    expect(html).not.toContain(NOTE)
    expect(html).not.toContain('data-slot="' + D + 'T540-600"')
    expect(JSON.stringify(await as(c)(getCoachDays, { query: { from: D, to: D } }))).not.toContain(NOTE)
  })

  it('the note stays in the owner’s own time-off list only', async () => {
    const c = await coach()
    const ui = await session(c)
    await ui.block(await ui.draftAt(D, 9, { note: NOTE }))
    const mine = JSON.stringify(await as(c)(listTimeOff))
    expect(mine).toContain(NOTE)
    const other = await coach()
    expect(JSON.stringify(await as(other)(listTimeOff))).not.toContain(NOTE)
    const otherDays = JSON.stringify(await as(other)(listAvailability, { query: { from: D, to: D } }))
    expect(otherDays).not.toContain(NOTE)
    expect(JSON.stringify(await as(other)(getCoachDays, { query: { from: D, to: D } }))).not.toContain(NOTE)
  })

  it('anonymous and public reads carry neither the note nor the block', async () => {
    const c = await coach()
    await verifySafety(c)
    const ui = await session(c)
    await ui.block(await ui.draftAt(D, 9, { note: NOTE }))
    await expect(as(null)(listAvailability, { query: { from: D, to: D } })).rejects.toBeDefined()
    const find = JSON.stringify([await as(null)(listCoaches, { query: { type: 'any' } }).catch(() => []), await as(null)(listSessions, { query: { type: 'any' } }).catch(() => [])])
    expect(find).not.toContain(NOTE)
    const player = await makeUser('Pat Player')
    expect(JSON.stringify(await as(player)(listCoaches, { query: { type: 'any' } }).catch(() => []))).not.toContain(NOTE)
  })

  it('the second block over the same time is refused as a conflict, never a duplicate, and does not retry by itself', async () => {
    const c = await coach()
    const ui = await session(c)
    await ui.block(await ui.draftAt(D, 9))
    const calls = ui.spy.length
    const again = await ui.block(await ui.draftAt(D, 9))
    expect(again.outcome).toMatchObject({ ok: false, reason: 'overlaps_busy', field: 'end', status: 409 })
    expect(ui.spy.length).toBe(calls + 1)
    expect(ui.busy(D)).toHaveLength(1)
  })
})

describe('Block this time: refusals keep the draft and name the right field', () => {
  it('an overlap with Busy, Available and the provider’s own lesson each lands on End with its safe title and keeps the sheet', async () => {
    const c = await coach()
    await verifySafety(c)
    const ui = await session(c)
    await ui.block(await ui.draftAt(D, 9))
    await ui.writer.add({ revision: ui.read.revision!, role: ui.read.role, date: D, startsAt: iso(D, '13:00'), endsAt: iso(D, '15:00'), recurrence: 'once', court: { mode: 'default' } })
    await makeSeries(c, { title: 'Private lesson', kind: 'private', capacity: 1, priceCents: 0, methods: [], startDate: D, startTime: '17:00', audience: 'all', durationMinutes: 60 })
    await ui.reconcile()
    const cases: [string, number, string][] = [['overlaps_busy', 9, 'Busy'], ['overlaps_available', 13, 'Available'], ['overlaps_booked', 17, 'Private lesson']]
    for (const [reason, hour, title] of cases) {
      const draft = await ui.draftAt(D, hour, { startWall: `${String(hour).padStart(2, '0')}:15`, endWall: `${String(hour + 1).padStart(2, '0')}:15` })
      const { outcome, settled } = await ui.block(draft)
      expect(outcome).toMatchObject({ ok: false, reason, field: 'end', status: 409 })
      expect(settled).toMatchObject({ mode: 'block', selection: 'keep', banner: null, toast: null })
      expect(settled?.issue?.field).toBe('end')
      expect(settled?.issue?.text).toContain(`This overlaps ${title}`)
    }
  })

  it('until too early is refused on the Until field with the r4 sentence, before anything is written', async () => {
    const c = await coach()
    const ui = await session(c)
    const draft = await ui.draftAt(D, 9, { recurrence: 'weekly', until: addDays(D, 3) })
    const direct = await ui.writer.block({ revision: ui.read.revision!, role: ui.read.role, date: D, startsAt: iso(D, '09:00'), endsAt: iso(D, '10:00'), recurrence: 'weekly', until: addDays(D, 3) })
    expect(direct).toMatchObject({ ok: false, reason: 'until_too_early', field: 'until', message: 'Pick a date at least one week after the first block.' })
    expect(ui.busy(D)).toHaveLength(0)
    const viaClient = await ui.block(draft)
    expect(viaClient.plan).toEqual({ kind: 'blocked', issue: { field: 'until', text: 'Pick a date at least one week after the first block.' } })
  })

  it('a stale revision keeps the sheet open with a form message on the refreshed day and only an explicit resubmit succeeds', async () => {
    const c = await coach()
    const ui = await session(c)
    const draft = await ui.draftAt(D, 9)
    await as(c)(addAvailability, { body: { date: D, startsAt: iso(D, '14:00'), endsAt: iso(D, '15:00'), recurrence: 'once', court: { mode: 'default' }, revision: ui.read.revision } })
    const first = await ui.block(draft)
    expect(first.outcome).toMatchObject({ ok: false, reason: 'stale_revision', field: 'none', status: 409 })
    expect(first.settled).toMatchObject({ mode: 'block', selection: 'keep', issue: null })
    expect(first.settled?.banner).toBeTruthy()
    expect(ui.busy(D)).toHaveLength(0)
    const calls = ui.spy.length
    const second = await ui.block(draft)
    expect(second.outcome).toMatchObject({ ok: true })
    expect(ui.spy.length).toBe(calls + 1)
    expect(ui.busy(D)).toHaveLength(1)
  })
})

describe('Block this time: Weekly and the repeated hour', () => {
  it('a weekly block with an until shows Busy on each later week and stops at the until date', async () => {
    const c = await coach()
    const dates = Array.from({ length: 29 }, (_, i) => addDays(D, i))
    const ui = await session(c, dates)
    const { outcome, settled } = await ui.block(await ui.draftAt(D, 10, { recurrence: 'weekly', until: addDays(D, 14) }))
    expect(outcome).toMatchObject({ ok: true })
    expect(settled?.toast).toMatch(/^Every [A-Z][a-z]+day until .+\. Your page skips it\.$/)
    expect([0, 7, 14, 21, 28].map((i) => ui.busy(dates[i]).length)).toEqual([1, 1, 1, 0, 0])
    expect(ui.busy(dates[7])[0]).toMatchObject({ weekly: true, label: 'Busy' })
  })

  it('a once block in the SECOND repeated hour is stored exactly and shown with its own offset, never remapped', async () => {
    const c = await coach()
    const FALL = '2027-11-07'
    const ui = await session(c, [FALL])
    const frame = dayFrame(FALL, LA)
    const draft: BlockDraft = { ...draftForBlock(frame, 150), startWall: '01:30', startPass: 2, endWall: '02:30', endPass: null }
    const { outcome } = await ui.block(draft, Date.parse('2027-10-01T00:00:00Z'))
    expect(outcome).toMatchObject({ ok: true })
    expect(ui.busy(FALL)).toHaveLength(1)
    expect(ui.busy(FALL)[0].startsAt.toISOString()).toBe('2027-11-07T09:30:00.000Z')
    expect(ui.busy(FALL)[0].startOffset).toMatch(/^[+−-]?\d{1,2}:\d{2}$|GMT/)
    const sent = (ui.spy.at(-1)!.wish as { body: { startsAt: string } }).body
    expect(sent.startsAt).toBe('2027-11-07T09:30:00.000Z')
  })
})
