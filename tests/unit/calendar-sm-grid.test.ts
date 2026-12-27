import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { DayGrid, bareLabel, nowLabel, shortLabel } from '@/components/calendar-grid/day-grid'
import { EditorSheet, ViewSheet } from '@/components/calendar-grid/availability-sheet'
import { dayFrame } from '@/lib/calendar-grid/frame'
import { draftForSlot } from '@/lib/calendar-grid/form'
import { buildDay, UNKNOWN, type ItemLike } from '@/lib/calendar-grid/model'

const LA = 'America/Los_Angeles'
const DAY = '2026-11-30'

const item = (over: Partial<ItemLike> & { id: string; startsAt: string; endsAt: string }): ItemLike => ({ kind: 'lesson', title: 'Maya · Clinic', cancelled: false, ...over })
const model = (items: ItemLike[], hrefOf?: (i: ItemLike) => string | null) => {
  const f = dayFrame(DAY, LA)
  return buildDay({ date: DAY, timeZone: LA, bounds: { startsAt: new Date(f.startMs).toISOString(), endsAt: new Date(f.endMs).toISOString() }, items, blocks: [], availability: UNKNOWN, hrefOf: hrefOf ?? (() => null) })
}
const html = (items: ItemLike[], over: { bare?: boolean; dayHref?: string | null; nowLine?: { min: number; label: string } | null; selectedEntry?: string | null; hrefOf?: (i: ItemLike) => string | null; hourPx?: number } = {}) =>
  renderToStaticMarkup(createElement(DayGrid, { model: model(items, over.hrefOf), bare: over.bare ?? false, dayHref: over.dayHref ?? null, nowLine: over.nowLine ?? null, selectedEntry: over.selectedEntry ?? null, hourPx: over.hourPx }))

describe('week short labels (flow 39)', () => {
  it('names a one-on-one by the player’s first name', () => {
    expect(shortLabel('Leo · Private lesson · 1 player', 'lesson')).toBe('Leo')
    expect(shortLabel('Private lesson · 1 player · Maya Chen', 'lesson')).toBe('Maya')
    expect(shortLabel('Paid hitting · Ken Ito', 'hitting')).toBe('Ken')
    expect(shortLabel('Maya · Clinic', 'booking')).toBe('Maya')
  })

  it('falls back to 1:1 when a one-on-one names nobody', () => {
    expect(shortLabel('Private lesson', 'lesson')).toBe('1:1')
    expect(shortLabel('Private lesson · 1 player', 'lesson')).toBe('1:1')
    expect(shortLabel('Paid hitting', 'hitting')).toBe('1:1')
  })

  it('starts a class with its name', () => {
    expect(shortLabel('Noah · Junior Development (10–14) · up to 8 players', 'group')).toBe('Junior Development (10–14)')
    expect(shortLabel('Noah and Leo · Group lesson · 2 players', 'group')).toBe('Group lesson')
    expect(shortLabel('Adult Clinic', 'group')).toBe('Adult Clinic')
  })

  it('skips a trailing status so an open invite shows the name', () => {
    expect(shortLabel('Private lesson · Maya · not confirmed', 'lesson')).toBe('Maya')
    expect(shortLabel('Cardio Tennis · not confirmed', 'group')).toBe('Cardio Tennis')
    expect(shortLabel('Private lesson · not confirmed', 'lesson')).toBe('1:1')
    expect(shortLabel('Private lesson · Maya Chen · invited · not confirmed yet', 'lesson')).toBe('Maya')
    expect(shortLabel('Private lesson · Leo · Spot offered until 5 PM', 'lesson')).toBe('Leo')
  })

  it('labels the current-time line like a clock', () => {
    expect(nowLabel(16 * 60 + 25)).toBe('4:25 PM')
    expect(nowLabel(9 * 60)).toBe('9:00 AM')
    expect(nowLabel(12 * 60)).toBe('12:00 PM')
  })
})

