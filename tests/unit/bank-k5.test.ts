import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const signin = readFileSync(new URL('../../ios-native/Vamoverse/SignInView.swift', import.meta.url), 'utf8')
const components = readFileSync(new URL('../../ios-native/Vamoverse/Components.swift', import.meta.url), 'utf8')

describe('K5: OTP boxes re-raise the keyboard after any dismissal', () => {
  it('CodeBoxes owns a focus request flag wired to its hidden field', () => {
    expect(signin).toContain('@State private var wantFocus = false')
    expect(signin).toContain('isFocused: $wantFocus')
  })

  it('any tap on the boxes requests focus', () => {
    expect(signin).toContain('.onTapGesture { wantFocus = true }')
  })

  it('the request reaches the field via the existing focus bridge', () => {
    expect(components).toContain('context.coordinator.focus = isFocused')
    expect(components).toContain('view.becomeFirstResponder()')
  })
})
