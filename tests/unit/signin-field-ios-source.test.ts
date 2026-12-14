import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const view = readFileSync('ios-native/Vamoverse/SignInView.swift', 'utf8')
const flow = readFileSync('ios-native/Vamoverse/ChangePasswordFlow.swift', 'utf8')

describe('iOS sign-in fields (F2): auth field rows are pinned to 44pt', () => {
  it('the auth roots sit on a white outer background and the hero keeps its mint under the status bar', () => {
    expect(view.match(/\.background\(EP\.white\.ignoresSafeArea\(\)\)/g)).toHaveLength(2)
    expect(view).toContain('.background(EP.hero.ignoresSafeArea(edges: .top))')
  })
  it('91-97 share one AuthHero with the brand, fixed hairlines and safe-area top', () => {
    expect(view).toContain('private struct AuthHero: View {')
    expect(view).toContain('AuthHero(title: title, subtitle: subtitle, topInset: topInset, tall: isCodeStep)')
    expect(view).toContain('AuthHero(title: resetting ?')
    expect(view).toContain('minHeight: tall ? 177 : 145')
    expect(view).toContain('.padding(.top, topInset)')
    expect(view).toContain('signin.brandWord')
    expect(view).not.toContain('EPHero {')
  })
  it('the AuthFieldBox row cannot grow into free vertical space', () => {
    expect(view).toContain('HStack(spacing: spacing) { content }')
    expect(view).toContain('.fixedSize(horizontal: false, vertical: true)')
    expect(view).toContain('.frame(height: CGFloat(EmeraldPearl.Geometry.authFieldHeight))')
  })
  it('the footer keeps bottom 7 and only the Name label is ink', () => {
    expect(view.match(/\.padding\(\.bottom, 7\)/g)).toHaveLength(2)
    expect(view).toContain('var darkLabel = false')
    expect(view).toContain('.epText(darkLabel ? .primary : .secondary)')
    expect(view).toContain('AuthFieldBox(label: SignInCopy.nameLabel, focused: nameFocused, darkLabel: true)')
  })
  it('133 keeps the hint on one line 20 below field 1', () => {
    expect(flow).toContain('Text(PasswordStepUp.passwordHint).font(.footnote).foregroundStyle(SagePaint.secondaryText)')
    expect(flow).toContain('.padding(.top, 12)')
  })
  it('91 lands Forgot 10 below the password box and the button 27 below Forgot (fix build #2)', () => {
    expect(view).toMatch(/Button\(SignInCopy\.forgot\)[\s\S]{0,200}\.padding\(\.top, 8\.5\)/)
    expect(view).toContain('{ await login() }\n                    .padding(.top, 18)')
  })
  it('93 keeps the code boxes at digit height: the invisible keypad field cannot stretch the row (fix build #2)', () => {
    expect(view).toContain('format: SignInFlow.normalizeCode')
    expect(view).toContain('isFocused: $wantFocus')
    expect(view).toMatch(/identifier: "signin\.code", format: SignInFlow\.normalizeCode[\s\S]{0,60}\.frame\(maxWidth: \.infinity, (minHeight: 53, )?maxHeight: 53\)/)
    expect(view).toContain('.font(.subheadline.weight(.bold))\n            }\n            .padding(.top, -1)')
  })
})