describe('week boxes name the child first', () => {
  const title = 'Noah · Junior Development (10–14) · up to 8 players'
  const cls = (over: Partial<Omit<ItemLike, 'startsAt' | 'endsAt' | 'id'>> = {}) => item({ id: 'c', kind: 'group_lesson', title, startsAt: '2026-11-30T19:00:00Z', endsAt: '2026-11-30T20:00:00Z', kid: 'Noah', ...over })

  it('starts a class with its kid', () => {
    expect(bareLabel({ title, kind: 'group', kid: 'Noah' })).toBe('Noah · Junior Development (10–14)')
    expect(html([cls()], { bare: true })).toContain('>Noah · Junior Development (10–14)</b>')
  })

  it('joins both kids', () => {
    expect(bareLabel({ title: 'Noah, Leo · Junior Development (10–14) · up to 8 players', kind: 'group', kid: 'Noah, Leo' })).toBe('Noah, Leo · Junior Development (10–14)')
  })

  it('names the kid on a moving class', () => {
    const move = (which: 'current' | 'new', id: string, startsAt: string, endsAt: string) => item({ id, kind: 'group_lesson', title, startsAt, endsAt, kid: 'Noah', pendingMove: { changeId: 'chg1', which, changes: ['time'], waitingFor: null, counts: null } })
    const out = html([move('current', 'cur', '2026-11-30T17:00:00Z', '2026-11-30T18:00:00Z'), move('new', 'new', '2026-11-30T17:30:00Z', '2026-11-30T18:30:00Z')], { bare: true })
    expect(out).toContain('data-pair="chg1"')
    expect(out).toContain('block truncate">Noah · Junior Development (10–14)</span>')
  })

  it('leaves mine and the coach’s classes as they are', () => {
    expect(bareLabel({ title, kind: 'group', kid: null })).toBe('Junior Development (10–14)')
    expect(bareLabel({ title: 'Junior Development (10–14) · up to 8 players', kind: 'group', kid: null })).toBe('Junior Development (10–14)')
    const out = html([cls({ title: 'Junior Development (10–14) · up to 8 players', kid: null })], { bare: true })
    expect(out).toContain('>Junior Development (10–14)</b>')
    expect(out).not.toContain('Noah ·')
  })

  it('never prefixes a one-on-one', () => {
    expect(bareLabel({ title: 'Leo · Private lesson · 1 player', kind: 'lesson', kid: 'Leo' })).toBe('Leo')
  })
})

describe('week merges overlapping sessions into one box (flows 31, 39)', () => {
  const two = [
    item({ id: 'a', kind: 'group_lesson', title: 'Noah · Junior Development (10–14) · up to 8 players', startsAt: '2026-11-30T19:00:00Z', endsAt: '2026-11-30T20:00:00Z' }),
    item({ id: 'b', kind: 'lesson', title: 'Leo · Private lesson · 1 player', startsAt: '2026-11-30T19:30:00Z', endsAt: '2026-11-30T20:30:00Z' }),
  ]
  it('renders one 2 evt box that opens the Day and says View 2 events to a screen reader', () => {
    const out = html(two, { bare: true, dayHref: '/calendar?view=day&date=2026-11-30' })
    expect(out).toContain('>2 evt<')
    expect(out).toContain('aria-label="View 2 events · Mon, Nov 30 · 11 AM–12:30 PM"')
    expect(out).toContain('href="/calendar?view=day&amp;date=2026-11-30"')
    expect(out).toContain('data-merge="2"')
    expect(out).not.toContain('>Leo<')
  })

  it('keeps a cancelled session out of the merged box', () => {
    const out = html([...two, item({ id: 'c', kind: 'lesson', title: 'Mia · Clinic', startsAt: '2026-11-30T19:15:00Z', endsAt: '2026-11-30T19:45:00Z', cancelled: true })], { bare: true })
    expect(out).toContain('data-merge="2"')
  })

  it('a lone session keeps its own full-width box', () => {
    const out = html([two[1]], { bare: true })
    expect(out).not.toContain('data-merge=')
    expect(out).toContain('>Leo<')
  })
})

