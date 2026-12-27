import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { DayGrid, itemRangeMode } from '@/components/calendar-grid/day-grid'
import { clockLabel, dateLabel, dayFrame, elapsedMin, elapsedOfWall, hourLines, gmtOffsetLabel, passOf, rangeLabel, rangeParts, repeatedHours, splitOffset } from '@/lib/calendar-grid/frame'
import { DAY_HOUR_PX, GUTTER_PX, gutterFor, laneStyle, rangeMode, rectOf, WEEK_HOUR_PX, WRAP_RANGE_MIN_HEIGHT_PX } from '@/lib/calendar-grid/geometry'
import { isCalendarDate, parseInstant } from '@/lib/calendar-grid/instant'
import { assignLanes, availabilityStatus, availableSpans, buildDay, BUSY_LABEL, detailBlockers, UNKNOWN, visibleRange, type Availability, type BlockLike, type GridItem, type ItemLike } from '@/lib/calendar-grid/model'
import { focusAfterClose, rovingNext } from '@/lib/calendar-grid/focus'
import { NO_SELECTION, selectionReducer, type SelectionState } from '@/lib/calendar-grid/selection'

const LA = 'America/Los_Angeles'
const NY = 'America/New_York'
const PHX = 'America/Phoenix'
const SPRING = '2026-03-08'
const FALL = '2026-11-01'
const PLAIN = '2026-12-04'
const secret = 'call dentist about root canal'

const item = (over: Partial<ItemLike> & { id: string; startsAt: string; endsAt: string }): ItemLike => ({ kind: 'lesson', title: 'Maya · Clinic', cancelled: false, ...over })

