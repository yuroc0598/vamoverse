import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const screen = readFileSync('ios-native/Vamoverse/HowIGetPaidMethodScreens.swift', 'utf8')

describe('How I get paid controls keep the 44pt touch height structurally', () => {
  it('passes minHeight 44 into the button style at the Save site', () => {
    expect(screen).toContain('.buttonStyle(EPButtonStyle(role: .primary, minHeight: 44))')
  })

  it('draws the Edit outlines on exact-44 labels outside the shared style (painted height, frame 110 fix #9)', () => {
    expect(screen.match(/\.frame\(height: 44\)/g)?.length).toBe(2)
    expect(screen).toContain('.buttonStyle(.plain)')
    expect(screen).toContain('.strokeBorder(EP.green, lineWidth: EmeraldPearl.Geometry.buttonBorder)')
    expect(screen).not.toContain('EPButtonStyle(role: .secondary')
    expect(screen).toContain('.accessibilityIdentifier("getpaid.\\(row.id).edit")')
    expect(screen).toContain('.accessibilityIdentifier("getpaid.card.edit")')
  })
})
