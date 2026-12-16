import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const calendar = readFileSync('ios-native/Vamoverse/CoachCalendar.swift', 'utf8')

describe('Native overflow frames: calendar add menu and invite sent', () => {
  it('uses line icons for the calendar add menu without changing its structure or wording (frame 101)', () => {
    const menu = calendar.slice(calendar.indexOf('struct AddMenuCopy'), calendar.indexOf('struct KindStyle'))
    expect(menu).toContain('case "lesson": return Self.lessonIconName')
    expect(menu).toContain('if UIImage(systemName: "tennis.racket") != nil { return "tennis.racket" }')
    expect(menu).toContain('return "figure.tennis"')
    expect(menu).toContain('case "hitting": return "tennisball"')
    expect(menu).toContain('case "camp": return "tent"')
    expect(menu).toContain('case "tournament": return "trophy"')
    expect(menu).toContain('fallback.replacingOccurrences(of: ".fill", with: "")')
    expect(calendar).toContain('AddMenuCopy.label(for: item.key, fallback: item.label)')
  })

  it('presents the add menu as a 242pt arrowless card under the plus with 44pt rows and footnote icons (frame 101)', () => {
    expect(calendar).toContain('@State private var menuRequest: CoachMenuRequest?')
    expect(calendar).toContain('struct CoachAddMenuCard: View')
    expect(calendar).toContain('.overlay(alignment: .topTrailing) {')
    expect(calendar).toContain('.frame(width: 205)')
    expect(calendar).toContain('.padding(.trailing, 29)')
    expect(calendar).toContain('.padding(.vertical, 4)')
    expect(calendar).toContain('.offset(y: coachMenuCardTop)')
    expect(calendar).not.toContain('showingMenu')
    expect(calendar).not.toContain('.presentationCompactAdaptation(.popover)')
    expect(calendar).toContain('.frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)')
    expect(calendar).toContain('HStack(spacing: 7) {')
    expect(calendar).toContain('.font(.footnote)')
    expect(calendar).not.toMatch(/\bMenu \{/)
  })

  it('paints the add menu above the grid and renders every server item hittable (fix-#2 Lesson regression)', () => {
    expect(calendar).toContain('CoachAddMenuCard(')
    expect(calendar).toContain('onMenuRequest((date, time))')
    expect(calendar).toContain('onPick: { navigator.open($0, isProvider: true) }')
    expect(calendar).toContain('ForEach(Array(items.enumerated()), id: \\.element.key)')
    expect(calendar).toContain('accessibilityIdentifier("calendar.add.\\(item.key)")')
  })

  it('defaults New lesson to the viewed day by tagging the header + with the current anchor (functional 5, frames 01/115/98/99)', () => {
    expect(calendar).toContain('CoachAddMenu(date: tab == .week ? CalendarDates.startOfWeek(current) : current, framed: true)')
    expect(calendar).toContain('{ date, time in menuRequest = CoachMenuRequest(date: date, time: time) }')
  })

  it('lands the calendar header rows on the locked frames: chips 139, strip labels 188, date 231, grid 282 (01/115/98/99, 02, 03/102, 04)', () => {
    const look = readFileSync('ios-native/Vamoverse/CalendarAgendaLook.swift', 'utf8')
    expect(look).toContain('var minHeight: CGFloat = 31')
    expect(look).not.toContain('epChipLook')
    const host = readFileSync('ios-native/Vamoverse/CoachScopeHost.swift', 'utf8')
    expect(host).toContain('.padding(.top, 5)')
    expect(host).toContain('EPGreenRegion(content: { AgendaChipBar(scope: scope, choice: $choice, minHeight: 34) }, bottomPadding: 6)')
    const day = readFileSync('ios-native/Vamoverse/CalendarDayGrid.swift', 'utf8')
    expect(day).toContain('}, bottomPadding: view == .day ? 4 : 11)')
    const views = readFileSync('ios-native/Vamoverse/CalendarAgendaViews.swift', 'utf8')
    expect(views).toContain('EPGreenRegion(content: { AgendaChipBar(scope: scope, choice: $choice, typeFilter: typeFilter) }, bottomPadding: 12)')
    const roHost = readFileSync('ios-native/Vamoverse/CalendarReadOnlyHost.swift', 'utf8')
    expect(roHost).toContain('AgendaChipBar(scope: scope, choice: $choice)')
    expect(views).toContain('}, bottomPadding: 10)')
  })

  it('hugs the selected day tile to its content instead of filling the strip row (01 tile 44x34 containing weekday + number)', () => {
    const strip = readFileSync('ios-native/Vamoverse/CalendarWeekStrip.swift', 'utf8')
    expect(strip).toContain('.padding(.horizontal, 6)')
    expect(strip).toContain('.frame(width: 44, height: 34)')
    expect(strip).not.toContain('.frame(height: 32, alignment: .top)')
    expect(strip).toContain('Text(letters[index]).font(.caption2).lineLimit(1).fixedSize(horizontal: true, vertical: false)')
    expect(strip).toContain('.background(chosen ? EP.green : Color.clear')
  })

  it('drops the header bottom pad on the calendar green block so the chips row lands on the frame (fix-#5 01)', () => {
    expect(calendar).toContain('}, bottomPadding: 0)')
    expect(readFileSync('ios-native/Vamoverse/EmeraldPearl.swift', 'utf8')).toContain('.padding(.bottom, bottomPadding ?? EmeraldPearl.Geometry.controlsBottom)')
  })
})
