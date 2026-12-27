import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

function region(file: string, start: string, end: string): string {
  const text = readFileSync(file, 'utf8')
  const i = text.indexOf(start)
  return text.slice(i, text.indexOf(end, i))
}

function expectStyled(file: string, start: string, end: string) {
  const body = region(file, start, end)
  const buttons = body.match(/Button\s*[\({]/g) ?? []
  const styles = body.match(/\.buttonStyle\(/g) ?? []
  expect(buttons.length).toBeGreaterThan(0)
  expect(styles.length, `${file} :: ${start}`).toBeGreaterThanOrEqual(buttons.length)
}

describe('row buttons keep their own taps (1490856249112788)', () => {
  it('every QR button carries its own style', () => {
    expectStyled('ios-native/Vamoverse/PayeeBlocks.swift', 'if qr != nil {', '.sheet(isPresented: $showingQr)')
    expectStyled('ios-native/Vamoverse/PaymentViews.swift', 'if venmo.qr != nil {', '.accessibilityIdentifier("howToPay.showQr")')
    expectStyled('ios-native/Vamoverse/PaymentViews.swift', 'CopyRow(label: "Venmo"', '"\\(idPrefix).showQr")')
  })

  it('the block end date and the certificate rows style every button', () => {
    expectStyled('ios-native/Vamoverse/CalendarAvailabilitySheet.swift', 'if form.until == nil {', '"calendar.block.untilClear")')
    expectStyled('ios-native/Vamoverse/CertificationViews.swift', 'Button(MyPageEditCopy.addCredential)', '"certification.save")')
  })
})
