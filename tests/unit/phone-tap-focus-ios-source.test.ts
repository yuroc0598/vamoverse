import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const components = readFileSync('ios-native/Vamoverse/Components.swift', 'utf8')
const signin = readFileSync('ios-native/Vamoverse/SignInView.swift', 'utf8')
const crew = readFileSync('ios-native/Vamoverse/CrewScreen.swift', 'utf8')

describe('phone field tap-to-focus (whole visible box, 44pt)', () => {
  it('KeypadField focus follows its binding to first responder', () => {
    expect(components).toContain('var focus: Binding<Bool>?')
    expect(components).toContain('view?.becomeFirstResponder()')
    expect(components).toContain('context.coordinator.view = field')
  })

  it('the shared tap modifier carries contentShape, min height and the focus tap', () => {
    expect(components).toContain('struct TapToFocus: ViewModifier')
    expect(components).toContain('.frame(minHeight: 44, alignment: .leading)')
    expect(components).toContain('.contentShape(Rectangle())')
    expect(components).toContain('.onTapGesture { focus.wrappedValue = true }')
  })

  it('sign-in phone box and invite phone field both wire tap-to-focus', () => {
    expect(signin).toContain('tapFocus: $phoneFocused')
    expect(crew).toContain('tapFocus: $phoneBoxFocused')
    expect(components).toContain('isFocused: tapFocus')
  })
})
