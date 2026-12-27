import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const signup = readFileSync(new URL('../../ios-native/Vamoverse/EventSignup.swift', import.meta.url), 'utf8');
const sheet = readFileSync(new URL('../../ios-native/Vamoverse/PackPaySheet.swift', import.meta.url), 'utf8');
const table = readFileSync(new URL('../../ios-native/VamoKit/Sources/VamoKit/MoveCancel.swift', import.meta.url), 'utf8');

describe('camp late fee on the iPhone (L1)', () => {
  it('routes unpaid camp bills through the sums, not the nothing-to-pay line', () => {
    const unpaid = table.slice(table.indexOf('if money.paidCents == 0 && money.lateFeeCents > 0 {'), table.indexOf('if money.back.totalCents > 0 {'));
    expect(unpaid).toMatch(/if scope\.kind == "camp" \|\| scope\.kind == "tournament" \{\s+if !ways\.contains\("off_bill"\) && !ways\.contains\("if_arrived"\) \{ return billQuestion\(money: money, scope: scope\) \}\s+\} else \{\s+return notPaidQuestion/);
    expect(unpaid).toContain('if ways.contains("off_bill") { return billQuestion(money: money, scope: scope) }');
    expect(table).toContain('"For \\(forLabel)"');
    expect(table).toContain('scope.takesCards == false ? "" : " before card fee"');
  })

  it('offers Both for camps with together sums and per-child lines', () => {
    expect(signup).toContain('canPickAll: !tournament');
    expect(signup).toContain('CampWholeCancel.titleBoth');
    expect(signup).toContain('CampWholeCancel.childFeeLines');
    expect(signup).toContain('"campWhole.childLine"');
  })

  it('shows the signup terms box below the total in the camp pay sheet', () => {
    expect(sheet).toContain('CampSignupTerms.box(terms: terms, method: method)');
    expect(sheet).toContain('"packs.pay.terms"');
    expect(signup).toContain('signupTerms(hostFirst: first)');
  })

  it('falls back to the left-to-pay notice after a fee cancel', () => {
    expect(signup).toContain('leftToPayCents: remaining');
  })
})
