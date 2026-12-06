import { readFileSync } from 'fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createSession } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { db } from '@/server/db'
import { daysFromToday, weekdayOf, zonedToUtc, addDays } from '@/lib/time'
import type { ProviderActor } from '@/server/commands/define'
import { CALENDAR_DRAFT_COPY as COPY } from '@/lib/calendar-grid/copy'
import { draftForSlot } from '@/lib/calendar-grid/form'
import { dayFrame } from '@/lib/calendar-grid/frame'
import { gridPermissions } from '@/lib/calendar-grid/permissions'
import { gridFrom, writesEnabled, type SourceDay } from '@/lib/calendar-grid/read'
import type { LiveRead } from '@/lib/calendar-grid/controller'
import type { Writer } from '@/lib/calendar-grid/availability-client'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { sourcesFor } from '../helpers/calendar-sources'
import { as } from '../helpers/run'

const request = vi.hoisted(() => ({ headers: new Headers() }))
vi.mock('next/headers', () => ({
  headers: async () => request.headers,
  cookies: async () => {
    const pairs = (request.headers.get('cookie') ?? '').split(';').map((c) => c.trim().split('=')).filter(([k]) => k)
    const jar = new Map(pairs.map(([k, ...v]) => [k, v.join('=')]))
    return { get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined), getAll: () => [...jar].map(([name, value]) => ({ name, value })) }
  },
}))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  notFound: () => { throw Object.assign(new Error('NEXT_NOT_FOUND'), { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' }) },
  redirect: (to: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { digest: `NEXT_REDIRECT;replace;${to};307;`, target: to }) },
}))
vi.mock('next/server', async (load) => ({ ...(await load<typeof import('next/server')>()), after: () => undefined }))

const { default: CalendarPage } = await import('@/app/(app)/calendar/page')
const { CalendarGrid } = await import('@/components/calendar-grid/calendar-grid')
const { EditorSheet } = await import('@/components/calendar-grid/availability-sheet')

beforeEach(resetDb)

const LA = 'America/Los_Angeles'
const D = daysFromToday(3)
const iso = (date: string, time: string) => zonedToUtc(date, time, LA).toISOString()
type Node = ReactElement<Record<string, unknown>>

async function coachWith(opts: { coaching?: boolean; hitting?: boolean; privateMinutes?: number | null; hittingMinutes?: number | null; court?: boolean } = {}) {
  const c = await makeProvider('Coach', { coaching: opts.coaching ?? true, hitting: opts.hitting ?? false })
  await db.query(`UPDATE providers SET private_minutes = $2, hitting_minutes = $3, timezone = $4 WHERE id = $1`,
    [c.providerId, opts.privateMinutes === undefined ? 60 : opts.privateMinutes, opts.hittingMinutes === undefined ? 45 : opts.hittingMinutes, LA])
  await verifySafety(c)
  const court = opts.court ? await as(c)('courts.save', { name: 'Acorn Park' }) : null
  return { c, court }
}

const hours = (c: ProviderActor, rows: { weekday: number; startTime: string; endTime: string; courtId?: string }[]) => as(c)('hours.set', { hours: rows })
const readOf = async (c: ProviderActor, dates: string[], role?: 'private' | 'hitting'): Promise<LiveRead> =>
  (await as(c)('availability.days', { from: dates[0], to: dates[dates.length - 1], ...(role ? { role } : {}) })) as unknown as LiveRead

function spyWriter(): { writer: Writer; calls: string[] } {
  const calls: string[] = []
  const never = (name: string) => async () => { calls.push(name); throw new Error(`unexpected ${name}`) }
  return { calls, writer: { read: never('read'), add: never('add'), edit: never('edit'), remove: never('remove'), block: never('block') } as unknown as Writer }
}

async function html(c: ProviderActor, dates: string[], view: 'day' | 'week', role?: 'private' | 'hitting'): Promise<{ markup: string; spy: ReturnType<typeof spyWriter>; read: LiveRead }> {
  const read = await readOf(c, dates, role)
  const spy = spyWriter()
  const markup = renderToStaticMarkup(createElement(CalendarGrid, {
    view, dates, read, sources: await sourcesFor(c, dates), today: daysFromToday(0), fallback: createElement('p', { id: 'list' }, 'LIST'), writer: spy.writer,
    dayHrefs: Object.fromEntries(dates.map((d) => [d, `/calendar?view=day&date=${d}`])),
  }))
  return { markup, spy, read }
}

const metaOf = (read: LiveRead, dates: string[], sources: SourceDay[] = dates.map((date) => ({ date, title: date, isToday: false, items: [] }))) => {
  const g = gridFrom({ read, days: sources, dates })
  if (!g.ok) throw new Error(`grid not usable: ${g.reason}`)
  return g.meta
}

