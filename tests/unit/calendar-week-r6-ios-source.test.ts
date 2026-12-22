import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

// Source pins for the r6 p.3 Calendar Week appearance (i-cal-week). These are static pins, not a compile or a render result.
const read = (name: string) => readFileSync(`ios-native/Vamoverse/${name}`, 'utf8')
const part = (text: string, from: string, to: string) => {
  const start = text.indexOf(from)
  expect(start, from).toBeGreaterThan(-1)
  const end = text.indexOf(to, start + from.length)
  expect(end, to).toBeGreaterThan(start)
  return text.slice(start, end)
}
const count = (text: string, token: string) => text.split(token).length - 1

const grid = read('CalendarDayGrid.swift')
const coach = read('CoachCalendar.swift')
const readOnly = read('CalendarReadOnlyViews.swift')
const week = part(grid, 'struct WeekGridCanvas: View {', 'struct CalendarDayGridScreen: View {')
const route = part(coach, 'struct CalendarWeekScreen: View {', 'struct CancelDayLink: View {')
const readOnlyWeekAt = readOnly.indexOf('struct ReadOnlyWeekView: View {')
const readOnlyWeek = readOnly.slice(readOnlyWeekAt)

describe('Calendar Week: shared Sage & Mint grid ink', () => {
  it('uses Hairline for ordinary hour dividers without changing the current-time ring', () => {
    const ink = part(grid, 'enum GridInk {', 'struct DayGridMenuAction')
    expect(ink).toContain('static func line(_ ep: Bool) -> Color { ep ? EP.hairline : Color.secondary.opacity(0.25) }')
    expect(ink).toContain('static func ring(_ ep: Bool) -> Color { ep ? EP.green : Color.accentColor }')
    expect(count(grid, 'Rectangle().fill(GridInk.line(epActive))')).toBe(2)
    expect(count(readOnly, 'Rectangle().fill(GridInk.line(epActive))')).toBe(2)
  })
})

describe('Calendar Week: coach grid (WeekGridCanvas)', () => {
  it('paints Hairline dividers, a white gutter and a plain two-line day header inside the foundation, and keeps fallback colors otherwise', () => {
    expect(week).toContain('@Environment(\\.epActive) private var epActive')
    expect(week).toContain('.foregroundStyle(GridInk.gutter(epActive))')
    expect(week).toContain('Rectangle().fill(GridInk.line(epActive)).frame(width: width, height: 1)')
    expect(week).toContain('.background(epActive ? EP.white : Color.clear)')
    expect(week).toContain('if epActive { Rectangle().fill(EP.hairline).frame(width: 1).accessibilityHidden(true) }')
    expect(week).toContain('Text(parts.dow)')
    expect(week).toContain('Text(parts.day)')
    expect(week).toContain('return isToday(column) ? EP.green : EP.ink')
    expect(week).toContain('private func isToday(_ column: WeekColumn) -> Bool { column.day.day.frame.start <= now && now < column.day.day.frame.end }')
  })

  it('does not use the legacy Calendar palette, hard-coded hexes or a forced color scheme in the mounted grid file', () => {
    for (const banned of ['CalendarPalette', 'calendarListStyle', 'calendarRowBackground', 'calendarHeaderCase', 'CalendarInkStyle', 'CalendarMutedStyle', 'CalendarDayTitleStyle', 'preferredColorScheme', 'Color(hex: 0x', 'Color(red:']) {
      expect(week.includes(banned), banned).toBe(false)
    }
  })

  it('keeps the shared gutter outside the week columns, one column per model column, the shared entry view and the same accessibility identifiers', () => {
    expect(week).toContain('ForEach(week.columns) { column in columnView(column, width: columnWidth) }')
    expect(week).toContain('onWeekSwipe?(1)')
    expect(week).toContain('onWeekSwipe?(-1)')
    expect(week).toContain('Button { onDayTap?(column.date) }')
    expect(week).not.toContain('ScrollView(.horizontal, showsIndicators: false)')
    expect(week).toContain('GridEntryView(entry: weekEntry.entry')
    for (const id of ['calendar.weekGrid', 'calendar.weekHeader.\\(column.date)']) expect(week).toContain(`"${id}"`)
    expect(week).toContain('.accessibilityAddTraits(.isHeader)')
    expect(count(week, 'GridMenuView(')).toBe(1)
  })
})

