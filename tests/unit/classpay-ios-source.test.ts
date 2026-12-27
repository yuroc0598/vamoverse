import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const screen = readFileSync(new URL('../../ios-native/Vamoverse/SessionScreen.swift', import.meta.url), 'utf8');
const views = readFileSync(new URL('../../ios-native/Vamoverse/PaymentViews.swift', import.meta.url), 'utf8');
const auth = readFileSync(new URL('../../ios-native/VamoKit/Sources/VamoKit/Auth.swift', import.meta.url), 'utf8');

describe('class pay destination blocks on the iPhone', () => {
  it('shows the blocks under the picked Venmo or Zelle way, once and weekly', () => {
    expect(screen).toContain('PayDestinationBlocks(how: payHow, method: chosen.method, idPrefix: "book.pay")');
    expect(screen).toContain('PayDestinationBlocks(how: payHow, method: wChosen.method, idPrefix: "series.pay")');
    expect(screen).toContain('quote?.howToPay ?? page.howToPay');
    expect(screen).toContain('wQuote?.howToPay');
  })

  it('decodes the pre-booking howToPay on the quote', () => {
    expect(auth).toContain('public let howToPay: HowToPay?');
    expect(views).toContain('struct PayDestinationBlocks: View');
  })

  it('copies the Venmo username, amount and note like Zelle', () => {
    expect(views).toContain('CopyRow(label: "Venmo", value: "@\\(venmo.handle)", id: "venmo")');
    expect(views).toContain('CopyRow(label: "Amount", value: how.amountText, id: "amount")');
    expect(views).toContain('CopyRow(label: "Note", value: how.note, id: "note")');
  })
})
