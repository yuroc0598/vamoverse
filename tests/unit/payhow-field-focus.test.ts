import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const screen = readFileSync('ios-native/Vamoverse/HowIGetPaidMethodScreens.swift', 'utf8')

describe('Edit Venmo/Zelle handle field takes focus', () => {
  it('wires a FocusState through the field box focus ring', () => {
    expect(screen).toContain('@FocusState private var handleFocused: Bool')
    expect(screen).toContain('EPFieldBox(focused: handleFocused)')
    expect(screen).toContain('.focused($handleFocused)')
  })
})
