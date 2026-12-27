import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const manage = readFileSync('ios-native/Vamoverse/ManageSessionScreen.swift', 'utf8')
const clash = readFileSync('ios-native/VamoKit/Sources/VamoKit/SessionMoveClash.swift', 'utf8')
const journeys = readFileSync('ios-native/VamoverseUITests/Journeys.swift', 'utf8')

describe("Session move clash asks You're busy then with Move anyway / Back (release 6.5 #227)", () => {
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

  it('routes a clash from the save capacity preview into the same dialog instead of a bare toast', () => {
    const save = manage.slice(manage.indexOf('private func save()'), manage.indexOf('private func commit('))
    expect(save).toContain('let preview = try await store.api.run(.previewSessionUpdate, input)')
    expect(save).toContain('if SessionMoveClash.isClash(reason: error.reason) {')
    expect(save).toContain('clashInput = input')
    expect(save).toContain('clashMove = false')
    expect(save).toContain('clashMessage = SessionMoveClash.message(for: error)')
  })

  it('routes a clash from the series move preview into the same dialog, retrying the series with overlap', () => {
    const move = readFileSync('ios-native/Vamoverse/CoachMoveSheet.swift', 'utf8')
    expect(move).toContain('preview = try await session.api.run(.previewCoachMove, CoachMovePreviewInput(wish: wish))')
    expect(move).toContain('if !preview.clashes.isEmpty, clashFor == nil')
    expect(move).toContain('clashSheet(preview, moveNow: clashFor ?? false)')
    expect(move).toContain('MoveBoxButton(title: moveNow ? MoveCoachCopy.moveAnyway : MoveCoachCopy.askAnyway')
    expect(move).toContain('.accessibilityIdentifier("coachMove.overlapGo")')
    expect(move).toContain('.accessibilityIdentifier("coachMove.overlapBack")')
    expect(move).toContain('allowOverlap: preview.clashes.isEmpty ? nil : true')
  })

  it('asks You’re busy then with Move anyway / Back on the web booked clash instead of a bare toast', () => {
    const actions = readFileSync('src/lib/client/actions.ts', 'utf8')
    expect(actions).toContain("overlap_booked: { picks: ['move', 'cancel'], labels: { move: 'Move anyway', cancel: 'Back' }, title: 'You’re busy then'")
  })

  it('keeps the mock copy for the clash dialog in a tested VamoKit helper', () => {
    expect(clash).toContain('public static let title = "You\'re busy then"')
    expect(clash).toContain('public static let moveAnyway = "Move anyway"')
    expect(clash).toContain('public static let back = "Back"')
    expect(clash).toContain('reason == "overlap_booked" || reason == "overlap_empty"')
  })

  it('drives the overlap E2E through the dialog: Move anyway, then the server refusal toast', () => {
    expect(journeys).toContain('app.alerts["You\'re busy then"]')
    expect(journeys).toContain('clash.buttons["Move anyway"].tap()')
    expect(journeys).toContain('message.hasPrefix("You already have ")')
  })

  it('formats the busy line from structured clash details with server fallback', () => {
    expect(clash).toContain('public static func clash(from error: APIError) -> Clash?')
    expect(clash).toContain('public static func message(for error: APIError) -> String')
    expect(clash).toContain('is at the same time.')
  })
})