interface Opts { date: string; zone?: string; bounds?: { startsAt: unknown; endsAt: unknown }; items?: ItemLike[]; blocks?: BlockLike[]; availability?: unknown; hrefOf?: (i: ItemLike) => string | null; tabStopKey?: string | null }
const boundsOf = (date: string, zone: string) => { const f = dayFrame(date, zone); return { startsAt: new Date(f.startMs).toISOString(), endsAt: new Date(f.endMs).toISOString() } }
const model = (o: Opts) => buildDay({ date: o.date, timeZone: o.zone ?? LA, bounds: ('bounds' in o ? o.bounds : (dayFrame(o.date, o.zone ?? LA).supported ? boundsOf(o.date, o.zone ?? LA) : { startsAt: '2026-01-01T00:00:00Z', endsAt: '2026-01-02T00:00:00Z' })) as never, items: o.items ?? [], blocks: o.blocks ?? [], availability: 'availability' in o ? o.availability : UNKNOWN, hrefOf: o.hrefOf })
const html = (o: Opts) => renderToStaticMarkup(createElement(DayGrid, { model: model(o), tabStopKey: o.tabStopKey }))
const words = (markup: string) => markup.replace(/<[^>]+>/g, ' ') + (markup.match(/aria-label="[^"]*"/g) ?? []).join(' ')

describe('day frame is the real length of the provider-local day', () => {
  it('is 23 hours on spring-forward, 25 on fall-back, 24 otherwise, and 24 in a zone without DST', () => {
    expect(dayFrame(SPRING, LA).lengthMin).toBe(23 * 60)
    expect(dayFrame(FALL, LA).lengthMin).toBe(25 * 60)
    expect(dayFrame(PLAIN, LA).lengthMin).toBe(24 * 60)
    expect(dayFrame(SPRING, PHX).lengthMin).toBe(24 * 60)
    expect(dayFrame('2026-03-08', NY).lengthMin).toBe(23 * 60)
  })

  it('the day boundaries are the provider zone midnights, not the process or viewer zone', () => {
    expect(new Date(dayFrame(PLAIN, LA).startMs).toISOString()).toBe('2026-12-04T08:00:00.000Z')
    expect(new Date(dayFrame(PLAIN, NY).startMs).toISOString()).toBe('2026-12-04T05:00:00.000Z')
    expect(new Date(dayFrame(PLAIN, PHX).startMs).toISOString()).toBe('2026-12-04T07:00:00.000Z')
  })

  it('wall-clock times map to elapsed minutes through the real offsets (3 AM after the skipped hour is 120 minutes in)', () => {
    const f = dayFrame(SPRING, LA)
    expect(elapsedOfWall(f, '01:00')).toBe(60)
    expect(elapsedOfWall(f, '03:00')).toBe(120)
    expect(elapsedOfWall(f, '07:00')).toBe(6 * 60)
    expect(elapsedOfWall(dayFrame(FALL, LA), '07:00')).toBe(8 * 60)
    expect(elapsedOfWall(dayFrame(PLAIN, LA), '07:00')).toBe(7 * 60)
  })

  it('labels come from the provider zone: the same instant reads differently in Los Angeles and New York', () => {
    const instant = new Date('2026-12-04T20:00:00.000Z')
    const la = dayFrame(PLAIN, LA)
    const ny = dayFrame(PLAIN, NY)
    expect(clockLabel(la, elapsedMin(la, instant))).toBe('12 PM')
    expect(clockLabel(ny, elapsedMin(ny, instant))).toBe('3 PM')
    expect(dateLabel(la)).toBe('Fri, Dec 4')
  })
})

describe('frame alignment fails closed', () => {
  it('only 23 to 25 whole-hour frames whose provider-local date matches are supported; half-hour shift days are not', () => {
    for (const date of ['2026-10-04', '2026-04-05']) {
      const f = dayFrame(date, 'Australia/Lord_Howe')
      expect(f.supported).toBe(false)
      expect(f.lengthMin).toBe(0)
    }
    for (const [date, zone] of [[SPRING, LA], [FALL, LA], [PLAIN, LA], ['2026-03-08', NY], ['2026-11-01', NY], ['2026-03-29', 'Europe/London'], ['2026-10-25', 'Europe/London'], ['2026-04-05', 'Pacific/Auckland'], ['2026-07-01', 'Australia/Lord_Howe'], ['2026-07-01', 'Asia/Kolkata'], ['2026-07-01', PHX], ['2028-02-29', LA]] as const) {
      const f = dayFrame(date, zone)
      expect(f.supported, `${date} ${zone}`).toBe(true)
      expect(f.lengthMin).toBeGreaterThanOrEqual(23 * 60)
      expect(f.lengthMin).toBeLessThanOrEqual(25 * 60)
      expect(f.lengthMin % 60).toBe(0)
      for (let m = 0; m <= f.lengthMin; m += 60) expect(clockLabel(f, m).replace(/ GMT.*$/, '')).not.toContain(':')
    }
  })

  it('a local day that does not exist in its zone (skipped by a date-line change) is unsupported instead of silently showing the next day', () => {
    expect(dayFrame('2011-12-30', 'Pacific/Apia').supported).toBe(false)
    expect(dayFrame('2011-12-31', 'Pacific/Apia').supported).toBe(true)
    expect(dayFrame('1994-12-31', 'Pacific/Kiritimati').supported).toBe(false)
  })

  it('invalid zone, impossible or malformed dates and empty strings are unsupported rather than throwing', () => {
    for (const [date, zone] of [[PLAIN, 'Mars/Phobos'], [PLAIN, ''], ['2026-02-30', LA], ['2026-02-29', LA], ['2026-04-31', LA], ['2026-00-10', LA], ['2026-12-00', LA], ['2026-13-01', LA], ['nonsense', LA], ['', LA], ['2026-1-1', LA]] as const) {
      expect(dayFrame(date, zone).supported, `${date} ${zone}`).toBe(false)
      expect(() => html({ date, zone })).not.toThrow()
      expect(html({ date, zone })).toContain('data-frame="unsupported"')
    }
  })

  it('an unsupported frame places nothing, draws nothing and says nothing', () => {
    const open = { state: 'known', fragments: [{ key: 'k', startsAt: '2026-10-03T20:00:00.000Z', endsAt: '2026-10-03T21:00:00.000Z' }] }
    for (const date of ['2026-10-04', '2026-04-05']) {
      const m = model({ date, zone: 'Australia/Lord_Howe', items: [item({ id: 'a', startsAt: '2026-10-03T20:00:00.000Z', endsAt: '2026-10-03T21:00:00.000Z' })], availability: open })
      expect(m.status).toBe('unsupported')
      expect([m.items, m.busy, m.availability.spans]).toEqual([[], [], []])
      expect(visibleRange(m.frame, [])).toEqual({ fromMin: 0, toMin: 0 })
      const markup = html({ date, zone: 'Australia/Lord_Howe', availability: open })
      expect(markup).not.toContain('data-key')
      expect(markup).not.toContain('data-available-key')
      expect(markup.replace(/<[^>]+>/g, '').trim()).toBe('')
    }
  })
})

describe('strict instants: explicit offset or Z, real calendar and clock values, never the process zone', () => {
  it('accepts ISO strings with Z or a numeric offset, fractional seconds and Date objects', () => {
    expect(parseInstant('2026-12-04T10:00:00Z')).toBe(Date.parse('2026-12-04T10:00:00Z'))
    expect(parseInstant('2026-12-04T10:00:00.5Z')).toBe(Date.parse('2026-12-04T10:00:00.500Z'))
    expect(parseInstant('2026-12-04T10:00:00.123456Z')).toBe(Date.parse('2026-12-04T10:00:00.123Z'))
    expect(parseInstant('2026-12-04T02:00:00-08:00')).toBe(Date.parse('2026-12-04T10:00:00Z'))
    expect(parseInstant('2026-12-04T02:00:00-0800')).toBe(Date.parse('2026-12-04T10:00:00Z'))
    expect(parseInstant('2026-12-04T10:00Z')).toBe(Date.parse('2026-12-04T10:00:00Z'))
    expect(parseInstant('2026-12-04T15:30:00+05:30')).toBe(Date.parse('2026-12-04T10:00:00Z'))
    expect(parseInstant(new Date('2026-12-04T10:00:00Z'))).toBe(Date.parse('2026-12-04T10:00:00Z'))
  })

  it('rejects naive local strings, date-only, space-separated, free-form, impossible dates and clocks, bad offsets and non-strings', () => {
    const bad = ['2026-12-04T10:00:00', '2026-12-04T10:00', '2026-12-04', '2026-12-04 10:00:00Z', 'Dec 4 2026 10:00 UTC', '2026-02-30T10:00:00Z', '2026-02-29T10:00:00Z', '2026-13-01T10:00:00Z', '2026-12-04T24:00:00Z',
      '2026-12-04T10:60:00Z', '2026-12-04T10:00:60Z', '2026-12-04T10:00:00+25:00', '2026-12-04T10:00:00+05:60', '2026-12-04T10:00:00z', ' 2026-12-04T10:00:00Z', '2026-12-04T10:00:00Z ', '', '1796343283',
      '+020261-01-01T00:00:00Z', 1796343283000, null, undefined, {}, [], true, new Date('nonsense')]
    for (const value of bad) expect(parseInstant(value), String(value)).toBeNull()
    expect(isCalendarDate('2028-02-29')).toBe(true)
    expect(isCalendarDate('2026-02-29')).toBe(false)
  })

  it('a naive string is rejected the same way under two different process zones (its raw Date reading differs, ours does not exist)', () => {
    const saved = process.env.TZ
    try {
      const raw: string[] = []
      const verdicts: unknown[] = []
      for (const tz of ['America/New_York', 'Asia/Tokyo']) {
        process.env.TZ = tz
        raw.push(new Date('2026-12-04T10:00:00').toISOString())
        verdicts.push(parseInstant('2026-12-04T10:00:00'))
      }
      expect(raw[0]).not.toBe(raw[1])
      expect(verdicts).toEqual([null, null])
    } finally {
      if (saved === undefined) delete process.env.TZ
      else process.env.TZ = saved
    }
  })

  it('a booked item with a naive or impossible string instant makes the day invalid, never a guessed position', () => {
    for (const bad of ['2026-12-04T10:00:00', '2026-02-30T10:00:00Z', 'nonsense']) {
      const m = model({ date: PLAIN, items: [item({ id: 'ok', startsAt: '2026-12-04T18:00:00.000Z', endsAt: '2026-12-04T19:00:00.000Z' }), item({ id: 'bad', startsAt: bad, endsAt: '2026-12-04T21:00:00Z' })] })
      expect(m.status).toBe('invalid')
      expect(m.items).toEqual([])
      expect(html({ date: PLAIN, items: [item({ id: 'bad', startsAt: bad, endsAt: '2026-12-04T21:00:00Z' })] })).toContain('data-frame="invalid"')
    }
  })
})

describe('hour lines across DST', () => {
  const labels = (date: string, zone: string, from = 0, to = 24 * 60) => hourLines(dayFrame(date, zone), from, to).map((l) => l.label)

  it('spring-forward has no 2 AM line and every wall hour appears once', () => {
    const l = labels(SPRING, LA, 0, 23 * 60)
    expect(l).not.toContain('2 AM')
    expect(l.filter((x) => x === '1 AM')).toHaveLength(1)
    expect(l.filter((x) => x === '3 AM')).toHaveLength(1)
    expect(hourLines(dayFrame(SPRING, LA), 0, 23 * 60).find((x) => x.label === '3 AM')?.atMin).toBe(120)
  })

  it('fall-back shows the repeated hour twice, each with its actual GMT offset, and every other hour unchanged', () => {
    const lines = hourLines(dayFrame(FALL, LA), 0, 25 * 60)
    expect(lines.filter((x) => x.label.startsWith('1 AM')).map((x) => [x.atMin, x.label])).toEqual([[60, '1 AM GMT\u22127'], [120, '1 AM GMT\u22128']])
    expect(lines.filter((x) => x.label.includes('GMT'))).toHaveLength(2)
    expect(lines.find((x) => x.label === '12 AM')).toBeTruthy()
  })

  it('a normal day has 24 plain hour lines and the last line has no label', () => {
    const lines = hourLines(dayFrame(PLAIN, LA), 0, 24 * 60)
    expect(lines).toHaveLength(25)
    expect(lines[0].label).toBe('12 AM')
    expect(lines[lines.length - 1].label).toBe('')
    expect(lines.some((l) => l.label.includes('GMT'))).toBe(false)
  })
})

describe('item geometry', () => {
  it('positions by elapsed time on a DST day: a 3-4 AM PDT lesson starts 120 minutes in and is one hour tall', () => {
    const f = dayFrame(SPRING, LA)
    const placed = model({ date: SPRING, items: [item({ id: 'a', startsAt: '2026-03-08T10:00:00.000Z', endsAt: '2026-03-08T11:00:00.000Z' })] })
    expect(placed.status).toBe('ok')
    const [g] = placed.items as GridItem[]
    expect([g.startMin, g.endMin]).toEqual([120, 180])
    expect(rectOf(0, g, DAY_HOUR_PX).height).toBe(DAY_HOUR_PX - 3)
    expect(rectOf(0, g, WEEK_HOUR_PX).height).toBe(WEEK_HOUR_PX - 3)
    expect(rangeLabel(f, g.startMin, g.endMin)).toBe('3–4 AM')
  })

  it('two 1:30 AM lessons on fall-back day sit at different positions and read differently, only on the ambiguous times', () => {
    const f = dayFrame(FALL, LA)
    const placed = model({ date: FALL, items: [
      item({ id: 'pdt', startsAt: '2026-11-01T08:30:00.000Z', endsAt: '2026-11-01T09:00:00.000Z' }),
      item({ id: 'pst', startsAt: '2026-11-01T09:30:00.000Z', endsAt: '2026-11-01T10:00:00.000Z' }),
    ] })
    expect(placed.status).toBe('ok')
    const gs = placed.items as GridItem[]
    expect(gs.map((g) => g.startMin)).toEqual([90, 150])
    expect(gs.map((g) => rangeLabel(f, g.startMin, g.endMin))).toEqual(['1:30 AM GMT\u22127 – 1 AM GMT\u22128', '1:30 AM GMT\u22128 – 2 AM'])
    expect(rangeLabel(f, elapsedOfWall(f, '09:00'), elapsedOfWall(f, '10:00'))).toBe('9–10 AM')
  })

  it('clips items that cross midnight on either side and tracks the clipping distinctly', () => {
    const m = model({ date: PLAIN, items: [
      item({ id: 'late', startsAt: '2026-12-05T06:00:00.000Z', endsAt: '2026-12-05T09:00:00.000Z' }),
      item({ id: 'early', startsAt: '2026-12-04T06:00:00.000Z', endsAt: '2026-12-04T09:00:00.000Z' }),
      item({ id: 'whole', startsAt: '2026-12-04T06:00:00.000Z', endsAt: '2026-12-05T10:00:00.000Z' }),
      item({ id: 'inside', startsAt: '2026-12-04T18:00:00.000Z', endsAt: '2026-12-04T19:00:00.000Z' }),
    ] })
    expect(m.status).toBe('ok')
    const by = Object.fromEntries(m.items.map((g) => [g.id, [g.startMin, g.endMin, g.clipped]]))
    expect(by).toEqual({ late: [22 * 60, 24 * 60, 'end'], early: [0, 60, 'start'], whole: [0, 24 * 60, 'both'], inside: [10 * 60, 11 * 60, null] })
    expect(m.clipped).toBe(3)
    expect(m.outside).toBe(0)
    const markup = html({ date: PLAIN, items: [item({ id: 'late', startsAt: '2026-12-05T06:00:00.000Z', endsAt: '2026-12-05T09:00:00.000Z' })] })
    expect(markup).toContain('data-clipped="end"')
    expect(markup).toContain('data-clipped="1"')
  })

  it('overlapping items get side-by-side lanes; separate clusters reuse a full-width lane', () => {
    const lanes = assignLanes([
      { id: 'a', startMin: 600, endMin: 660 },
      { id: 'b', startMin: 630, endMin: 690 },
      { id: 'c', startMin: 730, endMin: 760 },
      { id: 'd', startMin: 600, endMin: 720 },
    ])
    expect(lanes.get('a')).toMatchObject({ lane: 1, lanes: 3 })
    expect(lanes.get('d')).toMatchObject({ lane: 0, lanes: 3 })
    expect(lanes.get('b')).toMatchObject({ lane: 2, lanes: 3 })
    expect(lanes.get('c')).toMatchObject({ lane: 0, lanes: 1 })
  })

  it('the visible range defaults to 7 AM to 9 PM wall time on any day and widens to show every item with an hour of margin', () => {
    for (const date of [PLAIN, SPRING, FALL]) {
      const f = dayFrame(date, LA)
      const r = visibleRange(f, [])
      expect((r.toMin - r.fromMin) / 60).toBe(14)
      expect(clockLabel(f, r.fromMin)).toBe('7 AM')
      expect(clockLabel(f, r.toMin)).toBe('9 PM')
    }
    const f = dayFrame(PLAIN, LA)
    expect(visibleRange(f, [{ startMin: 5 * 60 + 30, endMin: 6 * 60 }, { startMin: 22 * 60, endMin: 22 * 60 + 30 }])).toEqual({ fromMin: 4 * 60, toMin: 24 * 60 })
  })
})

describe('date and zone mismatch is surfaced, never shown as an empty day', () => {
  const lesson = item({ id: 'a', startsAt: '2026-12-04T18:00:00.000Z', endsAt: '2026-12-04T19:00:00.000Z' })
  const block: BlockLike = { id: 'blk', startsAt: '2026-12-04T22:00:00.000Z', endsAt: '2026-12-04T23:00:00.000Z' }

  it('items present and all outside the server read frame (wrong date or wrong zone) are a mismatch', () => {
    expect(model({ date: PLAIN, zone: LA, items: [lesson] }).status).toBe('ok')
    expect(model({ date: PLAIN, zone: 'Asia/Tokyo', items: [lesson] }).status).toBe('mismatch')
    expect(model({ date: '2026-12-05', zone: LA, items: [lesson] }).status).toBe('mismatch')
    expect(model({ date: PLAIN, zone: 'Asia/Tokyo', blocks: [block] }).status).toBe('mismatch')
    expect(model({ date: PLAIN, zone: 'Asia/Tokyo', items: [lesson], blocks: [block] }).status).toBe('mismatch')
  })

  it('a mismatch and an unsupported day both draw an empty marker, not a blank day, and expose a distinct status for the list fallback', () => {
    const mismatch = html({ date: PLAIN, zone: 'Asia/Tokyo', items: [lesson], blocks: [block] })
    expect(mismatch).toContain('data-frame="mismatch"')
    expect(mismatch).not.toContain('data-key')
    expect(mismatch).not.toContain('data-frame="ok"')
    expect(model({ date: PLAIN, zone: 'Asia/Tokyo', items: [lesson] }).status).toBe('mismatch')
    expect(model({ date: PLAIN, zone: LA, items: [lesson] }).status).toBe('ok')
    expect(html({ date: '2026-02-30' })).toContain('data-frame="unsupported"')
  })

  it('a genuinely empty day with no entries is ok, not a mismatch', () => {
    const m = model({ date: PLAIN })
    expect(m.status).toBe('ok')
    expect(m.outside).toBe(0)
  })

  it('some entries inside and some outside is PARTIAL: not usable, no cutover, no complete or empty claim, and the counts are exposed', () => {
    const far = item({ id: 'far', startsAt: '2026-12-09T18:00:00.000Z', endsAt: '2026-12-09T19:00:00.000Z' })
    const m = model({ date: PLAIN, items: [lesson, far] })
    expect(m.status).toBe('partial')
    expect([m.items, m.busy]).toEqual([[], []])
    expect(m.outsideBy).toEqual({ items: 1, busy: 0 })
    const markup = html({ date: PLAIN, items: [lesson, far] })
    expect(markup).toContain('data-frame="partial"')
    expect(markup).not.toContain('data-key')
    expect(markup).not.toContain('data-availability')
    const busyPartial = model({ date: PLAIN, blocks: [block, { id: 'far', startsAt: '2026-12-09T22:00:00.000Z', endsAt: '2026-12-09T23:00:00.000Z' }] })
    expect([busyPartial.status, busyPartial.outsideBy]).toEqual(['partial', { items: 0, busy: 1 }])
  })

  it('booked and Busy lists are checked separately: all of either list outside is a mismatch even when the other list is inside', () => {
    const farBlock: BlockLike = { id: 'farblk', startsAt: '2026-12-09T22:00:00.000Z', endsAt: '2026-12-09T23:00:00.000Z' }
    const farItem = item({ id: 'far', startsAt: '2026-12-09T18:00:00.000Z', endsAt: '2026-12-09T19:00:00.000Z' })
    expect(model({ date: PLAIN, items: [lesson], blocks: [farBlock] }).status).toBe('mismatch')
    expect(model({ date: PLAIN, items: [farItem], blocks: [block] }).status).toBe('mismatch')
    expect(model({ date: PLAIN, items: [lesson], blocks: [block] }).status).toBe('ok')
  })

  it('the server exact UTC day bounds are compared with the computed frame, so a nearby wrong zone is caught even when every entry is inside', () => {
    const insideBoth = model({ date: PLAIN, zone: LA, items: [lesson], blocks: [block] })
    expect(insideBoth.status).toBe('ok')
    for (const wrong of [boundsOf(PLAIN, 'America/Denver'), boundsOf(PLAIN, 'America/Phoenix'), boundsOf(PLAIN, NY), boundsOf('2026-12-05', LA), boundsOf('2026-12-03', LA)]) {
      const m = model({ date: PLAIN, zone: LA, bounds: wrong, items: [lesson], blocks: [block] })
      expect(m.status, JSON.stringify(wrong)).toBe('mismatch')
      expect(html({ date: PLAIN, zone: LA, bounds: wrong, items: [lesson], blocks: [block] })).toContain('data-frame="mismatch"')
    }
    expect(model({ date: PLAIN, zone: LA, bounds: { startsAt: new Date(dayFrame(PLAIN, LA).startMs).toISOString(), endsAt: new Date(dayFrame(PLAIN, LA).endMs + 60_000).toISOString() } }).status).toBe('mismatch')
  })

  it('missing or malformed bounds cannot verify the day: invalid, never assumed', () => {
    for (const bounds of [undefined, null, {}, { startsAt: '2026-12-04T08:00:00', endsAt: '2026-12-05T08:00:00' }, { startsAt: 'x', endsAt: 'y' }, { startsAt: 5, endsAt: 6 }, { startsAt: boundsOf(PLAIN, LA).startsAt }] as const) {
      const m = model({ date: PLAIN, bounds: bounds as never, items: [lesson] })
      expect(m.status).toBe('invalid')
    }
  })

  it('the bounds on a DST day are the real 23 or 25 hour range, and a bounds object built as a plain 24 hours is a mismatch', () => {
    expect(model({ date: SPRING, zone: LA }).status).toBe('ok')
    expect(model({ date: FALL, zone: LA }).status).toBe('ok')
    const naive24 = { startsAt: new Date(dayFrame(FALL, LA).startMs).toISOString(), endsAt: new Date(dayFrame(FALL, LA).startMs + 24 * 3_600_000).toISOString() }
    expect(model({ date: FALL, zone: LA, bounds: naive24 }).status).toBe('mismatch')
  })

  it('the same provider read renders identically under three process zones, so the viewer zone never matters', () => {
    const saved = process.env.TZ
    try {
      const outputs: string[] = []
      for (const tz of ['America/New_York', 'Asia/Tokyo', 'UTC']) {
        process.env.TZ = tz
        outputs.push(html({ date: FALL, zone: LA, items: [lesson, item({ id: 'pdt', startsAt: '2026-11-01T08:30:00.000Z', endsAt: '2026-11-01T09:00:00.000Z' })], blocks: [block], availability: { state: 'known', fragments: [{ key: 'f', startsAt: '2026-11-01T19:00:00.000Z', endsAt: '2026-11-01T21:00:00.000Z' }] } }))
        outputs.push(html({ date: PLAIN, zone: LA, items: [lesson], blocks: [block] }))
      }
      expect(new Set(outputs.filter((_, i) => i % 2 === 0)).size).toBe(1)
      expect(new Set(outputs.filter((_, i) => i % 2 === 1)).size).toBe(1)
      expect(outputs[1]).toContain('10–11 AM')
    } finally {
      if (saved === undefined) delete process.env.TZ
      else process.env.TZ = saved
    }
  })
})

describe('neutral Busy and private fields, in text, accessible names and attributes', () => {
  const real = { id: 'blk_1', title: secret, note: secret, startsAt: '2026-12-04T22:00:00.000Z', endsAt: '2026-12-04T23:00:00.000Z', weekly: true, repeatText: 'Every week', timeText: '2 – 3 PM' } as BlockLike

  it('shows Busy and names the block Busy · date · range, and never carries the note or the response title anywhere in the markup', () => {
    const markup = html({ date: PLAIN, blocks: [real] })
    expect(markup).toContain('>Busy<')
    expect(markup).toContain('aria-label="Busy · Fri, Dec 4 · 2–3 PM"')
    expect(markup).not.toContain(secret)
    expect(markup).not.toContain('Blocked')
    expect(markup).not.toContain('root canal')
    const m = model({ date: PLAIN, blocks: [real] })
    expect(m.busy[0]).toMatchObject({ label: BUSY_LABEL, title: BUSY_LABEL })
    expect(JSON.stringify(m)).not.toContain(secret)
    expect(m.busy[0].id).not.toContain(secret)
  })

  it('private fields on booked items and fragments are ignored too: only the title, status, date and range are ever read', () => {
    const polluted = { ...item({ id: 'b1', startsAt: '2026-12-04T18:00:00.000Z', endsAt: '2026-12-04T19:00:00.000Z' }), note: secret, who: secret, place: secret, notPaid: secret } as ItemLike
    const fragments: Availability = { state: 'known', fragments: [{ key: 'f', startsAt: '2026-12-04T20:00:00.000Z', endsAt: '2026-12-04T21:00:00.000Z', note: secret } as never] }
    const markup = html({ date: PLAIN, items: [polluted], blocks: [real], availability: fragments })
    expect(markup).not.toContain(secret)
    expect(JSON.stringify(model({ date: PLAIN, items: [polluted], blocks: [real], availability: fragments }))).not.toContain(secret)
  })

  it('a booked item keeps its own title and status text in both the visible text and the accessible name', () => {
    const markup = html({ date: PLAIN, items: [item({ id: 'b1', startsAt: '2026-12-04T18:00:00.000Z', endsAt: '2026-12-04T19:00:00.000Z', statusLabel: 'Held until 5 PM' })] })
    expect(markup).toContain('aria-label="Maya · Clinic · Held until 5 PM · Fri, Dec 4 · 10–11 AM"')
    expect(markup).toContain('>Maya · Clinic</b>')
  })

  it('a cancelled item never renders in the grid; only the live item shows, and muted text still clears 4.5:1', () => {
    const cancelled = item({ id: 'b1', startsAt: '2026-12-04T18:00:00.000Z', endsAt: '2026-12-04T19:00:00.000Z', cancelled: true, statusLabel: 'Cancelled' })
    const live = item({ id: 'b2', startsAt: '2026-12-04T20:00:00.000Z', endsAt: '2026-12-04T21:00:00.000Z' })
    const markup = html({ date: PLAIN, items: [cancelled, live], hrefOf: (i) => `/sessions/${i.id}` })
    expect(markup).not.toContain('data-key="b1"')
    expect(markup).toContain('data-key="b2"')
    expect(markup).toContain('href="/sessions/b2"')
    const css = readFileSync(path.resolve(__dirname, '../../src/app/globals.css'), 'utf8')
    const token = (name: string) => /(\d+) (\d+) (\d+)/.exec(new RegExp(`--ep-${name}:\\s*([^;]+);`).exec(css)![1])!.slice(1).map(Number)
    const [ink, muted, pearl, white] = [token('ink'), token('muted'), token('pearl'), token('white')]
    const readable = ink.map((v, i) => Math.round(muted[i] * 0.64 + v * 0.36))
    const lum = (c: number[]) => c.map((v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4 }).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0)
    const ratio = (a: number[], b: number[]) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05)
    expect(ratio(readable, pearl)).toBeGreaterThanOrEqual(4.5)
    expect(ratio(readable, white)).toBeGreaterThanOrEqual(4.5)
  })

  it('a linked item carries its name on the link only, an unlinked item on the list item only, with one roving tab stop', () => {
    const markup = html({ date: PLAIN,
      items: [item({ id: 'b1', startsAt: '2026-12-04T18:00:00.000Z', endsAt: '2026-12-04T19:00:00.000Z' }), item({ id: 'b2', startsAt: '2026-12-04T20:00:00.000Z', endsAt: '2026-12-04T21:00:00.000Z' })],
      hrefOf: (i) => (i.id === 'b1' ? `/sessions/${i.id}` : null), tabStopKey: 'b1' })
    expect(/<li[^>]*data-key="b1"[^>]*>/.exec(markup)![0]).not.toContain('aria-label')
    expect(/<a [^>]*aria-label="Maya · Clinic · Fri, Dec 4 · 10–11 AM"/.test(markup)).toBe(true)
    expect(/<a [^>]*title="Maya · Clinic · Fri, Dec 4 · 10–11 AM"/.test(markup)).toBe(true)
    expect(/<li[^>]*data-key="b2"[^>]*aria-label="Maya · Clinic · Fri, Dec 4 · 12–1 PM"/.test(markup)).toBe(true)
    expect(/<li[^>]*data-key="b2"[^>]*title="Maya · Clinic · Fri, Dec 4 · 12–1 PM"/.test(markup)).toBe(true)
    expect(markup.match(/aria-label="Maya · Clinic/g)).toHaveLength(2)
    expect(markup.match(/tabindex="0"/g)).toHaveLength(1)
  })
})

describe('Busy keys are occurrence-scoped', () => {
  const series = (startsAt: string, endsAt: string, extra: Partial<BlockLike> = {}): BlockLike => ({ id: 'blk_series', startsAt, endsAt, ...extra })

  it('uses series id plus start instant until the server supplies an occurrence id, so a weekly series never collides', () => {
    const a = model({ date: PLAIN, blocks: [series('2026-12-04T22:00:00.000Z', '2026-12-04T23:00:00.000Z')] }).busy[0]
    const b = model({ date: '2026-12-11', blocks: [series('2026-12-11T22:00:00.000Z', '2026-12-11T23:00:00.000Z')] }).busy[0]
    expect(a.id).toBe('busy:blk_series@2026-12-04T22:00:00.000Z')
    expect(b.id).toBe('busy:blk_series@2026-12-11T22:00:00.000Z')
  })

  it('two blocks of one series on the same day get distinct keys and both render; an occurrence id takes precedence', () => {
    const blocks = [series('2026-12-04T22:00:00.000Z', '2026-12-04T23:00:00.000Z'), series('2026-12-05T02:00:00.000Z', '2026-12-05T03:00:00.000Z')]
    expect(new Set(model({ date: PLAIN, blocks }).busy.map((b) => b.id)).size).toBe(2)
    expect(html({ date: PLAIN, blocks }).match(/data-kind="busy"/g)).toHaveLength(2)
    expect(model({ date: PLAIN, blocks: [series('2026-12-04T22:00:00.000Z', '2026-12-04T23:00:00.000Z', { occurrenceId: 'occ_9' })] }).busy[0].id).toBe('busy:blk_series#occ_9')
  })

  it('on fall-back day the same series at two real instants with the same wall time stays two distinct occurrences', () => {
    const blocks = [series('2026-11-01T08:30:00.000Z', '2026-11-01T09:00:00.000Z'), series('2026-11-01T09:30:00.000Z', '2026-11-01T10:00:00.000Z')]
    const m = model({ date: FALL, blocks })
    expect(new Set(m.busy.map((b) => b.id)).size).toBe(2)
    expect(m.busy.map((b) => b.startMin)).toEqual([90, 150])
  })
})

describe('availability: only a known, well-formed, in-frame read draws Available', () => {
  const good = { key: 'r1:2026-12-04', startsAt: '2026-12-04T18:00:00.000Z', endsAt: '2026-12-04T20:00:00.000Z' }
  const known: Availability = { state: 'known', fragments: [good] }

  it('draws a dashed Available block with its accessible name for a known fragment, widening the window so it is never clipped', () => {
    const markup = html({ date: PLAIN, availability: known })
    expect(markup).toContain('data-availability="known"')
    expect(markup).toContain('data-available-key="r1:2026-12-04"')
    expect(markup).toContain('aria-label="Available · Fri, Dec 4 · 10 AM–12 PM"')
    expect(markup).toContain('>Available</b>')
    expect(markup).toContain('>10 AM–12 PM</span>')
    expect(markup).toContain('border-dashed')
    const early = html({ date: PLAIN, availability: { state: 'known', fragments: [{ key: 'k', startsAt: '2026-12-04T13:00:00.000Z', endsAt: '2026-12-04T15:00:00.000Z' }] } })
    expect(early).toContain('aria-label="Available · Fri, Dec 4 · 5–7 AM"')
    expect(early).toContain('>4 AM<')
  })

  it('week says Open with no range line, day says Available with the range', () => {
    const week = renderToStaticMarkup(createElement(DayGrid, { model: model({ date: PLAIN, availability: known }), bare: true }))
    expect(week).toContain('aria-label="Open · Fri, Dec 4 · 10 AM–12 PM"')
    expect(week).toContain('>Open</b>')
    expect(week).not.toContain('>10 AM–12 PM</span>')
  })

  it('tells malformed apart from unknown and empty, and draws nothing and says nothing for all of them', () => {
    const invalid = [{ state: 'known' } as never, { state: 'known', fragments: null } as never,
      { state: 'known', fragments: [{ startsAt: good.startsAt, endsAt: good.endsAt }] } as never,
      { state: 'known', fragments: [{ ...good, key: '' }] } as never, { state: 'known', fragments: [{ ...good, key: 7 }] } as never,
      { state: 'known', fragments: [{ key: 'x', startsAt: 'nonsense', endsAt: 'nonsense' }] } as never,
      { state: 'known', fragments: [{ key: 'x', startsAt: '2026-12-04T18:00:00', endsAt: '2026-12-04T20:00:00' }] } as never,
      { state: 'known', fragments: [{ ...good, endsAt: good.startsAt }] } as never, { state: 'known', fragments: [{ ...good, endsAt: '2026-12-04T17:00:00.000Z' }] } as never,
      { state: 'known', fragments: [good, { ...good }] } as never, { state: 'known', fragments: [good, null] } as never,
      { state: 'weird' } as never, 'known' as never, 5 as never, [] as never, {} as never]
    for (const [list, expected] of [[invalid, 'invalid'], [[UNKNOWN, undefined, null], 'unknown'], [[{ state: 'empty' }], 'empty']] as const) {
      for (const availability of list) {
        const markup = html({ date: PLAIN, availability })
        expect(availabilityStatus(availability)).toBe(expected)
        expect(markup).toContain(`data-availability="${expected}"`)
        expect(markup).not.toContain('data-available-key')
        expect(words(markup)).not.toMatch(/nothing|none|no available|unavailable|available/i)
      }
    }
  })

  it('a verified known day with zero fragments is normalized to empty, never to unknown or invalid', () => {
    expect(availabilityStatus({ state: 'known', fragments: [] })).toBe('empty')
    expect(availabilityStatus({ state: 'known', fragments: [] }, dayFrame(PLAIN, LA))).toBe('empty')
    expect(model({ date: PLAIN, availability: { state: 'known', fragments: [] } }).availability).toEqual({ status: 'empty', spans: [] })
    expect(html({ date: PLAIN, availability: { state: 'known', fragments: [] } })).toContain('data-availability="empty"')
    expect(availabilityStatus({ state: 'known', fragments: {} })).toBe('invalid')
  })

  it('one malformed fragment invalidates the whole day: the well-formed ones are NOT drawn as a complete read', () => {
    const partial = { state: 'known', fragments: [good, { key: 'bad', startsAt: 'x', endsAt: 'y' }] }
    expect(availabilityStatus(partial)).toBe('invalid')
    expect(availableSpans(dayFrame(PLAIN, LA), partial)).toEqual([])
    expect(html({ date: PLAIN, availability: partial })).not.toContain('data-available-key')
  })

  it('one fragment wholly outside the provider-local day rejects the entire list, even when the others are fine', () => {
    const f = dayFrame(PLAIN, LA)
    const outside = { key: 'tomorrow', startsAt: '2026-12-06T18:00:00.000Z', endsAt: '2026-12-06T20:00:00.000Z' }
    const mixed = { state: 'known', fragments: [good, outside] }
    expect(availabilityStatus(mixed, f)).toBe('invalid')
    expect(availableSpans(f, mixed)).toEqual([])
    const m = model({ date: PLAIN, availability: mixed })
    expect(m.availability).toEqual({ status: 'invalid', spans: [] })
    expect(html({ date: PLAIN, availability: mixed })).toContain('data-availability="invalid"')
    expect(availabilityStatus({ state: 'known', fragments: [good, outside] }, dayFrame('2026-12-06', LA))).toBe('invalid')
    expect(availabilityStatus(known, f)).toBe('known')
  })

  it('a fragment that straddles midnight is clipped to the day and tracked distinctly; a wrong-zone frame rejects the list', () => {
    const f = dayFrame(PLAIN, LA)
    const straddle: Availability = { state: 'known', fragments: [{ key: 's', startsAt: '2026-12-05T06:00:00.000Z', endsAt: '2026-12-05T10:00:00.000Z' }] }
    expect(availableSpans(f, straddle)).toEqual([{ key: 's', startMin: 22 * 60, endMin: 24 * 60, clipped: 'end' }])
    expect(html({ date: PLAIN, availability: straddle })).toContain('data-clipped="end"')
    expect(availabilityStatus(known, dayFrame(PLAIN, 'Asia/Tokyo'))).toBe('invalid')
  })
})

describe('repeated hours keep distinct instants and carry the actual offset only where ambiguous', () => {
  const f = dayFrame(FALL, LA)
  const twice = [
    item({ id: 'pdt', startsAt: '2026-11-01T08:30:00.000Z', endsAt: '2026-11-01T09:00:00.000Z' }),
    item({ id: 'pst', startsAt: '2026-11-01T09:30:00.000Z', endsAt: '2026-11-01T10:00:00.000Z' }),
  ]

  it('finds exactly the repeated hour on fall-back day and none on any other day', () => {
    expect(repeatedHours(f)).toEqual([{ firstFromMin: 60, secondFromMin: 120, lengthMin: 60 }])
    for (const [date, zone] of [[SPRING, LA], [PLAIN, LA], [FALL, PHX]] as const) expect(repeatedHours(dayFrame(date, zone))).toEqual([])
    expect(repeatedHours(dayFrame('2026-11-01', NY))).toEqual([{ firstFromMin: 60, secondFromMin: 120, lengthMin: 60 }])
    expect([passOf(f, 30), passOf(f, 60), passOf(f, 119), passOf(f, 120), passOf(f, 179), passOf(f, 180)]).toEqual([null, 1, 1, 2, 2, null])
  })

  it('items keep their real instants and pass, and the two accessible names differ by the real GMT offset', () => {
    const m = model({ date: FALL, items: twice })
    expect(m.items.map((g) => g.startsAt)).toEqual(['2026-11-01T08:30:00.000Z', '2026-11-01T09:30:00.000Z'])
    expect(m.items.map((g) => g.pass)).toEqual([1, 2])
    const markup = html({ date: FALL, items: twice })
    expect(markup).toContain('aria-label="Maya · Clinic · Sun, Nov 1 · 1:30 AM GMT\u22127 – 1 AM GMT\u22128"')
    expect(markup).toContain('aria-label="Maya · Clinic · Sun, Nov 1 · 1:30 AM GMT\u22128 – 2 AM"')
    expect(markup).toContain('data-starts-at="2026-11-01T08:30:00.000Z"')
    expect(markup).toContain('data-starts-at="2026-11-01T09:30:00.000Z"')
  })

  it('Available fragments in the repeated hour carry the offset too; everything else on that day and every other day stays plain', () => {
    const markup = html({ date: FALL, items: [item({ id: 'noon', startsAt: '2026-11-01T20:00:00.000Z', endsAt: '2026-11-01T21:00:00.000Z' })], availability: { state: 'known', fragments: [{ key: 'r', startsAt: '2026-11-01T09:00:00.000Z', endsAt: '2026-11-01T10:30:00.000Z' }] } })
    expect(markup).toContain('aria-label="Available · Sun, Nov 1 · 1 AM GMT\u22128 – 2:30 AM"')
    expect(markup).toContain('aria-label="Maya · Clinic · Sun, Nov 1 · 12–1 PM"')
    expect(html({ date: PLAIN, items: [item({ id: 'a', startsAt: '2026-12-04T18:00:00.000Z', endsAt: '2026-12-04T19:00:00.000Z' })] })).not.toContain('GMT')
    expect(html({ date: SPRING, items: [item({ id: 'a', startsAt: '2026-03-08T10:00:00.000Z', endsAt: '2026-03-08T11:00:00.000Z' })] })).not.toContain('GMT')
  })

  it('in a zone with a different offset the label uses that zone own offset and sign', () => {
    const ny = dayFrame('2026-11-01', NY)
    expect(hourLines(ny, 0, 25 * 60).filter((x) => x.label.includes('GMT')).map((x) => x.label)).toEqual(['1 AM GMT\u22124', '1 AM GMT\u22125'])
  })
})

describe('GMT offset wording matches native on the shared known answers', () => {
  it('formats the shared seconds table exactly, with plain GMT for zero and a true minus sign', () => {
    const table: [number, string][] = [[-25200, 'GMT\u22127'], [-28800, 'GMT\u22128'], [0, 'GMT'], [3600, 'GMT+1'], [19800, 'GMT+5:30'], [-34200, 'GMT\u22129:30'], [20700, 'GMT+5:45']]
    for (const [seconds, expected] of table) expect(gmtOffsetLabel(seconds), String(seconds)).toBe(expected)
    expect(gmtOffsetLabel(Number.NaN)).toBe('GMT')
    expect(gmtOffsetLabel(0)).not.toContain('+0')
  })

  it('the London fold reads GMT+1 then plain GMT, and every other label on that day and elsewhere is unchanged', () => {
    const f = dayFrame('2026-10-25', 'Europe/London')
    expect(f.supported).toBe(true)
    expect(f.lengthMin).toBe(25 * 60)
    const ticks = hourLines(f, 0, 25 * 60).filter((l) => l.label.startsWith('1 AM'))
    expect(ticks.map((l) => l.label)).toEqual(['1 AM GMT+1', '1 AM GMT'])
    expect(hourLines(f, 0, 25 * 60).filter((l) => l.label.includes('GMT'))).toHaveLength(2)
    expect(clockLabel(f, elapsedOfWall(f, '09:00'))).toBe('9 AM')
    expect(splitOffset('1 AM GMT')).toEqual({ clock: '1 AM', offset: 'GMT' })
    expect(clockLabel(dayFrame('2026-10-24', 'Europe/London'), 90)).toBe('1:30 AM')
  })

  it('non-hour-aligned offsets come from the zone rule itself, not a guess', () => {
    expect(gmtOffsetLabel(5.5 * 3600)).toBe('GMT+5:30')
    expect(gmtOffsetLabel(-9.5 * 3600)).toBe('GMT\u22129:30')
    expect(gmtOffsetLabel(5.75 * 3600)).toBe('GMT+5:45')
  })
})

describe('the gutter grows only as much as the longest visible offset needs', () => {
  const fold = (date: string, zone: string) => { const f = dayFrame(date, zone); return hourLines(f, 0, f.lengthMin).map((l) => l.label) }

  it('keeps the fixed gutter for normal days and for offsets that already fit (GMT−7, GMT−8, GMT, GMT+1)', () => {
    expect(gutterFor(fold(PLAIN, LA))).toBe(GUTTER_PX)
    expect(gutterFor(fold(FALL, LA))).toBe(GUTTER_PX)
    expect(gutterFor(fold('2026-10-25', 'Europe/London'))).toBe(GUTTER_PX)
    expect(gutterFor([])).toBe(GUTTER_PX)
  })

  it('widens for longer offsets so a stacked offset never collides with the lane area: GMT+13 and GMT+12 (Auckland), GMT+10:30 and GMT+9:30 (Adelaide)', () => {
    const akl = fold('2026-04-05', 'Pacific/Auckland')
    expect(akl.filter((l) => l.includes('GMT'))).toEqual(['2 AM GMT+13', '2 AM GMT+12'])
    expect(gutterFor(akl)).toBe(6 * 8 + 10)
    const adl = fold('2026-04-05', 'Australia/Adelaide')
    expect(adl.filter((l) => l.includes('GMT'))).toEqual(['2 AM GMT+10:30', '2 AM GMT+9:30'])
    expect(gutterFor(adl)).toBe(9 * 8 + 10)
    expect(gutterFor(adl)).toBeGreaterThan(gutterFor(akl))
  })

  it('tick positions, the hour rule and the lane geometry all use the same widened gutter', () => {
    const lesson = item({ id: 'a', startsAt: '2026-04-04T14:00:00.000Z', endsAt: '2026-04-04T15:00:00.000Z' })
    const markup = html({ date: '2026-04-05', zone: 'Pacific/Auckland', items: [lesson] })
    expect(markup).toContain('data-gutter="58"')
    expect(markup).toContain('left:58px')
    expect(markup).toContain('width:52px')
    expect(markup).toContain('calc(58px + (100% - 58px) * 0 + 2.5px)')
    expect(markup).not.toContain('calc(46px')
    expect(laneStyle(1, 2, 58)).toEqual({ left: 'calc(58px + (100% - 58px) * 0.5 + 2.5px)', width: 'calc((100% - 58px) / 2 - 5px)' })
    expect(laneStyle(0, 1)).toEqual({ left: 'calc(46px + (100% - 46px) * 0 + 2.5px)', width: 'calc((100% - 46px) / 1 - 5px)' })
    expect(html({ date: PLAIN })).toContain('data-gutter="46"')
  })
})

describe('repeated-hour layout: stacked tick, wrap at the dash, never truncate an offset, never stretch the block', () => {
  const crossing = item({ id: 'cross', startsAt: '2026-11-01T08:30:00.000Z', endsAt: '2026-11-01T09:00:00.000Z' })

  it('the gutter tick stacks the clock over one unbroken offset, only on the two ambiguous ticks', () => {
    const markup = html({ date: FALL, items: [crossing] })
    expect(markup.match(/<div>1 AM<\/div><div class="whitespace-nowrap">GMT\u22127<\/div>/g)).toHaveLength(1)
    expect(markup.match(/<div>1 AM<\/div><div class="whitespace-nowrap">GMT\u22128<\/div>/g)).toHaveLength(1)
    expect(markup.match(/whitespace-nowrap">GMT/g)).toHaveLength(2)
    expect(markup).toContain('<div>12 AM</div>')
    expect(html({ date: PLAIN })).not.toContain('GMT')
    expect(splitOffset('1 AM GMT\u22127')).toEqual({ clock: '1 AM', offset: 'GMT\u22127' })
    expect(splitOffset('3 PM')).toEqual({ clock: '3 PM', offset: null })
  })

  it('range mode is decided from lane count and height: wrap only in a full-width tall lane, otherwise the range moves to the detail and is never ellipsized', () => {
    expect(rangeMode({ ambiguous: false, lanes: 3, heightPx: 20 })).toBe('inline')
    expect(rangeMode({ ambiguous: true, lanes: 1, heightPx: WRAP_RANGE_MIN_HEIGHT_PX })).toBe('wrap')
    expect(rangeMode({ ambiguous: true, lanes: 1, heightPx: WRAP_RANGE_MIN_HEIGHT_PX - 1 })).toBe('detail')
    expect(rangeMode({ ambiguous: true, lanes: 2, heightPx: 300 })).toBe('detail')
  })

  it('a tall full-width cross-fold card wraps each endpoint with its offset as one unbroken unit and never uses truncate on it', () => {
    const tall = item({ id: 'tall', startsAt: '2026-11-01T08:30:00.000Z', endsAt: '2026-11-01T10:30:00.000Z' })
    const markup = html({ date: FALL, items: [tall] })
    expect(markup).toContain('data-range="wrap"')
    expect(markup).toContain('<span class="whitespace-nowrap">1:30 AM GMT\u22127 \u2013</span> <span class="whitespace-nowrap">2:30 AM</span>')
    const card = /<li[^>]*data-key="tall"[\s\S]*?<\/li>/.exec(markup)![0]
    expect(card).not.toContain('truncate text-muted-foreground')
    expect(card).toContain('aria-label="Maya \u00b7 Clinic \u00b7 Sun, Nov 1 \u00b7 1:30 AM GMT\u22127 \u2013 2:30 AM"')
  })

  it('a tall card whose two endpoints are both ambiguous keeps each endpoint with its own offset as separate unbroken units', () => {
    const both = item({ id: 'both', startsAt: '2026-11-01T08:00:00.000Z', endsAt: '2026-11-01T09:45:00.000Z' })
    const markup = html({ date: FALL, items: [both] })
    expect(markup).toContain('<span class="whitespace-nowrap">1 AM GMT\u22127 \u2013</span> <span class="whitespace-nowrap">1:45 AM GMT\u22128</span>')
  })

  it('a short or narrow cross-fold card shows no truncated range at all: it carries data-range=detail and keeps its full range in the accessible name; the block geometry is unchanged', () => {
    const m = model({ date: FALL, items: [crossing] })
    const markup = html({ date: FALL, items: [crossing] })
    expect(markup).toContain('data-range="detail"')
    const card = /<li[^>]*data-key="cross"[\s\S]*?<\/li>/.exec(markup)![0]
    expect(card.replace(/aria-label="[^"]*"/, '').replace(/title="[^"]*"/, '')).not.toContain('GMT')
    expect(card).toContain('aria-label="Maya \u00b7 Clinic \u00b7 Sun, Nov 1 \u00b7 1:30 AM GMT\u22127 \u2013 1 AM GMT\u22128"')
    expect(rectOf(0, m.items[0], WEEK_HOUR_PX).height).toBe(14)
  })

  it('two overlapping cross-fold items share lanes, so both move their range to the detail', () => {
    const other = item({ id: 'other', startsAt: '2026-11-01T08:40:00.000Z', endsAt: '2026-11-01T10:40:00.000Z' })
    const markup = html({ date: FALL, items: [crossing, other] })
    expect(markup.match(/data-range="detail"/g)).toHaveLength(2)
  })

  it('normal cards keep the single-line truncating range exactly as before', () => {
    const markup = html({ date: PLAIN, items: [item({ id: 'n', startsAt: '2026-12-04T18:00:00.000Z', endsAt: '2026-12-04T19:00:00.000Z' })] })
    expect(markup).toContain('data-range="inline"')
    expect(markup).toContain('<span class="block truncate text-emerald-pearl-text-on-white">10\u201311 AM</span>')
  })

  it('a passive Busy block in detail mode has no usable full range detail: it is reported as a mounting blocker, never given a new gesture or an AX-only fallback', () => {
    const passive: BlockLike = { id: 'blk', startsAt: '2026-11-01T08:30:00.000Z', endsAt: '2026-11-01T09:00:00.000Z' }
    const m = model({ date: FALL, blocks: [passive], items: [crossing], hrefOf: () => '/sessions/cross' })
    const modeOf = (g: Parameters<typeof itemRangeMode>[1]) => itemRangeMode(m, g, { id: g.id, lane: 0, lanes: 1 })
    expect(detailBlockers(m, modeOf)).toEqual(m.busy.map((b) => b.id))
    expect(detailBlockers(m, modeOf)).toHaveLength(1)
    expect(detailBlockers(model({ date: PLAIN, blocks: [{ id: 'b', startsAt: '2026-12-04T22:00:00.000Z', endsAt: '2026-12-04T23:00:00.000Z' }] }), () => 'inline')).toEqual([])
    expect(rangeParts(dayFrame(FALL, LA), 90, 120).ambiguous).toBe(true)
  })
})

describe('selection and focus rules for the later interactive layer (pure; no DOM harness exists in this repo)', () => {
  const slot = { date: PLAIN, startMin: 600, endMin: 660 }

  it('keeps the slot through menu, sheet, nested steps and validation, and clears it only on dismiss or a context change', () => {
    let s: SelectionState = NO_SELECTION
    s = selectionReducer(s, { type: 'pick-empty', slot })
    expect(s).toEqual({ slot, surface: 'menu' })
    s = selectionReducer(s, { type: 'menu-choose' })
    expect(s).toEqual({ slot, surface: 'sheet' })
    s = selectionReducer(s, { type: 'pick-empty', slot: { ...slot, startMin: 900, endMin: 960 } })
    expect(s.slot).toEqual(slot)
    expect(selectionReducer(s, { type: 'dismiss' })).toEqual(NO_SELECTION)
    expect(selectionReducer(s, { type: 'context-change' })).toEqual(NO_SELECTION)
  })

  it('returns focus to the trigger only while it is still visible and focus is inside the surface or lost, and never steals valid outside focus', () => {
    expect(focusAfterClose({ triggerStillVisible: true, focusInsideSurface: true, focusOnBody: false })).toBe('trigger')
    expect(focusAfterClose({ triggerStillVisible: true, focusInsideSurface: false, focusOnBody: true })).toBe('trigger')
    expect(focusAfterClose({ triggerStillVisible: true, focusInsideSurface: false, focusOnBody: false })).toBe('leave')
    expect(focusAfterClose({ triggerStillVisible: false, focusInsideSurface: true, focusOnBody: false })).toBe('leave')
  })

  it('roving focus moves within the keys, clamps at the ends and keeps the tab stop across a re-render when the key survives', () => {
    const keys = ['a', 'b', 'c']
    expect(rovingNext(keys, 'a', 'ArrowDown')).toBe('b')
    expect(rovingNext(keys, 'c', 'ArrowDown')).toBe('c')
    expect(rovingNext(keys, 'a', 'ArrowUp')).toBe('a')
    expect(rovingNext(keys, null, 'ArrowDown')).toBe('a')
    expect(rovingNext(keys, null, 'ArrowUp')).toBe('c')
    expect(rovingNext(keys, 'b', 'Home')).toBe('a')
    expect(rovingNext(keys, 'b', 'End')).toBe('c')
    expect(rovingNext([], 'a', 'ArrowDown')).toBeNull()
  })
})

describe('source pins: foundation only, off the real route, no writes, no invented availability, never the viewer zone', () => {
  const read = async (dir: string) => {
    const { readFileSync, readdirSync } = await import('fs')
    return readdirSync(dir).map((name) => ({ name: `${dir}/${name}`, src: readFileSync(`${dir}/${name}`, 'utf8') }))
  }

  it('only the Calendar page imports the grid, and it takes over only when the server reports writes allowed and a revision, so today’s Calendar stays mounted until then', async () => {
    const { readFileSync, readdirSync, statSync } = await import('fs')
    const { join } = await import('path')
    const files: string[] = []
    const walk = (dir: string) => {
      for (const n of readdirSync(dir)) {
        const p = join(dir, n)
        if (statSync(p).isDirectory()) walk(p)
        else if (/\.(ts|tsx)$/.test(n)) files.push(p)
      }
    }
    walk('src/app')
    walk('src/components')
    expect(files.filter((f) => !f.startsWith('src/components/calendar-grid/') && /calendar-grid/.test(readFileSync(f, 'utf8')))).toEqual(['src/app/(app)/calendar/page.tsx', 'src/components/calendar-list/calendar-content.tsx'])
    const gridImports = (path: string) => [...readFileSync(path, 'utf8').matchAll(/from '(@\/(?:components|lib)\/calendar-grid\/[^']+)'/g)].map((m) => m[1]).sort()
    expect(gridImports('src/components/calendar-list/calendar-content.tsx')).toEqual(['@/components/calendar-grid/day-grid', '@/components/calendar-grid/look', '@/lib/calendar-grid/frame', '@/lib/calendar-grid/geometry', '@/lib/calendar-grid/model'])
    expect(gridImports('src/lib/calendar-days.ts')).toEqual(['@/lib/calendar-grid/frame', '@/lib/calendar-grid/model'])
    const page = readFileSync('src/app/(app)/calendar/page.tsx', 'utf8')
    expect(page).toContain("typeof read.revision === 'number'")
    expect(page).toContain('gridPermissions(ready.meta).mountable')
    expect(page).toContain('{grid ?? list}')
  })

  it('the pure foundation files import no command, hook, write or server module and never mention the whole-week or time-off writes', async () => {
    const exempt = ['availability-client.ts', 'read.ts', 'controller.ts', 'calendar-grid.tsx', 'availability-sheet.tsx']
    for (const { name, src } of [...(await read('src/lib/calendar-grid')), ...(await read('src/components/calendar-grid'))]) {
      if (exempt.some((e) => name.endsWith(e))) continue
      expect(src, name).not.toMatch(/from '@\/server|useCommand|useState|useEffect|fetch\(|hours\.set|timeOff|setHours|addTimeOff|removeTimeOff|'use client'|"use client"/)
    }
  })

  it('the wire and interaction files take only types from the server, never the whole-week or time-off writes, and the only wire file posts only the availability read and the four availability writes', async () => {
    const files = [...(await read('src/lib/calendar-grid')), ...(await read('src/components/calendar-grid'))]
    for (const name of ['availability-client.ts', 'read.ts', 'controller.ts', 'calendar-grid.tsx', 'availability-sheet.tsx']) {
      const { src } = files.find((f) => f.name.endsWith(name))!
      expect(src, name).not.toMatch(/^import (?!type).*from '@\/server/m)
      expect(src, name).not.toMatch(/hours\.set|timeOff|setHours|addTimeOff|removeTimeOff|hours\.get/)
      if (name !== 'availability-client.ts') expect(src, name).not.toMatch(/fetch\(|apiUrl|\/api\/commands/)
    }
    const wire = files.find((f) => f.name.endsWith('availability-client.ts'))!.src
    expect([...wire.matchAll(/\b(addAvailability|blockTime|editAvailability|listAvailability|removeAvailability)\b/g)].map((m) => m[1]).filter((v, i, all) => all.indexOf(v) === i).sort()).toEqual(['addAvailability', 'blockTime', 'editAvailability', 'listAvailability', 'removeAvailability'])
  })

  it('the model never reads provider hours, time off or Find results to decide availability: it only draws fragments it is given', async () => {
    const model = (await read('src/lib/calendar-grid')).find((f) => f.name.endsWith('model.ts'))!
    expect(model.src).not.toMatch(/weekday|provider_hours|findPage|openTimes|repeat/i)
  })

  it('no file reads the viewer or process zone, and string instants are parsed only by the strict parser', async () => {
    for (const { name, src } of [...(await read('src/lib/calendar-grid')), ...(await read('src/components/calendar-grid'))]) {
      expect(src, name).not.toMatch(/getTimezoneOffset|resolvedOptions|toLocale|DateTimeFormat\(\)|Intl\.DateTimeFormat\((?!['"]en-US)/)
      if (!name.endsWith('instant.ts')) {
        expect(src, name).not.toMatch(/Date\.parse\(/)
        expect(src, name).not.toMatch(/new Date\((startsAt|endsAt|item\.|block\.|fragment\.|value)/)
      }
    }
  })
})
