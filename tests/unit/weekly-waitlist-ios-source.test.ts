import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const screen = readFileSync(new URL('../../ios-native/Vamoverse/SessionScreen.swift', import.meta.url), 'utf8');
const auth = readFileSync(new URL('../../ios-native/VamoKit/Sources/VamoKit/Auth.swift', import.meta.url), 'utf8');
const series = readFileSync(new URL('../../ios-native/VamoKit/Sources/VamoKit/SeriesBooking.swift', import.meta.url), 'utf8');

describe('weekly waitlist on the iPhone (flow 8)', () => {
  it('reads per-date quote fits with the repeat version', () => {
    expect(auth).toContain('public let dates: [QuoteDate]?');
    expect(auth).toContain('public let repeatVersion: String?');
  })

  it('shows book and waitlist lines from the quote', () => {
    expect(screen).toContain('SeriesBooking.weeklyLines(quote: quote');
    expect(series).toContain('"series.waitline"');
    expect(series).toContain('"series.bookedline"');
  })

  it('asks only when the quote says so, and books with the version', () => {
    expect(screen).toContain('?.status == "needsOk"');
    expect(screen).toContain('repeatVersion: wQuote?.repeatVersion');
    expect(screen).toContain('if error.reason == "version_changed" { wAsking = false }');
    expect(screen).toMatch(/if error\.reason == "version_changed" \|\| error\.reason == "amount_changed", let input = wQuoteInput \{\s+wQuote = try\? await session\.api\.run\(\.quoteOrder, input\)/);
    expect(screen).toContain('weeklyDoneToast(result: result)');
  })
})

describe('sent books too on the iPhone (100)', () => {
  it('offers I\'ve sent it for Venmo and Zelle with the seen total', () => {
    expect(screen).toContain('"book.sent"');
    expect(screen).toContain('"series.sent"');
    expect(screen).toContain('sent: sent ? true : nil');
    expect(screen).toContain('seenTotalCents: quote?.totalCents');
    expect(screen).toContain('seenTotalCents: wQuote?.totalCents');
  })

  it('re-quotes on amount change and toasts the report', () => {
    expect(screen).toContain('error.reason == "amount_changed"');
    expect(screen).toContain('You paid \\(VamoFormat.money(reported.totalCents)) · waiting for');
  })
})
