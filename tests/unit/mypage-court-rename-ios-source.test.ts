import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const edit = readFileSync('ios-native/Vamoverse/MyPageEditScreen.swift', 'utf8')
const helper = readFileSync('ios-native/VamoKit/Sources/VamoKit/CourtRename.swift', 'utf8')

describe("Edit page court Edit opens the Rename court sheet (release 6.5 #277)", () => {
  it('routes per-court Edit to the rename sheet instead of the courts manager', () => {
    expect(edit).toContain('onRename: { renameCourt = court }') // item 7: tap row
    expect(edit).toContain('.sheet(item: $renameCourt) { court in')
    expect(edit).toContain('RenameCourtSheet(court: court)')
    expect(edit).not.toContain('onEdit: { navigator.open(.calendarCourts, isProvider: true) },')
  })

  it('matches the mock sheet: Rename court title, Court field with Court or park placeholder, Save', () => {
    expect(edit).toContain('FormField("Court", text: $name, prompt: "Court or park", identifier: "mypageEdit.courtName"')
    expect(edit).toContain('.navigationTitle(CoachingChrome.renameTitle)')
    expect(edit).toContain('CourtRename.renameInput(court: court, name: name)')
    expect(edit).toContain('.accessibilityIdentifier("mypageEdit.courtRename.save")')
  })

  it('reuses the Home-courts rename call, leaving the court unchanged on empty input', () => {
    expect(helper).toContain('guard !trimmed.isEmpty else { return nil }')
    expect(helper).toContain('CourtInput(name: trimmed, address: court.address')
    expect(edit).toContain('try await session.api.run(.changeCourt, input)')
  })
})
