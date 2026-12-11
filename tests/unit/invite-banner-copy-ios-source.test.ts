import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

// Source pins: 257d — the invited banner reads Accept / Decline per the mock.
const app = (name: string) => readFileSync(`ios-native/Vamoverse/${name}`, 'utf8')

describe('invite banner copy (257d)', () => {
  it('shows Accept and Decline with stable identifiers and flows', () => {
    const screen = app('BookingScreen.swift')
    expect(screen).toContain('Text("Accept").frame(maxWidth: .infinity)')
    expect(screen).toContain('.accessibilityIdentifier("booking.confirm")')
    expect(screen).toContain('Text("Decline").frame(maxWidth: .infinity)')
    expect(screen).not.toContain('Text("Confirm").frame(maxWidth: .infinity)')
    expect(screen).not.toContain('Can’t make it')
    expect(screen).toContain('await accept(allInSeries: false)')
    expect(screen).toContain('await decline()')
  })
})
