import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const flow = readFileSync('ios-native/Vamoverse/ChangePasswordFlow.swift', 'utf8')

describe('133 new password (r7 locked frame 133)', () => {
  it('labels both fields outside their boxes in the mock footnote style', () => {
    expect(flow).toContain('Text("New password").font(.footnote).foregroundStyle(SagePaint.secondaryText)')
    expect(flow).toContain('Text("Confirm").font(.footnote).foregroundStyle(SagePaint.secondaryText)')
    expect(flow).not.toContain('Text("New password").font(.subheadline)')
    expect(flow).not.toContain('Text("Confirm").font(.subheadline)')
  })

  it('sizes field 1 to 53, field 2 to 51 and the Save fill to 50 (frame 133)', () => {
    expect(flow).toContain('.frame(minHeight: 53)')
    expect(flow).toContain('.frame(minHeight: 51)')
    expect(flow).toContain('EPButtonStyle(role: .primary, minHeight: 50)')
  })

  it('stacks label, field, hint, label, field, Save and note at the mock gaps (frame 133)', () => {
    expect(flow).toContain('VStack(alignment: .leading, spacing: 0) {')
    expect(flow).toContain('.padding(.top, 20)')
    expect(flow).toContain('.padding(.top, 19)')
    expect(flow).toContain('.padding(.top, 2)')
    expect(flow).toContain('.padding(.top, 25)')
    expect(flow).toContain('.padding(.top, 7)')
    expect(flow).toContain('.padding(.horizontal, 17)')
    expect(flow).toContain('.padding(.top, 17)')
  })

  it('keeps every identifier, the secure fields, the reveal buttons and the save gate', () => {
    for (const token of [
      'identifier: "password.new"',
      'identifier: "password.confirm"',
      '"password.new.reveal"',
      '"password.confirm.reveal"',
      'identifier: "password.new.error"',
      '.accessibilityIdentifier("password.save")',
      'secure: !revealed',
      'secure: !revealedConfirm',
      'PasswordSaveRow(enabled: engine.canSave)',
      '.disabled(!enabled)',
      'Text(PasswordStepUp.staySignedIn)',
    ]) expect(flow).toContain(token)
  })
})
