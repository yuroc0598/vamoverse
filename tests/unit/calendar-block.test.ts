import { afterEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ApiError } from '@/lib/api'
import { blockTime } from '@/api/sdk.gen'
import { planBlock, settleBlock, type LiveRead } from '@/lib/calendar-grid/controller'
import { httpWriter, outcomeOf, type WriteOutcome } from '@/lib/calendar-grid/availability-client'

const blockSent = vi.hoisted(() => [] as { operation: unknown; wish: unknown; key: unknown }[])
const blockAnswers = vi.hoisted(() => ({ queue: [] as (() => Promise<unknown>)[] }))
vi.mock('@/lib/client/actions', async (original) => ({
  ...(await original<typeof import('@/lib/client/actions')>()),
  send: async (operation: unknown, wish: unknown, key?: unknown) => {
    blockSent.push({ operation, wish, key })
    return blockAnswers.queue.shift()!()
  },
}))
import { blockedMessage, checkBlock, draftForBlock, earliestUntil, repeatSummary, type BlockDraft } from '@/lib/calendar-grid/form'
import { dayFrame } from '@/lib/calendar-grid/frame'
import { gridFrom } from '@/lib/calendar-grid/read'
import { BlockSheet, SlotMenu, type BlockSheetProps } from '@/components/calendar-grid/availability-sheet'

const TZ = 'America/Los_Angeles'
const DAY = '2030-06-12'
const frame = dayFrame(DAY, TZ)
const NOW = Date.parse('2030-06-11T00:00:00Z')

