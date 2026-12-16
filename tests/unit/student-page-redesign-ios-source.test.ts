import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const detail = readFileSync('ios-native/Vamoverse/StudentScreen.swift', 'utf8')
const models = readFileSync('ios-native/VamoKit/Sources/VamoKit/ProviderCommands.swift', 'utf8')

describe('Student page redesign (78-3-P2, sheet 2 P2)', () => {
  it('puts a 44pt Edit pill beside PROGRESS and drops the giant Set levels button', () => {
    expect(detail).toContain('Text(ProgressRadar.sectionTitle.uppercased())')
    expect(detail).toContain('Text("Edit").fontWeight(.semibold).frame(minWidth: 88, minHeight: 44)')
    expect(detail).toContain('.buttonStyle(EPButtonStyle(role: .outlined, fillsWidth: false))')
    expect(detail).toContain('Button { levelsShown = true }')
    expect(detail).not.toContain('Text(ProgressRadar.setLevelsTitle)')
  })

  it('renders compact aligned UPCOMING rows with type dots, chevrons and See all', () => {
    expect(detail).toContain('SageHeader("UPCOMING")')
    expect(detail).toContain('struct StudentUpcomingRow: View')
    expect(detail).toContain('Text(StudentScreen.upcomingWhen(row.whenText))')
    expect(detail).toContain('.frame(width: StudentScreen.upcomingDateWidth, alignment: .leading)')
    expect(detail).toContain('Circle().fill(StudentScreen.dotColor(kind: row.kind))')
    expect(detail).toContain('Image(systemName: "chevron.right")')
    expect(detail).toContain('ForEach(Array(coming.rows.prefix(3)))')
    expect(detail).toContain('Text("See all")')
    expect(detail).toContain('.accessibilityIdentifier("student.comingAll")')
    expect(detail).toContain('Text("Group")')
    expect(detail).toContain('Text("Clinic / Private")')
    expect(detail).toContain('NavigationLink(value: AppLink.manageSession(id: row.sessionId))')
  })

  it('colors group dots purple and everything else lesson blue', () => {
    expect(detail).toContain('(kind == "group" || kind == "semi_private") ? Color(hex: 0x6B3FA0) : Color(hex: 0x1F5FA8)')
    expect(models).toContain('public let kind: String?')
  })

  it('shows one Owes card with a green Mark paid pill only while money is owed', () => {
    expect(detail).toContain('if let notPaid = student.notPaid, notPaid.amountCents > 0 {')
    expect(detail).toContain('Text("Owes \\(VamoFormat.money(notPaid.amountCents))")')
    expect(detail).toContain('action.emphasis = RowAction.Emphasis.primary')
    expect(detail).toContain('RowActionBar(actions: [action], inlineLimit: 1)')
    expect(detail).toContain('.accessibilityIdentifier("student.owes")')
    expect(detail).not.toContain('SageHeader(student.notPaid?.text ?? "")')
  })
})
