import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const detail = readFileSync('ios-native/Vamoverse/StudentScreen.swift', 'utf8')
const models = readFileSync('ios-native/VamoKit/Sources/VamoKit/ProviderCommands.swift', 'utf8')

describe('Student page redesign (78-3-P2, sheet 2 P2)', () => {
  it('puts a 44pt Edit pill beside PROGRESS and drops the giant Set levels button', () => {
    expect(detail).toContain('Text("Progress").font(.headline)')
    expect(detail).toContain('Text("Edit").fontWeight(.semibold).frame(minWidth: 88, minHeight: 44)')
    expect(detail).toContain('.buttonStyle(EPButtonStyle(role: .outlined, fillsWidth: false))')
    expect(detail).toContain('Button { levelsShown = true }')
    expect(detail).not.toContain('Text(ProgressRadar.setLevelsTitle)')
  })

  it('renders upcoming rows with kind badges, chevrons and See all', () => {
    expect(detail).toContain('Text("Upcoming").font(.headline)')
    expect(detail).toContain('struct StudentUpcomingRow: View')
    expect(detail).toContain('KindBadge(kind: row.kind)')
    expect(detail).toContain('Text(StudentScreen.upcomingWhen(row.whenText))')
    expect(detail).toContain('Image(systemName: "chevron.right")')
    expect(detail).toContain('ForEach(Array(coming.rows.prefix(3)))')
    expect(detail).toContain('Text("See all")')
    expect(detail).toContain('.accessibilityIdentifier("student.comingAll")')
    expect(detail).not.toContain('StudentScreen.dotColor')
    expect(detail).toContain('NavigationLink(value: AppLink.manageSession(id: row.sessionId))')
  })

  it('paints every kind badge with the Calendar colour and icon', () => {
    expect(detail).toContain('SessionKindPaint.key(kind: kind) ?? "lesson"')
    expect(detail).toContain('KindStyle.typeFillInk(key)')
    expect(detail).toContain('AddMenuCopy.icon(for: key, fallback: "person.3")')
    expect(models).toContain('public let kind: String?')
  })

  it('shows one Mark paid action per open payment row only while money is owed', () => {
    expect(detail).toContain('Text("Payments").font(.headline)')
    expect(detail).toContain('if let rows = student.notPaid?.rows, !rows.isEmpty {')
    expect(detail).toContain('action.emphasis = RowAction.Emphasis.primary')
    expect(detail).toContain('RowActionBar(actions: [action], inlineLimit: 1)')
    expect(detail).toContain('.accessibilityIdentifier("student.payments")')
    expect(detail).not.toContain('.accessibilityIdentifier("student.owes")')
  })
})