describe('day marks a clash on both overlapping sessions (flow 31)', () => {  const two = [
    item({ id: 'a', kind: 'group_lesson', title: 'Junior Development', startsAt: '2026-11-30T19:00:00Z', endsAt: '2026-11-30T20:00:00Z' }),
    item({ id: 'b', kind: 'lesson', title: 'Leo · Private lesson', startsAt: '2026-11-30T19:30:00Z', endsAt: '2026-11-30T20:30:00Z' }),
  ]
  it('says Clash · tap for details on each overlapping session', () => {
    const out = html(two)
    expect(out.match(/Clash · tap for details/g)).toHaveLength(2)
  })

  it('drops the clash label when one of the two is cancelled', () => {
    const out = html([two[0], { ...two[1], cancelled: true }])
    expect(out).not.toContain('Clash · tap for details')
  })
})

describe('day draws the labelled current-time line (flows 35, 37)', () => {
  it('marks today with a labelled line and nothing else', () => {
    const out = html([item({ id: 'a', startsAt: '2026-11-30T17:00:00Z', endsAt: '2026-11-30T18:00:00Z' })], { nowLine: { min: 12 * 60, label: nowLabel(12 * 60) } })
    expect(out).toContain(`data-now-line="${DAY}"`)
    expect(out).toContain('>12:00 PM<')
  })

  it('hides the line when the current time is outside the shown range', () => {
    const out = html([item({ id: 'a', startsAt: '2026-11-30T17:00:00Z', endsAt: '2026-11-30T18:00:00Z' })], { nowLine: { min: 2 * 60, label: nowLabel(2 * 60) } })
    expect(out).not.toContain('data-now-line=')
  })
})

describe('an open time offers Edit time and Remove, never a booking (flow 33)', () => {
  it('renders the small dialog with its two actions', () => {
    const out = renderToStaticMarkup(createElement(ViewSheet, { dateText: 'Mon, Nov 30', range: '6–7 PM', weekly: false, onEdit: () => {}, onRemove: () => {}, onClose: () => {} }))
    expect(out).toContain('>Edit time</button>')
    expect(out).toContain('>Remove</button>')
    expect(out).not.toContain('ook')
  })
})

describe('the editor Save button names the dates it changes (flow 98)', () => {
  const frame = dayFrame('2026-11-30', LA)
  const props = { frame, dateText: 'Mon, Nov 30', courts: [{ id: 'c1', name: 'Ace' }], shownCourt: 'c1', issue: null, banner: null, saveDisabled: false, busy: false, onDraft: () => {}, onSubmit: () => {}, onClose: () => {} } as Omit<Parameters<typeof EditorSheet>[0], 'draft'>
  it('says Save every Monday for a weekly time', () => {
    const out = renderToStaticMarkup(createElement(EditorSheet, { ...props, draft: { ...draftForSlot(frame, 9 * 60, 60), recurrence: 'weekly' as const } }))
    expect(out).toContain('>Save every Monday</button>')
  })
  it('names the day for a one-time change', () => {
    const out = renderToStaticMarkup(createElement(EditorSheet, { ...props, draft: draftForSlot(frame, 9 * 60, 60) }))
    expect(out).toContain('>Save Mon, Nov 30 only</button>')
  })
})

