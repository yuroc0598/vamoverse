import { describe, expect, it } from 'vitest'
import { confirmedTeaching, dayToneOf, dismissForScope, heldScope, holdScope, inScope, reconcileScope, scopedModel, surfaceOpen, writesAllowed, type Surface } from '@/lib/calendar-day-scope'
import type { PendingMoveInfo } from '@/lib/calendar-scope'
import type { DayModel, GridItem } from '@/lib/calendar-grid/model'

const chips = [{ key: 'all' as const, label: 'All' }, { key: 'teach' as const, label: 'I teach' }, { key: 'play' as const, label: 'I play' }]

const item = (id: string, patch: Partial<GridItem> = {}): GridItem => ({
  id, kind: 'lesson', label: id, title: id, startMin: 600, endMin: 660, cancelled: false, href: null, status: null, startsAt: '', endsAt: '', pass: null, clipped: null, side: 'teach', state: 'confirmed', ...patch,
})

const model = (): DayModel => ({
  date: '2026-12-05', timeZone: 'America/Los_Angeles', frame: {} as DayModel['frame'], status: 'ok',
  items: [item('t1'), item('p1', { side: 'play', kind: 'booking' }), item('f1', { side: 'family', kind: 'booking' }), item('o1', { side: 'other', kind: 'booking' }), item('t2', { state: 'pending' })],
  busy: [item('busy1', { kind: 'busy', side: null, state: null })], outside: 0, outsideBy: { items: 0, busy: 0 }, clipped: 0,
  availability: { status: 'known', spans: [{ key: 'a', startMin: 700, endMin: 760, clipped: null }] },
})

describe('reconcileScope', () => {
  it('keeps a real scope and falls back to All for anything else', () => {
    expect(reconcileScope(chips, 'teach')).toBe('teach')
    expect(reconcileScope(chips, 'play')).toBe('play')
    expect(reconcileScope(chips, 'all')).toBe('all')
    expect(reconcileScope(chips, 'kid0')).toBe('all')
    expect(reconcileScope(chips, null)).toBe('all')
    expect(reconcileScope(chips, undefined)).toBe('all')
    expect(reconcileScope(chips.slice(0, 2), 'play')).toBe('all')
  })
})

describe('inScope', () => {
  it('All shows every side; I teach only teach; I play only play, so family and other stay under All', () => {
    for (const side of ['teach', 'play', 'family', 'other', null, undefined]) expect(inScope('all', side)).toBe(true)
    expect(['teach', 'play', 'family', 'other', null].filter((s) => inScope('teach', s))).toEqual(['teach'])
    expect(['teach', 'play', 'family', 'other', null].filter((s) => inScope('play', s))).toEqual(['play'])
  })
})

describe('scopedModel only changes what is displayed', () => {
  it('All is the very same model', () => {
    const m = model()
    expect(scopedModel(m, 'all')).toBe(m)
  })

  it('I teach shows taught rows, the provider’s Busy and the real availability, and hides play, family and other rows', () => {
    const m = scopedModel(model(), 'teach')
    expect(m.items.map((i) => i.id)).toEqual(['t1', 't2'])
    expect(m.busy.map((b) => b.id)).toEqual(['busy1'])
    expect(m.availability.spans).toHaveLength(1)
    expect(m.date).toBe('2026-12-05')
    expect(m.status).toBe('ok')
  })

  it('I play shows only self bookings and drops Busy and availability, so nothing editable is drawn', () => {
    const m = scopedModel(model(), 'play')
    expect(m.items.map((i) => i.id)).toEqual(['p1'])
    expect(m.busy).toEqual([])
    expect(m.availability.spans).toEqual([])
    expect(m.availability.status).toBe('known')
  })

  it('does not mutate the source model and leaves a day that is not ok alone', () => {
    const m = model()
    scopedModel(m, 'play')
    expect(m.items).toHaveLength(5)
    expect(m.busy).toHaveLength(1)
    expect(m.availability.spans).toHaveLength(1)
    const closed = { ...model(), status: 'partial' as const }
    expect(scopedModel(closed, 'play')).toBe(closed)
  })
})

