import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const book = readFileSync('src/app/(public)/s/[id]/book-panel.tsx', 'utf8')
const signup = readFileSync('src/app/(public)/e/[id]/signup-form.tsx', 'utf8')
const sheet = readFileSync('ios-native/Vamoverse/PackPaySheet.swift', 'utf8')

describe('payment sheets gate on consent, show fees and totals, and hold state (change 5)', () => {
  it('event sign-up cannot proceed without photo consent, and a waiver needs agreement plus signature', () => {
    expect(signup).toContain('Photo consent:')
    expect(signup).toContain('|| !consent ||')
    expect(signup).toContain('CheckboxField required label="I agree to the waiver"')
    expect(signup).toContain('Type your full name to sign')
  })

  it('both web sheets display the method picker, the fee line and the quoted total', () => {
    expect(book).toContain('<PayWaysPicker')
    expect(book).toContain('options={wayOptions}')
    const ways = readFileSync('src/components/pay-ways-picker.tsx', 'utf8')
    expect(ways).toContain('payWayLabel(o.method)')
    expect(ways).toContain('Card fee')
    expect(ways).toContain('{formatMoney(pickedTotal)}')
    for (const source of [signup]) {
      expect(source).toContain('<PayOptionPicker')
      expect(source).toContain('feeText(')
      expect(source).toContain('quote.totalText')
      expect(source).toContain('EVENT_COPY.totalToPay')
    }
  })

  it('the quote refreshes when the player or the method changes', () => {
    expect(book).toContain('send(quoteOrder')
    expect(book).toContain('quoteIds, plan, livePayOptions, router, spotsLeft]')
    expect(signup).toContain('payWith]')
  })

  it('an empty player selection or a missing method disables the primary on both sheets', () => {
    expect(book).toContain('!playerIds.length')
    expect(book).toContain('!creditPays && !method')
    expect(signup).toContain('!entries.length')
    expect(signup).toContain('payOptions.length > 1 && !payWith')
  })

  it('the primary rides in StickyActions above the bottom edge on both sheets (5b)', () => {
    for (const source of [book, signup]) {
      expect(source).toContain("import { StickyActions } from '@/components/sticky-actions'")
      expect(source).toContain('<StickyActions>')
    }
  })

  it('the iOS pay sheet needs a method, and shows the total with the card fee', () => {
    expect(sheet).toContain('.disabled(busy || method == nil)')
    expect(sheet).toContain('accessibilityIdentifier("packs.pay.total")')
    expect(sheet).toContain('method == "card", chosen.processingFeeCents > 0')
  })
})
