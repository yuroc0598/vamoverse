import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const signin = readFileSync(new URL('../../ios-native/Vamoverse/SignInView.swift', import.meta.url), 'utf8')

describe('K8: the visible boxes row refocuses the hidden field', () => {
  it('the boxes HStack itself is a full-row tap target', () => {
    expect(signin).toContain('.accessibilityHidden(true)\n            .contentShape(Rectangle())\n            .onTapGesture { wantFocus = true }')
  })

  it('hidden field frame height equals the boxes row height (53pt)', () => {
    expect(signin).toContain('.frame(width: 53, height: 53)')
    expect(signin).toContain('.frame(maxWidth: .infinity, minHeight: 53, maxHeight: 53)')
  })

  it('K5 refocus + K7 scroll survive in the same file', () => {
    expect(signin).toContain('isFocused: $wantFocus')
    expect(signin).toContain('stepReader.scrollTo(id == "signin.passwordField" ? "signin.submit" : id, anchor: .bottom)')
  })
})
