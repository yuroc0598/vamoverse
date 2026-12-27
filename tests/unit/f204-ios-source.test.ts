import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const booking = readFileSync(new URL('../../ios-native/Vamoverse/BookingScreen.swift', import.meta.url), 'utf8');
const sheet = readFileSync(new URL('../../ios-native/Vamoverse/PackPaySheet.swift', import.meta.url), 'utf8');

describe('failed card note on the iPhone (F204)', () => {
  it('shows the server failed headline on the booking page and pill', () => {
    expect(booking).toContain('"booking.failedNote"');
    expect(booking).toContain('case "failed": return ("Not paid", .unpaid)');
  })

  it('carries the failed note into the pay sheet', () => {
    expect(sheet).toContain('"packs.pay.notice"');
    expect(sheet).toContain('detail.headline.tone == "bad" ? detail.headline.title : nil');
  })
})