describe('Block this time: the draft follows the r4 sheet', () => {
  it('defaults to the selected start, one hour later, Once, no until, empty note; the end is capped at 11 PM', () => {
    expect(draftForBlock(frame, 9 * 60)).toEqual({ date: DAY, startWall: '09:00', endWall: '10:00', startPass: null, endPass: null, recurrence: 'once', until: '', note: '' })
    const late = draftForBlock(frame, 22 * 60 + 30)
    expect([late.startWall, late.endWall]).toEqual(['22:30', '23:00'])
    const last = draftForBlock(frame, 23 * 60)
    expect([last.startWall, last.endWall]).toEqual(['23:00', '23:00'])
  })

  it('a repeated hour keeps its pass in the draft: the second 1 AM starts with the second pass', () => {
    const fall = dayFrame('2026-11-01', TZ)
    expect(draftForBlock(fall, 120)).toMatchObject({ startWall: '01:00', startPass: 2, endWall: '02:00', endPass: null })
  })

  it('validates in the r4 order with the r4 sentences and attaches each message to its field', () => {
    const base: BlockDraft = draftForBlock(frame, 9 * 60)
    const ctx = { frame, nowMs: NOW }
    expect(checkBlock({ ...base, endWall: '09:00' }, ctx)).toEqual({ ok: false, issue: { field: 'end', text: 'Pick an end time after the start.' } })
    expect(checkBlock({ ...base, endWall: '08:00' }, ctx)).toEqual({ ok: false, issue: { field: 'end', text: 'Pick an end time after the start.' } })
    expect(checkBlock({ ...base, recurrence: 'weekly', until: '2030-06-18' }, ctx)).toEqual({ ok: false, issue: { field: 'until', text: 'Pick a date at least one week after the first block.' } })
    expect(checkBlock(base, { frame, nowMs: Date.parse('2030-06-12T16:00:00Z') })).toEqual({ ok: false, issue: { field: 'start', text: 'Pick a time that hasn’t passed.' } })
    expect(checkBlock({ ...base, endWall: '08:00', recurrence: 'weekly', until: '2030-06-13' }, { frame, nowMs: Date.parse('2030-06-12T17:00:00Z') })).toMatchObject({ issue: { field: 'end' } })
  })

  it('the first eligible until is one week after the first block, and an until typed under Once is ignored', () => {
    expect(earliestUntil(DAY)).toBe('2030-06-19')
    expect(checkBlock({ ...draftForBlock(frame, 9 * 60), recurrence: 'weekly', until: '2030-06-19' }, { frame, nowMs: NOW })).toMatchObject({ ok: true, until: '2030-06-19' })
    expect(checkBlock({ ...draftForBlock(frame, 9 * 60), recurrence: 'once', until: '2030-06-30' }, { frame, nowMs: NOW })).toMatchObject({ ok: true, until: null })
  })

  it('the exact provider-local selection becomes UTC instants; an unchosen repeated hour blocks the write without remapping', () => {
    expect(checkBlock(draftForBlock(frame, 9 * 60), { frame, nowMs: NOW })).toMatchObject({ ok: true, startsAt: '2030-06-12T16:00:00.000Z', endsAt: '2030-06-12T17:00:00.000Z' })
    const fall = dayFrame('2026-11-01', TZ)
    const base = { ...draftForBlock(fall, 120), startWall: '01:30', startPass: null, endWall: '03:00' } as BlockDraft
    const ctx = { frame: fall, nowMs: Date.parse('2026-10-01T00:00:00Z') }
    expect(checkBlock(base, ctx)).toEqual({ ok: false, issue: null })
    expect(checkBlock({ ...base, startPass: 1 }, ctx)).toMatchObject({ ok: true, startsAt: '2026-11-01T08:30:00.000Z' })
    expect(checkBlock({ ...base, startPass: 2 }, ctx)).toMatchObject({ ok: true, startsAt: '2026-11-01T09:30:00.000Z' })
  })

  it('the note is trimmed on submit, empty becomes none, and it is capped at 200 characters', () => {
    const base = draftForBlock(frame, 9 * 60)
    expect(checkBlock({ ...base, note: '  Dentist  ' }, { frame, nowMs: NOW })).toMatchObject({ ok: true, note: 'Dentist' })
    expect(checkBlock({ ...base, note: '   ' }, { frame, nowMs: NOW })).toMatchObject({ ok: true, note: null })
    expect((checkBlock({ ...base, note: 'x'.repeat(260) }, { frame, nowMs: NOW }) as { note: string }).note).toHaveLength(200)
  })

  it('repeat summary and success copy use the r4 sentences', () => {
    expect(repeatSummary(DAY, '')).toBe('Every Wednesday. No end date.')
    expect(repeatSummary(DAY, '2030-07-03')).toBe('Every Wednesday until Wed, Jul 3.')
    expect(blockedMessage({ date: DAY, until: '', recurrence: 'once' })).toBe('Blocked. Your page skips it.')
    expect(blockedMessage({ date: DAY, until: '', recurrence: 'weekly' })).toBe('Every Wednesday. No end date. Your page skips it.')
    expect(blockedMessage({ date: DAY, until: '2030-07-03', recurrence: 'weekly' })).toBe('Every Wednesday until Wed, Jul 3. Your page skips it.')
  })
})

