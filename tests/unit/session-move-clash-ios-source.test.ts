import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const manage = readFileSync('ios-native/Vamoverse/ManageSessionScreen.swift', 'utf8')
const clash = readFileSync('ios-native/VamoKit/Sources/VamoKit/SessionMoveClash.swift', 'utf8')
const journeys = readFileSync('ios-native/VamoverseUITests/Journeys.swift', 'utf8')

describe("Session move clash asks I'm busy then with Move anyway / Back (release 6.5 #227)", () => {
  it('routes both overlap reasons to the mock clash dialog instead of a bare toast', () => {
    expect(manage).toContain('SessionMoveClash.isClash(reason: error.reason)')
    expect(manage).toContain('.alert(SessionMoveClash.title, isPresented: Binding { clashMessage != nil }')
    expect(manage).toContain('Button(SessionMoveClash.moveAnyway)')
    expect(manage).toContain('Button(SessionMoveClash.back, role: .cancel)')
    expect(manage).toContain('.accessibilityIdentifier("manage.move.anyway")')
    expect(manage).not.toContain('overlapChoices = error.overlapChoices')
    expect(manage).not.toContain('Save anyway')
  })

  it('retries Move anyway with allowOverlap once, then surfaces the server error instead of looping', () => {
    expect(manage).toContain('retry.allowOverlap = true')
    expect(manage).toContain('Task { await commit(retry, move: move) }')
    expect(manage).toContain('if clashRetried {')
  })

  it('keeps the mock copy for the clash dialog in a tested VamoKit helper', () => {
    expect(clash).toContain('public static let title = "I’m busy then"')
    expect(clash).toContain('public static let moveAnyway = "Move anyway"')
    expect(clash).toContain('public static let back = "Back"')
    expect(clash).toContain('reason == "overlap_booked" || reason == "overlap_empty"')
  })

  it('drives the overlap E2E through the dialog: Move anyway, then the server refusal toast', () => {
    expect(journeys).toContain('app.alerts["I’m busy then"]')
    expect(journeys).toContain('clash.buttons["Move anyway"].tap()')
    expect(journeys).toContain('message.hasPrefix("You already have ")')
  })
})
