import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const edit = readFileSync('ios-native/Vamoverse/EditProfileScreen.swift', 'utf8')
const helper = readFileSync('ios-native/VamoKit/Sources/VamoKit/CourtRename.swift', 'utf8')

describe('Edit profile Home courts opens the shared courts page (release 6.5 #277 follow-up)', () => {
  it('routes the courts row to the shared page instead of an inline editor', () => {
    expect(edit).toContain('EditProfileSwitchRow(title: "Home courts"')
    expect(edit).toContain('navigator.open(.coachingCourts, isProvider: isProvider)')
    expect(edit).not.toContain('RenameCourtSheet')
    expect(edit).not.toContain('FindCourtSheet')
  })

  it('reuses the Home-courts rename call, leaving the court unchanged on empty input', () => {
    expect(helper).toContain('guard !trimmed.isEmpty else { return nil }')
    expect(helper).toContain('CourtInput(name: trimmed, address: court.address')
  })
})