describe('Block this time: planning and settling', () => {
  const draft = draftForBlock(frame, 9 * 60)
  const base = { draft, frame, nowMs: NOW, revision: 6, role: 'private' as const }

  it('plans the exact wire payload: instants, recurrence, revision, role; no range, no until under Once, no empty note', () => {
    const plan = planBlock(base)
    expect(plan).toEqual({ kind: 'block', startMin: 540, input: { revision: 6, role: 'private', date: DAY, startsAt: '2030-06-12T16:00:00.000Z', endsAt: '2030-06-12T17:00:00.000Z', recurrence: 'once' } })
    const weekly = planBlock({ ...base, draft: { ...draft, recurrence: 'weekly', until: '2030-07-03', note: ' Dentist ' } })
    expect(weekly).toMatchObject({ kind: 'block', input: { recurrence: 'weekly', until: '2030-07-03', note: 'Dentist' } })
    expect(JSON.stringify(plan)).not.toMatch(/range|fragmentId|until|note/)
  })

  it('never plans without a revision or with an invalid draft', () => {
    expect(planBlock({ ...base, revision: undefined })).toEqual({ kind: 'blocked', issue: null })
    expect(planBlock({ ...base, draft: { ...draft, endWall: '09:00' } })).toEqual({ kind: 'blocked', issue: { field: 'end', text: 'Pick an end time after the start.' } })
  })

  const read = { revision: 1, asOf: 'a0', days: [{ date: DAY, tag: 'old' }, { date: '2030-06-13', tag: 'keep' }] } as unknown as LiveRead
  const ok: WriteOutcome = { ok: true, unchanged: false, revision: 1, asOf: new Date('2030-06-12T16:00:00.000Z'), days: [{ date: DAY, tag: 'busy-now' } as never] }
  const no = (reason: string, field: 'start' | 'end' | 'until' | 'recurrence' | 'none', over: Partial<Extract<WriteOutcome, { ok: false }>> = {}): WriteOutcome => ({ ok: false, reason, field, message: `server says ${reason}`, status: 409, revision: 4, asOf: new Date('2030-06-12T16:00:00.000Z'), days: [{ date: DAY, tag: 'fresh' } as never], details: {}, ...over })

  it('success closes the sheet with the success message and merges only the returned days', () => {
    const s = settleBlock({ outcome: ok, read, message: 'Blocked. Your page skips it.' })
    expect(s).toMatchObject({ mode: null, issue: null, banner: null, selection: 'dismiss', toast: 'Blocked. Your page skips it.', clearTarget: true })
    expect((s.read.days as unknown as { tag: string }[]).map((d) => d.tag)).toEqual(['busy-now', 'keep'])
  })

  it('a field refusal keeps the sheet, the draft and the selection and shows the server message at its field', () => {
    for (const [reason, field] of [['overlaps_busy', 'end'], ['overlaps_available', 'end'], ['overlaps_booked', 'end'], ['until_too_early', 'until'], ['start_passed', 'start'], ['weekly_clock_change', 'recurrence'], ['fold_unrepresentable', 'start']] as const) {
      const s = settleBlock({ outcome: no(reason, field), read, message: 'x' })
      expect(s).toMatchObject({ mode: 'block', selection: 'keep', toast: null, banner: null, issue: { field, text: `server says ${reason}` } })
      expect((s.read.days as unknown as { tag: string }[])[0].tag).toBe('fresh')
    }
    expect(settleBlock({ outcome: no('brand_new', 'none'), read, message: 'x' }).issue).toEqual({ field: 'none', text: 'server says brand_new' })
  })

  it('a stale or unknown-day refusal keeps the sheet open with a form message on the refreshed day; no retry, no retarget', () => {
    for (const reason of ['stale_revision', 'stale_fragment', 'day_unknown']) {
      expect(settleBlock({ outcome: no(reason, 'none'), read, message: 'x' })).toMatchObject({ mode: 'block', selection: 'keep', issue: null, banner: `server says ${reason}`, toast: null })
    }
  })
})

describe('Block this time: the adapter', () => {
  afterEach(() => { blockSent.length = 0; blockAnswers.queue.length = 0 })

  it('posts blockTime with the instants and the revision, never a range or a fragment id', async () => {
    blockAnswers.queue.push(async () => ({ unchanged: false, revision: 3, asOf: new Date('2030-06-12T16:00:00.000Z'), days: [] }))
    const out = await httpWriter.block({ revision: 2, role: 'private', date: DAY, startsAt: 's', endsAt: 'e', recurrence: 'weekly', until: '2030-07-03', note: 'Dentist' })
    expect(out).toMatchObject({ ok: true, revision: 3 })
    expect(blockSent).toEqual([{ operation: blockTime, wish: { body: { revision: 2, role: 'private', date: DAY, startsAt: 's', endsAt: 'e', recurrence: 'weekly', until: '2030-07-03', note: 'Dentist' } }, key: undefined }])
    expect(JSON.stringify(blockSent)).not.toMatch(/fragmentId|range/)
  })

  it('maps the overlap refusal with its typed field and keeps the server wording (no note, safe title)', () => {
    const out = outcomeOf(new ApiError('This overlaps Busy at 9:00 AM.', 409, 'conflict', { reason: 'overlaps_busy', field: 'end', kind: 'busy', title: 'Busy', startsAt: 'a', endsAt: 'b', date: DAY, revision: 5, asOf: 'q', days: [{ date: DAY }] }))
    expect(out).toMatchObject({ ok: false, reason: 'overlaps_busy', field: 'end', message: 'This overlaps Busy at 9:00 AM.', revision: 5, days: [{ date: DAY }] })
    expect(outcomeOf(new ApiError('Pick a date at least one week after the first block.', 400, 'bad_request', { reason: 'until_too_early', field: 'until' }))).toMatchObject({ field: 'until', days: null, revision: null })
  })
})