describe('the real server read for a coach with hours and no court', () => {
  it('keeps the day known with real Available fragments that are not bookable, blocks only on the court, and leaves Block allowed', async () => {
    const { c } = await coachWith()
    await hours(c, [{ weekday: weekdayOf(D), startTime: '09:00', endTime: '12:00' }])
    const r = await readOf(c, [D])
    expect(r.courts).toEqual({ state: 'confirmed_empty', orderedBy: 'name', list: [] })
    expect(r.prerequisite).toBeNull()
    for (const key of ['create', 'edit', 'remove'] as const) expect(r.capabilities[key]).toEqual({ allowed: false, blockedBy: ['courts_none_listed'] })
    expect(r.capabilities.block).toEqual({ allowed: true, blockedBy: [] })
    const day = r.days[0] as unknown as { state: string; writable: boolean; blockable: boolean; occurrences: { court: unknown; fragments: { bookable: boolean; startsAt: string }[] }[] }
    expect(day).toMatchObject({ state: 'known', writable: false, blockable: true })
    expect(day.occurrences[0].court).toEqual({ intent: 'default', state: 'none_listed', id: null, name: null })
    expect(day.occurrences[0].fragments.map((f) => [f.startsAt, f.bookable])).toEqual([[iso(D, '09:00'), false]])
    const meta = metaOf(r, [D])
    expect(writesEnabled(meta)).toBe(false)
    expect(gridPermissions(meta)).toMatchObject({ mode: 'courtless', mountable: true, make: true, save: false, editSpans: false, block: true, prompt: true })
  })

  it('a paid hitter without a court is courtless in the same way', async () => {
    const { c } = await coachWith({ coaching: false, hitting: true })
    await hours(c, [{ weekday: weekdayOf(D), startTime: '09:00', endTime: '12:00' }])
    const r = await readOf(c, [D])
    expect(r.role).toBe('hitting')
    expect(gridPermissions(metaOf(r, [D])).mode).toBe('courtless')
  })

  it('the other prerequisites keep their own gate: no length (mixed), no role, a court on the list', async () => {
    const mixed = await coachWith({ privateMinutes: null })
    await hours(mixed.c, [{ weekday: weekdayOf(D), startTime: '09:00', endTime: '12:00' }])
    const m = await readOf(mixed.c, [D])
    expect(m.capabilities.create.blockedBy).toEqual(['length_missing', 'courts_none_listed'])
    expect(m.days[0]).toMatchObject({ state: 'unknown', unknownBecause: 'length_missing', occurrences: [] })
    expect(gridPermissions(metaOf(m, [D])).mode).toBe('read_only')

    const both = await coachWith({ coaching: true, hitting: true })
    const r = await readOf(both.c, [D])
    expect(r.capabilities.create.blockedBy).toEqual(['role_required', 'courts_none_listed'])
    expect(r.days[0]).toMatchObject({ state: 'unknown', unknownBecause: 'role_required' })
    expect(gridPermissions(metaOf(r, [D])).mode).toBe('read_only')

    const withCourt = await coachWith({ court: true, privateMinutes: null })
    expect((await readOf(withCourt.c, [D])).capabilities.create.blockedBy).toEqual(['length_missing'])
  })

  it('a rule whose explicit court is gone, with another court listed, stays the full grid and is not courtless', async () => {
    const { c } = await coachWith({ court: true })
    const beta = await as(c)('courts.save', { name: 'Beta Club' })
    await hours(c, [{ weekday: weekdayOf(D), startTime: '09:00', endTime: '12:00', courtId: beta.id }])
    await as(c)('courts.delete', { courtId: beta.id })
    const r = await readOf(c, [D])
    const day = r.days[0] as unknown as { occurrences: { court: { state: string } }[] }
    expect(day.occurrences[0].court.state).toBe('unavailable')
    expect(r.capabilities.create).toEqual({ allowed: true, blockedBy: [] })
    expect(gridPermissions(metaOf(r, [D])).mode).toBe('full')
  })

  it('a past day carries no fragments and offers no slots even in the courtless grid', async () => {
    const { c } = await coachWith()
    const past = addDays(daysFromToday(0), -2)
    await hours(c, [{ weekday: weekdayOf(past), startTime: '09:00', endTime: '12:00' }])
    const r = await readOf(c, [past])
    expect(r.days[0]).toMatchObject({ past: true, occurrences: [] })
    const { markup } = await html(c, [past], 'day')
    expect(markup).not.toContain('LIST')
    expect(markup).not.toContain('data-slot=')
    expect(markup).not.toContain('>Available<')
  })
})

