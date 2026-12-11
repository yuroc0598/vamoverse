import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

// Source pins (277a): Edit-my-page '+ Add a court' opens the shared Find-a-court
// sheet (search + preview + Add-to-home + Use), not the courts checklist.
const app = (name: string) => readFileSync(`ios-native/Vamoverse/${name}`, 'utf8')

describe('edit page find-a-court (277a)', () => {
  it('add button presents the shared find sheet and reloads on save', () => {
    const screen = app('MyPageEditScreen.swift')
    expect(screen).toContain('Button { findingCourt = true }')
    expect(screen).toContain('FindCourtSheet(scope: "mypageEdit"')
    expect(screen).not.toContain('navigator.open(.calendarCourts, isProvider: true) } label: {')
  })
  it('find sheet is shared (not a copy) with the home-courts save path', () => {
    const picker = app('CourtPicker.swift')
    expect(picker).toContain('struct FindCourtSheet: View {')
    expect(picker).not.toContain('private struct FindCourtSheet')
    expect(picker).toContain('.courtsSave')
  })
  it('per-court Edit/Remove untouched (iOS1)', () => {
    const screen = app('MyPageEditScreen.swift')
    expect(screen).toContain('mypageEdit.courtEdit.')
    expect(screen).toContain('mypageEdit.courtRemove.')
  })
})