describe('Block this time: the sheet and the menu', () => {
  const props: BlockSheetProps = { draft: draftForBlock(frame, 9 * 60), frame, dateText: 'Wed, Jun 12', issue: null, banner: null, busy: false, onDraft: () => {}, onSubmit: () => {}, onClose: () => {} }
  const html = (over: Partial<BlockSheetProps> = {}) => renderToStaticMarkup(createElement(BlockSheet, { ...props, ...over }))

  it('shows the title, the sentence, Start, End, Once / Weekly, the note and Block, in that order, with no Court field', () => {
    const m = html()
    const at = (t: string) => m.indexOf(t)
    expect([at('>Block this time<'), at('Wed, Jun 12. People can’t book you then.'), at('>Start<'), at('>End<'), at('>Once<'), at('>Weekly<'), at('placeholder="Note (only you can see it)"'), at('>Block<')].every((n, i, all) => n > -1 && (i === 0 || n > all[i - 1]))).toBe(true)
    expect(m).toContain('role="dialog"')
    expect(m).toContain('aria-modal="true"')
    expect(m).not.toContain('>Court<')
    expect(m).toContain('Just this day.')
    expect(m).not.toContain('Until (optional)')
    expect(m).toContain('maxLength="200"')
    expect(m).toContain('aria-label="Note (only you can see it)"')
  })

  it('Weekly adds the repeat sentence and Until (optional) with the first eligible date; Clear date appears only when a date is set', () => {
    const weekly = html({ draft: { ...props.draft, recurrence: 'weekly' } })
    expect(weekly).toContain('Every Wednesday. No end date.')
    expect(weekly).toContain('>Until (optional)<')
    expect(weekly).toContain('min="2030-06-19"')
    expect(weekly).not.toContain('Clear date')
    expect(weekly).not.toContain('Just this day.')
    const dated = html({ draft: { ...props.draft, recurrence: 'weekly', until: '2030-07-03' } })
    expect(dated).toContain('Every Wednesday until Wed, Jul 3.')
    expect(dated).toContain('>Clear date<')
  })

  it('shows a field refusal beside its field with the values kept, and a form-level one at the top', () => {
    const m = html({ draft: { ...props.draft, endWall: '09:00' }, issue: { field: 'end', text: 'Pick an end time after the start.' } })
    expect(m).toContain('Pick an end time after the start.')
    expect(m).toMatch(/aria-describedby="[^"]*-end-error"/)
    expect(m).toContain('value="09:00"')
    expect(m.indexOf('Pick an end')).toBeGreaterThan(m.indexOf('>End<'))
    const until = html({ draft: { ...props.draft, recurrence: 'weekly', until: '2030-06-15' }, issue: { field: 'until', text: 'Pick a date at least one week after the first block.' } })
    expect(until).toMatch(/aria-describedby="[^"]*-until-error"/)
    expect(until).toContain('value="2030-06-15"')
    expect(html({ issue: { field: 'none', text: 'Something else.' } })).toContain('Something else.')
    expect(html({ banner: 'The day changed.' })).toContain('The day changed.')
  })

  it('marks Block unavailable while a request is in flight without disabling it, so keyboard focus stays on the button when the sheet stays open', () => {
    expect(html({ busy: true })).toMatch(/<button type="submit"[^>]*aria-disabled="true"/)
    expect(html({ busy: true })).not.toMatch(/<button type="submit"[^>]* disabled=/)
    expect(html()).not.toMatch(/<button type="submit"[^>]* (aria-)?disabled=/)
  })

  it('the menu offers Block this time only when it is wired, and Make available stays first', () => {
    const one = renderToStaticMarkup(createElement(SlotMenu, { below: true, top: 70, onMake: () => {}, onClose: () => {} }))
    expect(one.match(/role="menuitem"/g)).toHaveLength(1)
    expect(one).not.toContain('Block this time')
    const two = renderToStaticMarkup(createElement(SlotMenu, { below: true, top: 70, onMake: () => {}, onBlock: () => {}, onClose: () => {} }))
    expect(two.match(/role="menuitem"/g)).toHaveLength(2)
    expect(two.indexOf('>Make available<')).toBeLessThan(two.indexOf('>Block this time<'))
  })
})