describe('the courtless grid as rendered from that read', () => {
  async function world() {
    const w = await coachWith()
    await hours(w.c, [{ weekday: weekdayOf(D), startTime: '09:00', endTime: '12:00' }])
    const student = await makeUser('Sam Student')
    const series = await makeSeries(w.c, { title: 'Booked lesson', audience: 'all', capacity: 1, startDate: D, startTime: '14:00', repeatWeekdays: null })
    await as(student)('bookings.create', { sessionId: series.sessionIds[0] })
    await as(w.c)('timeOff.add', { date: D, startTime: '16:00', endTime: '17:00', weekly: false, note: 'Dentist-secret' } as never)
    return w
  }

  it('draws the real booking, Busy and Available, keeps the slot buttons, and never the list', async () => {
    const { c } = await world()
    const { markup, spy } = await html(c, [D], 'day')
    expect(markup).not.toContain('LIST')
    expect(markup).toContain('Booked lesson')
    expect(markup).toContain('>Busy<')
    expect(markup).not.toContain('Dentist-secret')
    expect(markup).toContain('>Available<')
    expect(markup.match(/data-available-key=/g)).toHaveLength(1)
    expect(markup.match(/data-slot="/g)!.length).toBeGreaterThan(3)
    expect(markup).toMatch(/aria-label="[^"]*at [^"]*: set availability"/)
    expect(spy.calls).toEqual([])
  })

  it('the Available block is real but never a button: Edit and Remove are not offered', async () => {
    const { c } = await world()
    const day = await html(c, [D], 'day')
    expect(day.markup).not.toContain('data-span-date=')
    const week = await html(c, [D, ...Array.from({ length: 6 }, (_, i) => addDays(D, i + 1))], 'week')
    expect(week.markup).not.toContain('data-span-date=')
    expect(week.markup).toContain('>Available<')
  })

  it('the with-court twin is unchanged: the Available block is a button and the grid is the full one', async () => {
    const { c } = await coachWith({ court: true })
    await hours(c, [{ weekday: weekdayOf(D), startTime: '09:00', endTime: '12:00' }])
    const { markup, read } = await html(c, [D], 'day')
    expect(gridPermissions(metaOf(read, [D])).mode).toBe('full')
    expect(markup).toContain('data-span-date=')
    expect(markup.match(/data-slot="/g)!.length).toBeGreaterThan(3)
  })

  it('a mixed or unknown read is not mountable, and even drawn it offers no slot, no Available and no button', async () => {
    const { c } = await coachWith({ privateMinutes: null })
    await hours(c, [{ weekday: weekdayOf(D), startTime: '09:00', endTime: '12:00' }])
    const read = await readOf(c, [D])
    expect(gridPermissions(metaOf(read, [D]))).toMatchObject({ mode: 'read_only', mountable: false, make: false, save: false, editSpans: false })
    const { markup } = await html(c, [D], 'day')
    expect(markup).not.toContain('data-slot=')
    expect(markup).not.toContain('>Available<')
    expect(markup).not.toContain('data-span-date=')
  })
})

describe('Make available without a court shows the existing prompt and writes nothing', () => {
  it('the prompt is the server’s own refusal text, word for word', async () => {
    const { c } = await coachWith()
    const r = await readOf(c, [D])
    const refused = await as(c)('availability.add', { date: D, startsAt: iso(D, '09:00'), endsAt: iso(D, '12:00'), recurrence: 'once', court: { mode: 'default' }, revision: r.revision } as never).catch((e) => e as { message: string; details: { reason: string; field: string } })
    expect((refused as { details: unknown }).details).toMatchObject({ reason: 'courts_none_listed', field: 'court' })
    expect((refused as { message: string }).message).toBe(COPY.pickCourt)
    expect(COPY.pickCourt).toBe('Pick a court from Calendar settings.')
  })

  it('the editor shows it as readable text under the Court field, with Save disabled and no court to pick', async () => {
    const { c } = await coachWith()
    const frame = dayFrame(D, LA)
    const draft = draftForSlot(frame, 9 * 60, 60)
    const noop = () => undefined
    const base = { draft, frame, dateText: D, courts: [], shownCourt: null, issue: null, banner: null, busy: false, onDraft: noop, onSubmit: noop, onClose: noop }
    const markup = renderToStaticMarkup(createElement(EditorSheet, { ...base, courtPrompt: COPY.pickCourt, saveDisabled: true }))
    expect(markup).toContain(`<p id=`)
    expect(markup).toMatch(/<p id="[^"]*-court-prompt" role="status" class="[^"]*">Pick a court from Calendar settings\.<\/p>/)
    expect(markup).toMatch(/<select[^>]*disabled=""[^>]*aria-describedby="[^"]*-court-prompt"/)
    expect(markup).toMatch(/<button[^>]*disabled=""[^>]*>Save<\/button>/)
    const without = renderToStaticMarkup(createElement(EditorSheet, { ...base, courts: [{ id: 'crt_1', name: 'Acorn Park' }], shownCourt: 'crt_1', saveDisabled: false }))
    expect(without).not.toContain('Pick a court from Calendar settings.')
    expect(c.providerId).toBeTruthy()
  })

  it('opening it, saving it and removing from it never reach the writer: every handler is guarded by the permission first', () => {
    const src = readFileSync('src/components/calendar-grid/calendar-grid.tsx', 'utf8')
    const body = (name: string) => {
      const at = src.indexOf(`const ${name} = `)
      expect(at, name).toBeGreaterThan(0)
      const start = src.indexOf('{\n', at) + 2
      return src.slice(start, src.indexOf('\n  }\n', start))
    }
    const guards: Record<string, string> = {
      pickSpan: '!can.editSpans', makeAvailable: '!can.make', startEdit: '!can.editSpans', submit: '!can.save', remove: '!can.editSpans',
    }
    for (const [name, guard] of Object.entries(guards)) {
      const first = body(name).trimStart().split('\n')[0]
      expect(first, name).toContain('if (!writesAllowed(scope)')
      expect(first, name).toContain(guard)
    }
    expect(body('makeAvailable')).not.toMatch(/writer\./)
    expect(src).toContain('courtPrompt={can.prompt ? COPY.pickCourt : null}')
    expect(src).toContain('saveDisabled={!can.save || shownCourt === null')
    expect(src).toContain('<SpanButton interactive={can.editSpans}')
    expect(src).toMatch(/\{fragment && interactive && \(/)
  })
})

describe('the real Calendar route mounts the grid for a courtless coach and keeps every other gate', () => {
  async function page(userId: string, params: Record<string, string>) {
    const s = await createSession(db, userId, 'web')
    request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
    const shell = (await CalendarPage({ searchParams: Promise.resolve(params) })) as ReactElement<Record<string, unknown>>
    return (typeof shell.type === 'function' ? await (shell.type as (p: unknown) => Promise<unknown>)(shell.props) : shell) as ReactElement
  }
  const find = (node: unknown, type: unknown, out: Node[] = []): Node[] => {
    if (Array.isArray(node)) node.forEach((n) => find(n, type, out))
    else if (node && typeof node === 'object' && 'props' in (node as object)) {
      const el = node as Node
      if (el.type === type) out.push(el)
      Object.values((el.props ?? {}) as Record<string, unknown>).forEach((v) => { if (v && typeof v === 'object') find(v, type, out) })
    } else if (node && typeof node === 'object' && Object.getPrototypeOf(node) === Object.prototype) {
      Object.values(node as Record<string, unknown>).forEach((v) => { if (v && typeof v === 'object') find(v, type, out) })
    }
    return out
  }

  it('Day and Week for a coach and for a paid hitter, with and without hours', async () => {
    const coach = await coachWith()
    const hitter = await coachWith({ coaching: false, hitting: true })
    await hours(coach.c, [{ weekday: weekdayOf(D), startTime: '09:00', endTime: '12:00' }])
    for (const w of [coach, hitter]) for (const view of ['day', 'week']) {
      const grids = find(await page(w.c.userId, { view, date: D }), CalendarGrid)
      expect(grids.length, `${view}`).toBeGreaterThan(0)
      const props = grids[0].props as unknown as { read: LiveRead }
      expect(props.read.capabilities.create.blockedBy).toEqual(['courts_none_listed'])
    }
  })

  it('the with-court coach is unchanged and a coach with no length, or both roles unpicked, keeps the list', async () => {
    const withCourt = await coachWith({ court: true })
    expect(find(await page(withCourt.c.userId, { view: 'day', date: D }), CalendarGrid)).toHaveLength(1)
    const noLength = await coachWith({ privateMinutes: null })
    expect(find(await page(noLength.c.userId, { view: 'day', date: D }), CalendarGrid)).toHaveLength(0)
    const player = await makeUser('Pat Player')
    expect(find(await page(player.userId, {}), CalendarGrid)).toHaveLength(0)
  })

  it('the page decides by the permission, and writesEnabled itself is untouched', () => {
    const src = readFileSync('src/app/(app)/calendar/page.tsx', 'utf8')
    expect(src).toContain('ready.ok && gridPermissions(ready.meta).mountable')
    expect(src).not.toContain('writesEnabled')
    const read = readFileSync('src/lib/calendar-grid/read.ts', 'utf8')
    expect(read).toContain('export const writesEnabled = (meta: GridMeta): boolean => meta.capabilities.create.allowed && meta.capabilities.edit.allowed && meta.capabilities.remove.allowed')
  })
})