describe('a waiting move shows both times dashed (flow 266)', () => {
  const title = 'Noah · Junior Development (10–14) · up to 8 players'
  const cur = (over: Partial<Omit<ItemLike, 'startsAt' | 'endsAt' | 'id'>> & { startsAt?: string; endsAt?: string } = {}) => item({ id: 'cur', kind: 'group_lesson', title, startsAt: '2026-11-30T17:00:00Z', endsAt: '2026-11-30T18:00:00Z', pendingMove: { changeId: 'chg1', which: 'current', changes: ['time'], waitingFor: null, counts: null }, ...over })
  const next = (over: Partial<Omit<ItemLike, 'startsAt' | 'endsAt' | 'id'>> & { startsAt?: string; endsAt?: string } = {}) => item({ id: 'new', kind: 'group_lesson', title, startsAt: '2026-11-30T17:30:00Z', endsAt: '2026-11-30T18:30:00Z', pendingMove: { changeId: 'chg1', which: 'new', changes: ['time'], waitingFor: null, counts: null }, ...over })

  it('week merges an overlapping pair into one dashed box naming both starts', () => {
    const out = html([cur(), next()], { bare: true, dayHref: '/calendar?view=day&date=2026-11-30' })
    expect(out).toContain('data-pair="chg1"')
    expect(out).toContain('9→9:30')
    expect(out).toContain('border-dashed')
    expect(out).toContain('aria-label="Noah · Junior Development (10–14) · up to 8 players · Mon, Nov 30 · current 9–10 AM · new 9:30–10:30 AM"')
    expect(out).not.toContain('data-merge=')
    expect(out).toMatch(/block truncate">[^<]*<\/span><span class="block whitespace-nowrap text-\[8\.5px\] font-medium">9→9:30<\/span>/)
  })

  it('week keeps apart times in two dashed boxes captioned current and new time', () => {
    const out = html([cur(), next({ startsAt: '2026-11-30T20:00:00Z', endsAt: '2026-11-30T21:00:00Z' })], { bare: true })
    expect(out).not.toContain('data-pair=')
    expect(out).toContain('>current</span>')
    expect(out).toContain('>new time</span>')
    expect(out).toContain('text-xs py-px md:px-1 md:py-0.5')
  })

  it('day shows two dashed boxes with Current time and New time and no clash between them', () => {
    const out = html([cur(), next()])
    expect(out).toContain('>Current time</span>')
    expect(out).toContain('>New time</span>')
    expect(out).not.toContain('Clash · tap for details')
  })

  it('a third session overlapping the pair still warns of the clash', () => {
    const out = html([cur(), next(), item({ id: 'c', kind: 'lesson', title: 'Leo · Private lesson', startsAt: '2026-11-30T17:15:00Z', endsAt: '2026-11-30T17:45:00Z' })])
    expect(out).toContain('Clash · tap for details')
  })

  it('day boxes carry the answer line and the pair label speaks it', () => {
    const waiting = { changeId: 'chg1', which: 'current' as const, changes: ['time'] as Array<'time' | 'place'>, waitingFor: 'Dave', counts: null }
    const out = html([item({ id: 'cur', kind: 'group_lesson', title, startsAt: '2026-11-30T17:00:00Z', endsAt: '2026-11-30T18:00:00Z', pendingMove: waiting })])
    expect(out).toContain('Current time · Waiting for Dave')
    const pair = html([item({ id: 'cur', kind: 'group_lesson', title, startsAt: '2026-11-30T17:00:00Z', endsAt: '2026-11-30T18:00:00Z', pendingMove: waiting }), next()], { bare: true, dayHref: '/calendar?view=day&date=2026-11-30' })
    expect(pair).toContain('Waiting for Dave')
  })

  it('a place-only change makes no pair and no dashed labels', () => {
    const place = { changeId: 'chg9', which: 'current' as const, changes: ['place'] as Array<'time' | 'place'>, waitingFor: null, counts: null }
    const single = item({ id: 'p', kind: 'group_lesson', title, startsAt: '2026-11-30T17:00:00Z', endsAt: '2026-11-30T18:00:00Z', pendingMove: place })
    const out = html([single], { bare: true })
    expect(out).not.toContain('data-pair=')
    expect(out).not.toContain('>current</span>')
    expect(out).not.toContain('border-dashed')
    const day = html([single])
    expect(day).not.toContain('Current time')
  })
})

describe('day boxes name the session with its icon and pay tag', () => {
  it('shows the kind icon in a white circle and the pay tag on the right', () => {
    const out = html([item({ id: 'd', kind: 'lesson', title: 'Maya · Private lesson', startsAt: '2026-11-30T17:00:00Z', endsAt: '2026-11-30T18:00:00Z', pay: 'Prepaid' })])
    expect(out).toContain('rounded-full bg-white')
    expect(out).toContain('>Prepaid</span>')
    expect(out).toContain('rounded-lg')
    expect(out).not.toContain('rounded-xl')
  })

  it('marks booking boxes for the side pane and outlines the open entry', () => {
    const one = item({ id: 'd', kind: 'lesson', title: 'Maya · Private lesson', startsAt: '2026-11-30T17:00:00Z', endsAt: '2026-11-30T18:00:00Z', entryId: 'b1' })
    const out = html([one], { selectedEntry: 'b1', hrefOf: () => '/b/b1' })
    expect(out).toContain('data-entry="b1"')
    expect(out).toContain('[outline:2px_solid_#4F7463]')
    const closed = html([one], { hrefOf: () => '/b/b1' })
    expect(closed).toContain('data-entry="b1"')
    expect(closed).not.toContain('[outline:2px_solid_#4F7463]')
  })

  it('draws an hour at 66 px in Day and 34 px in Week', () => {
    const one = [item({ id: 'd', kind: 'lesson', title: 'Maya · Private lesson', startsAt: '2026-11-30T17:00:00Z', endsAt: '2026-11-30T18:00:00Z' })]
    const day = html(one)
    expect(day).toContain('height:63px')
    const week = html(one, { bare: true, hourPx: 34 })
    expect(week).toContain('height:31px')
  })

  it('merges clashing week boxes into one count on flat grey', () => {
    const out = html([
      item({ id: 'a', kind: 'group_lesson', title: 'Junior Development (10–14)', startsAt: '2026-11-30T17:00:00Z', endsAt: '2026-11-30T18:00:00Z' }),
      item({ id: 'b', kind: 'group_lesson', title: 'Cardio Tennis', startsAt: '2026-11-30T17:30:00Z', endsAt: '2026-11-30T18:30:00Z' }),
    ], { bare: true, hourPx: 34 })
    expect(out).toContain('data-merge="2"')
    expect(out).toContain('bg-[#F2F4F3]')
    expect(out).toContain('>2 evt</b>')
  })
})

describe('day clash + pay boxes (coach follow-up)', () => {
  const clashPair = (pay: string | null) => [
    item({ id: 'a', title: 'Junior Development (10–14)', startsAt: '2026-11-30T16:00:00Z', endsAt: '2026-11-30T17:00:00Z', pay }),
    item({ id: 'b', title: 'Cardio Tennis', startsAt: '2026-11-30T16:30:00Z', endsAt: '2026-11-30T17:30:00Z' }),
  ]
  it('a clash draws a 2px grey line inside the box and the clash line in 600', () => {
    const out = html(clashPair(null))
    expect(out).toContain('border-2 border-[#61686B]')
    expect(out).toContain('Clash · tap for details')
    expect(out).toMatch(/font-semibold[^>]*>Clash · tap for details/)
  })
  it('a lone pay tag is a small white label at the right', () => {
    const out = html([item({ id: 'a', title: 'Private lesson · Alex Rivera', startsAt: '2026-11-30T21:00:00Z', endsAt: '2026-11-30T22:00:00Z', pay: 'Not paid' })])
    expect(out).toContain('rounded-lg bg-white')
    expect(out).toContain('>Not paid</span>')
  })
  it('in a narrow box the title keeps its row and the money stays out', () => {
    const out = html(clashPair('Check payment'))
    expect(out).toContain('Junior Development (10–14)')
    expect(out).not.toContain('Check payment')
  })
})
