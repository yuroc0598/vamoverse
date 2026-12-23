import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const manage = readFileSync('ios-native/Vamoverse/ManageSessionScreen.swift', 'utf8')
const helper = readFileSync('ios-native/VamoKit/Sources/VamoKit/SessionAddStudent.swift', 'utf8')
const journeys = readFileSync('ios-native/VamoverseUITests/Journeys.swift', 'utf8')

describe("Tapping an Add-student row adds immediately with a toast (release 6.5 #193)", () => {
  it('adds on pick with no staged selection, separate Add button, or picked chip', () => {
    expect(manage).toContain('onPick: { pick in\n                add(pick)\n            }')
    expect(manage).toContain('guard let pid = pick.playerId, clients.contains(where: { $0.playerId == pid }), addingId.isEmpty else { return }')
    expect(manage).toContain('.addPlayerToSession, input)')
    expect(manage).not.toContain('manage.addPlayer.picked')
    expect(manage).not.toContain('manage.addPlayer.add')
  })

  it('keeps the Every-week toggle and the tested added-summary helper', () => {
    expect(manage).toContain('manage.addPlayer.weekly')
    expect(manage).toContain('SessionAddStudent.addedSummary(added: result.added, skipped: skipped)')
    expect(helper).toContain('public static func addedSummary(added: Int, skipped: Int) -> String')
  })

  it('drives the add-student E2E through a single row tap to the Added toast', () => {
    expect(journeys).toContain('manage.addPlayer.row.Sarah Patel')
    expect(journeys).not.toContain('manage.addPlayer.add')
    expect(journeys).toContain('message.hasPrefix("Added ")')
  })
})