describe('r6 Calendar Week: pushed route (CalendarWeekScreen)', () => {
  it('is one Emerald hero with the range control over one white sheet and shows the system Back', () => {
    expect(route).toContain('EPScreen(controls: {')
    expect(route).toContain('.epNavigationBar()')
    expect(route).toContain('.navigationBarTitleDisplayMode(.inline)')
    expect(route).not.toContain('.navigationBarBackButtonHidden')
    expect(route).not.toContain('toolbar(.hidden')
    for (const legacy of ['calendarListStyle', 'calendarRowBackground', 'calendarHeaderCase', 'CalendarDayTitleStyle', 'CalendarMutedStyle', 'safeAreaInset', '.background(.bar)']) {
      expect(route.includes(legacy), legacy).toBe(false)
    }
  })

  it('keeps previous/next/title identifiers and labels, the 44pt targets, Cancel day, Add and the empty-day copy', () => {
    for (const token of ['"Previous week"', '"Next week"', '"week.previous"', '"week.next"', '"week.title"', 'Labels.shared.coachCalendar("free")', 'CancelDayLink(date: day.date)', 'CoachAddMenu(date: start.date, time: start.time)', '.textCase(nil)']) {
      expect(route, token).toContain(token)
    }
    expect(count(route, '.frame(width: 44, height: 44)')).toBe(2)
    expect(route).toContain('shown = CalendarDates.add(-7, to: week)')
    expect(route).toContain('shown = CalendarDates.add(7, to: week)')
  })

  it('uses hairline rows and role colors from the foundation, and today is Emerald bold', () => {
    expect(route).toContain('ForEach(day.items) { item in CalendarItemRow(item: item).epRow() }')
    expect(route).toContain('Text(Labels.shared.coachCalendar("free")).epText(.secondary).epRow()')
    expect(route).toContain('Text(day.title).fontWeight(day.isToday ? .bold : .regular).epText(day.isToday ? .accent : .secondary)')
    expect(route).toContain('Text(data.title).font(.headline).epText(.primary)')
  })
})

describe('Calendar Week: read-only roles (ReadOnlyWeekView)', () => {
  it('draws Hairline hour dividers and gutter edge, a white gutter with readable labels and a Mint Tint Today header inside the foundation only', () => {
    expect(readOnlyWeek).toContain('@Environment(\\.epActive) private var epActive')
    expect(readOnlyWeek).toContain('if epActive { hourLines(model) }')
    expect(readOnlyWeek).toContain('Rectangle().fill(GridInk.line(epActive)).frame(height: 1).frame(height: ReadOnlyGrid.weekHourHeight, alignment: .top)')
    expect(readOnlyWeek).toContain('.font(.system(size: epActive ? 10 : 9)).foregroundStyle(GridInk.gutter(epActive))')
    expect(readOnlyWeek).toContain('.background(headerFill(day.isToday), in: RoundedRectangle(cornerRadius: 8))')
    expect(readOnlyWeek).toContain('.background(epActive ? EP.white : Color.clear)')
    expect(readOnlyWeek).toContain('if epActive { Rectangle().fill(EP.hairline).frame(width: 1) }')
    expect(readOnlyWeek).toContain('private func headerFill(_ isToday: Bool) -> Color { epActive && isToday ? EP.tintMint : Color.clear }')
    expect(readOnlyWeek).toContain('if epActive { return isToday ? EP.green : EP.ink }')
    expect(readOnlyWeek).toContain('if epActive { return Color.clear }')
  })

  it('keeps the read-only boundary: no editing, no provider commands and no destination navigation', () => {
    for (const banned of ['CalendarDayGridScreen', 'Availability', 'availability', 'Menu', 'onTapGesture', 'LongPressGesture', 'confirm', 'Toasts', 'toasts', '.run(', 'api.', 'navigator.open(']) {
      expect(readOnlyWeek.includes(banned), banned).toBe(false)
    }
    expect(readOnlyWeek).toContain('let next = hop(7)')
    for (const id of ['calendar.readonly.weekGrid', 'calendar.week.day.', 'calendar.week.fallback.', 'calendar.week.empty']) expect(readOnlyWeek).toContain(id)
  })

  it('does not draw available occurrences the server marks past (409 target_past mirror)', () => {
    const grid = read('CalendarDayGrid.swift')
    const kit = readFileSync('ios-native/VamoKit/Sources/VamoKit/DayGridLayout.swift', 'utf8')
    expect(kit).toContain('public enum GridLiveness')
    expect(kit).toContain('public static func isLive(kind: GridEntryKind, start: Date, end: Date, timeZoneId: String, now: Date) -> Bool')
    expect(grid).toContain('GridLiveness.isLive(kind: $0.kind, start: $0.start, end: $0.end, timeZoneId: model.timezone, now: Business.now())')
    expect(grid).toContain('GridLiveness.isLive(kind: $0.entry.kind, start: $0.entry.start, end: $0.entry.end, timeZoneId: week.timezone, now: Business.now())')
  })

  it('builds Day empty-slot targets on the app clock like Week (fix-#2 Day dead-slot regression)', () => {
    const grid = read('CalendarDayGrid.swift')
    expect(grid).toContain('emptySlots(entries: layout.layout.entries, now: Business.now(), timeZoneId: model.providerTimezone ?? Business.timeZone.identifier)')
    expect(grid).not.toContain('emptySlots(entries: layout.layout.entries, now: Date())')
  })

  it('lands the day header stack on the locked frames: 4pt day bottom pad, 11pt week pad for grid 232, 6pt strip gap, 8pt marks (01, fix-#5 follow-up)', () => {
    const grid = read('CalendarDayGrid.swift')
    expect(grid).toContain('}, bottomPadding: view == .day ? 4 : 11)')
    expect(grid).toContain('VStack(alignment: .leading, spacing: 6) {')
    expect(read('CalendarWeekStrip.swift')).toContain('Text(hasMarks(day) ? "•" : " ").font(.system(size: 8))')
  })
})

