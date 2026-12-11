import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const builder = readFileSync('ios-native/VamoKit/Sources/VamoKit/SessionCancelCopy.swift', 'utf8')
const booking = readFileSync('ios-native/Vamoverse/BookingScreen.swift', 'utf8')
const tests = readFileSync('ios-native/VamoKit/Tests/VamoKitTests/SessionCancelCopyTests.swift', 'utf8')

describe('player cancel titles (217, mock cancelDlg)', () => {
  it('builds the mock titles and confirms by kind', () => {
    expect(builder).toContain('if kind == "hitting" { return "paid hitting session" }')
    expect(builder).toContain('"Cancel this \\(playerWhat(kind: kind))?"')
    expect(builder).toContain('if kind == "hitting" { return "Cancel session" }')
  })

  it('routes the BookingScreen confirm through the builder', () => {
    expect(booking).toContain('SessionCancelCopy.playerTitle(kind: detail.session.kind)')
    expect(booking).toContain('.accessibilityIdentifier("booking.cancelTitle")')
  })

  it('pins the exact player strings', () => {
    for (const s of [
      'Cancel this paid hitting session?',
      'Cancel this lesson?',
      'Cancel this camp day?',
    ]) expect(tests).toContain(s)
  })
})
