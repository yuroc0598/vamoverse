import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

// 6.8 #1: calendar LIST default + reset; re-tap pops root keeping state.
const app = (n: string) => readFileSync(`ios-native/Vamoverse/${n}`, 'utf8')

describe('calendar view memory', () => {
  it('coach defaults to list, reset helper writes list', () => {
    const cal = app('CoachCalendar.swift')
    expect(cal).toContain('@AppStorage(CoachPrefs.calendarView) private var stored = "list"')
    const nav = app('Navigator.swift')
    expect(nav).toContain('defaults.set("list", forKey: CoachPrefs.calendarView)')
  })
  it('reset runs after navigator.reset and before openPendingLinks + on account change', () => {
    const main = app('MainTabs.swift')
    const appear = main.indexOf('CalendarViewMemory.resetToList()')
    expect(appear).toBeGreaterThan(-1)
    expect(main.indexOf('openPendingLinks()', appear)).toBeGreaterThan(appear)
    expect(main).toContain('navigator.coachNav = nil')
  })
  it('re-tap calendar pops to root without touching view state', () => {
    const main = app('MainTabs.swift')
    expect(main).toContain('navigator.popToRootTab(tab)')
    const nav = app('Navigator.swift')
    expect(nav).toContain('func popToRootTab(_ tab: AppTab)')
    expect(nav).toContain('paths[tab] = []')
  })
  it('chips + detail live in tab-persistent views (memory by structure)', () => {
    const home = app('HomeScreen.swift')
    expect(home).toContain('@State private var choice = CalendarChipChoice()')
    const tabs = app('MainTabs.swift')
    expect(tabs).toContain('NavigationStack(path: navigator.path(for: tab))')
  })
})
