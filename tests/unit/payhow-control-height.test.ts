import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const screen = readFileSync('ios-native/Vamoverse/HowIGetPaidMethodScreens.swift', 'utf8')

describe('How I get paid controls keep the 44pt touch height structurally', () => {
  it('passes minHeight 44 into the button style at every Edit/Save site', () => {
    expect(screen).toContain('.buttonStyle(EPButtonStyle(role: .secondary, fillsWidth: false, minHeight: 44))')
    expect(screen).toContain('.buttonStyle(EPButtonStyle(role: .primary, minHeight: 44))')
  })

  it('forces the Edit labels to 44 inside the button so hit and outline match', () => {
    expect(screen).toContain('Text(PayHowMethodEdit.editButton).frame(minHeight: 44)')
  })
})