describe('6.5 Calendar Week/List header spacing (build #4)', () => {
  it('holds the Week sheet 10pt below the band without moving the green region', () => {
    const grid = read('CalendarDayGrid.swift')
    expect(grid).toContain('.padding(.top, 10)')
  })
  it('starts List section headers flush (no top pad)', () => {
    expect(read('CalendarAgendaViews.swift')).toContain('.frame(maxWidth: .infinity, alignment: .leading).padding(.top, 0)')
  })
})

describe('6.5 Calendar List/Week header spacing (build #6)', () => {
  it('pulls the agenda List up 16pt so first header ink lands on the mock', () => {
    expect(read('CalendarAgendaViews.swift')).toContain('.listStyle(.plain)\n                        .padding(.top, -16)')
  })
  it('holds the Week sheet 10pt below the band without moving the green region', () => {
    const grid = read('CalendarDayGrid.swift')
    expect(grid).toContain('.padding(.top, 10)')
  })
})

describe('6.5 Calendar List first-row spacing (build #8)', () => {
  it('pulls only the first section header bottom up 8pt, keeping header ink and row pitch', () => {
    const views = read('CalendarAgendaViews.swift')
    expect(views).toContain('ForEach(Array(days.enumerated()), id: \\.element.id) { index, day in')
    expect(views).toContain('.padding(.top, 0).padding(.bottom, index == 0 ? -8 : 0).background(EP.white)')
    expect(views).not.toContain('epRowInset - 8')
    expect(views).toContain('EdgeInsets(top: epActive ? 0 : 4, leading: 16, bottom: epActive ? rowBottomPad : 4, trailing: 16)')
  })
})

describe('6.5 Calendar List row pitch (build #9)', () => {
  it('adds List-only bottom spacing so pitch lands on the mock, first item unmoved', () => {
    const views = read('CalendarAgendaViews.swift')
    expect(views).toContain('var rowBottomPad: CGFloat = 0')
    expect(views).toContain('bottom: epActive ? rowBottomPad : 4')
    expect(views).toContain('notes: [:], rowBottomPad: 15')
  })
  it('leaves the shared row surface and header cuts untouched', () => {
    const views = read('CalendarAgendaViews.swift')
    expect(views).toContain('.padding(.bottom, index == 0 ? -8 : 0)')
    expect(views).not.toContain('epRowInset - ')
    expect(views).not.toContain('epRowInset+')
  })
})