describe('Block this time: the server capability gate', () => {
  const read = (capabilities: Record<string, unknown>) => {
    const f = dayFrame(DAY, TZ)
    return {
      timezone: TZ, asOf: '2030-06-12T16:00:00.000Z', role: 'private', revision: 1, prerequisite: null, minimum: { role: 'private', minutes: 60, privateMinutes: 60, hittingMinutes: null }, gapMinutes: 0,
      courts: { state: 'known', orderedBy: 'name', list: [{ id: 'c1', name: 'Ace' }] }, capabilities,
      days: [{ date: DAY, weekday: 3, past: false, blockable: true, state: 'known', unknownBecause: null, startsAt: new Date(f.startMs).toISOString(), endsAt: new Date(f.endMs).toISOString(), occurrences: [], busy: [], occupied: [] }],
    } as never
  }
  const writes = { create: { allowed: true, blockedBy: [] }, edit: { allowed: true, blockedBy: [] }, remove: { allowed: true, blockedBy: [] } }
  const days = [{ date: DAY, title: 'Wed', isToday: false, items: [] }]

  it('blockAllowed is true only when the server says capabilities.block.allowed is true', () => {
    const allowed = gridFrom({ read: read({ ...writes, block: { allowed: true, blockedBy: [] } }), days, dates: [DAY] })
    expect(allowed.ok && allowed.meta.blockAllowed).toBe(true)
    for (const cap of [{ ...writes }, { ...writes, block: { allowed: false, blockedBy: ['x'] } }, { ...writes, block: { allowed: 'yes' } }, { ...writes, block: null }]) {
      const g = gridFrom({ read: read(cap), days, dates: [DAY] })
      expect(g.ok && g.meta.blockAllowed).toBe(false)
    }
  })

  it('a day is blockable only when the server says that day is blockable: true, independent of the global capability', () => {
    const blocked = read({ ...writes, block: { allowed: true, blockedBy: [] } }) as unknown as { days: { blockable?: unknown }[] }
    for (const value of [false, undefined, 'yes', null]) {
      const copy = { ...blocked, days: [{ ...blocked.days[0], blockable: value }] } as never
      const g = gridFrom({ read: copy, days, dates: [DAY] })
      expect(g.ok && g.days[0].blockable).toBe(false)
    }
    const yes = gridFrom({ read: read({ ...writes, block: { allowed: true, blockedBy: [] } }), days, dates: [DAY] })
    expect(yes.ok && yes.days[0].blockable).toBe(true)
  })

  it('source: the grid wires the menu item to the gate and only the BlockSheet posts through the block adapter', async () => {
    const { readFileSync } = await import('fs')
    const grid = readFileSync('src/components/calendar-grid/calendar-grid.tsx', 'utf8')
    expect(grid).toContain('onBlock={meta.blockAllowed && day.blockable ? makeBlock : undefined}')
    expect(grid).toContain('!meta.blockAllowed || !selectedDay.blockable')
    expect(grid.match(/writer\.block\(/g)).toHaveLength(1)
    const wire = readFileSync('src/lib/calendar-grid/availability-client.ts', 'utf8')
    expect(wire).not.toMatch(/timeOff\.|hours\.set/)
  })
})
