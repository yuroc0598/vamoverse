import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

describe('pack validity on the iPhone (last app)', () => {
  it('the pay sheet names the end above the button, nothing without one', () => {
    const sheet = readFileSync('ios-native/Vamoverse/PackPaySheet.swift', 'utf8')
    expect(sheet).toContain('if case .pack(_, _, let zone) = source, let pack = offered?.package {')
    expect(sheet).toContain('PackText.useByLine(kinds: pack.kinds, minutes: pack.durationMinutes, validDays: pack.validDays, zone: zone ?? TimeZone.current.identifier)')
    expect(sheet).toContain('.accessibilityIdentifier("packs.pay.validity")')
  })
})
