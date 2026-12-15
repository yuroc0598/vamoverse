import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

// Item 5 v2: List type filter incl. gate rejects (1)-(4).
const app = (n: string) => readFileSync(`ios-native/Vamoverse/${n}`, 'utf8')
const kit = (n: string) => readFileSync(`ios-native/VamoKit/Sources/VamoKit/${n}`, 'utf8')

describe('type filter', () => {
  it('VamoKit decodes kindDetail + priceCents and filters by contract', () => {
    const ka = kit('CalendarAgenda.swift')
    expect(ka).toContain('public let kindDetail: String?')
    expect(ka).toContain('public let priceCents: Int?')
    expect(ka).toContain('case .private: item.kindDetail == "private"')
    expect(ka).toContain('case .group: item.kind == "group"')
    expect(ka).toContain('case .hitting: item.kind == "hitting" && (item.priceCents ?? 0) > 0')
    expect(ka).toContain('case .camp: item.kind == "camp"')
    expect(ka).toContain('case .tournament: item.kind == "tournament"')
    expect(ka).toContain('matching type: CalendarTypeFilter = .all')
  })
  it('caret only when unfiltered; AX reads Show: <label>; 44pt hit, 31pt visual; native Menu with checkmark', () => {
    const views = app('CalendarAgendaViews.swift')
    expect(views).toContain('if filter == .all')
    expect(views).toContain('.accessibilityLabel("Show: \\(filter.label)")')
    expect(views).toContain('.frame(minWidth: 44, minHeight: 44)')
    expect(views).toContain('Menu {')
    expect(views).toContain('Label(option.label, systemImage: "checkmark")')
    expect(views).not.toContain('.confirmationDialog("Filter by type"')
    expect(views).not.toContain('Button("Cancel", role: .cancel)')
    expect(views).toContain('.accessibilityIdentifier("calendar.typeFilter")')
  })
  it('type chip pins trailing outside the person-chip scroll, list only', () => {
    const views = app('CalendarAgendaViews.swift')
    expect(views).toContain('ScrollView(.horizontal, showsIndicators: false)')
    expect(views).toContain('CalendarTypeChip(filter: typeFilter, minHeight: minHeight)')
    const bar = views.slice(views.indexOf('struct AgendaChipBar'), views.indexOf('struct CalendarTypeChip'))
    expect(bar.indexOf('CalendarTypeChip(filter: typeFilter')).toBeGreaterThan(bar.indexOf('.accessibilityIdentifier("calendar.chips")'))
    expect(bar).not.toContain('confirmationDialog')
    const cc = app('CoachCalendar.swift')
    expect(cc).toContain('@State private var typeFilter = CalendarTypeFilter.all')
    expect(cc).toContain('scrollToken: todayStamp, typeFilter: $typeFilter)')
    const home = app('HomeScreen.swift')
    expect(home).toContain('@State private var typeFilter = CalendarTypeFilter.all')
    expect(home).toContain('AgendaChipBar(scope: scope, choice: $choice, typeFilter: $typeFilter)')
    expect(home).toContain('notes: notes(data), typeFilter: typeFilter)')
  })
})
