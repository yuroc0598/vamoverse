import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const find = readFileSync('ios-native/Vamoverse/FindScreen.swift', 'utf8')
const routes = readFileSync('ios-native/VamoKit/Sources/VamoKit/FindSearch.swift', 'utf8')
const appLink = readFileSync('ios-native/VamoKit/Sources/VamoKit/AppLink.swift', 'utf8')

describe('Find opens the class with the picked day (298)', () => {
  it('carries the single picked day on the session and event links', () => {
    expect(appLink).toContain('case session(id: String, date: String? = nil)')
    expect(appLink).toContain('case sessionFromFind(id: String)')
    expect(appLink).toContain('case event(id: String, option: String? = nil, partner: String? = nil, date: String? = nil)')
    expect(routes).toContain('public static func session(_ card: FindSessionCard, date: String? = nil, forPlayer: String? = nil) -> AppLink?')
    expect(routes).toContain('return .sessionFromFind(id: target.id)')
    expect(routes).toContain('return .event(id: target.id, date: date)')
    expect(find).toContain('FindRoute.session(card, date: filters.dates.flatMap { $0.from == $0.to ? $0.from : nil }, forPlayer: filters.activeChild(viewer)?.id)')
  })
})
