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
  it('per-court row is name-only tap-to-rename with swipe remove (item 7)', () => {
    const screen = app('MyPageEditScreen.swift')
    expect(screen).toContain('mypageEdit.courtRow.')
    expect(screen).not.toContain('mypageEdit.courtEdit.')
    expect(screen).not.toContain('mypageEdit.courtRemove.')
  })
})

describe('coaching home-courts find sheet (285 follow-up)', () => {
  it('empty-state and populated add opens the shared find sheet, no name field', () => {
    const coaching = app('CoachingSettings.swift')
    expect(coaching).toContain('Button("+ Add a court") { finding = true }')
    expect(coaching).toContain('FindCourtSheet(scope: "coaching"')
    expect(coaching).toContain('accessibilityIdentifier("coaching.courts.find")')
    expect(coaching).not.toContain('identifier: "coaching.courts.name"')
    expect(coaching).not.toContain('accessibilityIdentifier("coaching.courts.add")')
  })
})

describe('find sheet search + preview (277a follow-up)', () => {
  it('search field filters by name and address with mock empty text', () => {
    const picker = app('CourtPicker.swift')
    expect(picker).toContain('prompt: "Name or address"')
    expect(picker).toContain('($0.name + " " + $0.address).lowercased().contains(q)')
    expect(picker).toContain('"No courts by that name."')
    expect(picker).toContain('ForEach(visible)')
  })
  it('picking scrolls the map preview into view', () => {
    const picker = app('CourtPicker.swift')
    expect(picker).toContain('ScrollViewReader { proxy in')
    expect(picker).toContain('proxy.scrollTo("findcourt.picked", anchor: .top)')
    expect(picker).toContain('.id("findcourt.picked")')
  })
})