describe('the booked tone', () => {

  it('paints a confirmed, live teaching row in its type fill (UX-1 RED: replaces the green face)', () => {
    expect(dayToneOf(item('a'))).toBe('bg-[#D5E3F4] shadow-[inset_3px_0_0_#1F5FA8]')
    expect(dayToneOf(item('g', { kind: 'group' }))).toBe('bg-[#E4DBF2] shadow-[inset_3px_0_0_#6B3FA0]')
    expect(dayToneOf(item('h', { kind: 'hitting' }))).toBe('bg-[#FBF1DA] shadow-[inset_3px_0_0_#8A5A00]')
    expect(dayToneOf(item('c', { kind: 'camp' }))).toBe('bg-[#DFF3F2] shadow-[inset_3px_0_0_#0B6E73]')
    expect(dayToneOf(item('t', { kind: 'tournament' }))).toBe('bg-[#F7E8F6] shadow-[inset_3px_0_0_#93348F]')
    expect(dayToneOf(item('b', { kind: 'booking' }))).toBeNull()
    expect(confirmedTeaching(item('hosted', { kind: 'event' }))).toBe(true)
  })

  it('never paints held, invited, offered, unbooked, cancelled, Busy, family or other rows', () => {
    for (const patch of [
      { state: 'unbooked' }, { state: 'cancelled' }, { cancelled: true }, { kind: 'busy' as const },
      { side: 'family' }, { side: 'other' }, { side: null }, { state: null }, { side: undefined, state: undefined },
    ] as Partial<GridItem>[]) expect(dayToneOf(item('x', patch)), JSON.stringify(patch)).toBeNull()
  })

  it('paints pending rows and self-play rows in lesson blue', () => {
    expect(dayToneOf(item('p', { state: 'pending' }))).toBe('bg-[#D5E3F4] shadow-[inset_3px_0_0_#1F5FA8]')
    expect(dayToneOf(item('s', { side: 'play' }))).toBe('bg-[#D5E3F4] shadow-[inset_3px_0_0_#1F5FA8]')
    expect(dayToneOf(item('sg', { side: 'play', kind: 'group' }))).toBe('bg-[#D5E3F4] shadow-[inset_3px_0_0_#1F5FA8]')
  })

  it('draws a waiting time move dashed in the colour of its kind', () => {
    const move: PendingMoveInfo = { changeId: 'chg1', which: 'current', changes: ['time'], waitingFor: null, counts: null }
    expect(dayToneOf(item('w', { pendingMove: move }))).toBe('border border-dashed border-[#1F5FA8] bg-[#D5E3F4]')
    expect(dayToneOf(item('wg', { kind: 'group', pendingMove: move }))).toBe('border border-dashed border-[#6B3FA0] bg-[#E4DBF2]')
  })

  it('in Week the boxes keep their fill but lose the left edge', () => {
    expect(dayToneOf(item('a'), false)).toBe('bg-[#D5E3F4]')
    expect(dayToneOf(item('g', { kind: 'group' }), false)).toBe('bg-[#E4DBF2]')
  })
})

describe('the chosen scope is held only for the same viewer boundary', () => {
  it('comes back for the same signature, never for another one, and a stale hold is purged', () => {
    holdScope('boundary-a', 'play')
    expect(heldScope('boundary-a')).toBe('play')
    expect(heldScope('boundary-b')).toBeNull()
    expect(heldScope('boundary-a')).toBeNull()
    holdScope('boundary-a', 'teach')
    holdScope('boundary-a', 'all')
    expect(heldScope('boundary-a')).toBe('all')
  })
})

describe('choosing I play can never leave an edit surface or a write behind', () => {
  const closed: Surface = { mode: null, draft: null, blockDraft: null, target: null, slot: null }
  const open = (patch: Partial<Surface>): Surface => ({ ...closed, ...patch })

  it('writes are allowed in All and I teach and never in I play', () => {
    expect(writesAllowed('all')).toBe(true)
    expect(writesAllowed('teach')).toBe(true)
    expect(writesAllowed('play')).toBe(false)
  })

  it('any open piece of an edit, remove, block, view or slot menu counts as open', () => {
    expect(surfaceOpen(closed)).toBe(false)
    for (const patch of [{ mode: 'edit' }, { mode: 'view' }, { mode: 'remove' }, { mode: 'block' }, { mode: 'make' }, { draft: {} }, { blockDraft: {} }, { target: {} }, { slot: { date: '2026-12-05' } }] as Partial<Surface>[]) {
      expect(surfaceOpen(open(patch)), JSON.stringify(patch)).toBe(true)
    }
  })

  it('selecting I play dismisses an open surface at once, but never while a write is in flight, and then dismisses it as soon as that write has settled', () => {
    const editing = open({ mode: 'edit', draft: {}, target: {}, slot: {} })
    expect(dismissForScope({ scope: 'all', busy: false, surface: editing })).toBe(false)
    expect(dismissForScope({ scope: 'teach', busy: false, surface: editing })).toBe(false)
    expect(dismissForScope({ scope: 'play', busy: false, surface: editing })).toBe(true)
    expect(dismissForScope({ scope: 'play', busy: true, surface: editing })).toBe(false)
    expect(dismissForScope({ scope: 'play', busy: false, surface: open({ mode: null, slot: { date: 'x' } }) })).toBe(true)
    expect(dismissForScope({ scope: 'play', busy: false, surface: closed })).toBe(false)
  })

  it('walks the whole transition: All with an edit open, I play mid-write, the write settles, back to All with nothing open', () => {
    let surface: Surface = open({ mode: 'edit', draft: {}, target: {}, slot: {} })
    let busy = true
    const apply = (scope: 'all' | 'teach' | 'play') => { if (dismissForScope({ scope, busy, surface })) surface = closed }
    apply('play')
    expect(surfaceOpen(surface)).toBe(true)
    busy = false
    apply('play')
    expect(surfaceOpen(surface)).toBe(false)
    apply('all')
    expect(surfaceOpen(surface)).toBe(false)
  })
})
