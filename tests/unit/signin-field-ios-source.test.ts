import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const view = readFileSync('ios-native/Vamoverse/SignInView.swift', 'utf8')

describe('iOS sign-in fields (F2): auth field rows are pinned to 44pt', () => {
  it('the auth roots paint mint edge to edge behind the status bar', () => {
    expect(view.match(/\.background\(EP\.hero\.ignoresSafeArea\(\)\)/g)).toHaveLength(2)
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
  it('auth labels are dark, the login button sits 19 under Forgot, resend rows pin text to the top (frames 91/93/95)', () => {
    expect(view).toContain('Text(label).font(.footnote.weight(.medium)).epText(.primary)')
    expect(view).toContain('{ await login() }\n                    .padding(.top, 19)')
    expect(view.match(/\.frame\(minHeight: 44, alignment: \.top\)/g)).toHaveLength(2)
  })
})
