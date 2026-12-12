import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const screen = readFileSync('ios-native/Vamoverse/ManageSessionScreen.swift', 'utf8')
const helper = readFileSync('ios-native/VamoKit/Sources/VamoKit/MessageStartTarget.swift', 'utf8')

describe('coach message players (289, private first-contact)', () => {
  it('routes private sessions through the booked playerId, groups through offeringId', () => {
    expect(helper).toContain('if kind == "private", let playerId = bookedPlayerIds.first')
    expect(helper).toContain('return StartThreadInput(playerId: playerId)')
    expect(helper).toContain('return StartThreadInput(offeringId: offeringId)')
  })

  it('both message entry points use the target helper, never offeringId alone', () => {
    expect(screen).toContain('MessageStartTarget.input(kind: s.kind, offeringId: s.offeringId, bookedPlayerIds: players)')
    expect(screen).not.toContain('StartThreadInput(offeringId: s.offeringId)')
  })

  it('skips cancelled bookings when picking the player', () => {
    expect(screen).toContain('!["cancelled", "late_cancelled", "declined"].contains($0.status)')
  })

  it('failures surface through the shared error toast path', () => {
    expect(screen).toContain('perform(store, toasts,')
  })
})
