import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const form = readFileSync(new URL('../../ios-native/Vamoverse/EventForm.swift', import.meta.url), 'utf8');

describe('camp form Cancelling card on the iPhone (L1 part 1)', () => {
  it('asks free days and the late fee for camps only', () => {
    expect(form).toContain('if d.kind == "camp", !d.free');
    expect(form).toContain('"eventForm.freeDays"');
    expect(form).toContain('"eventForm.lateFee"');
    expect(form).toContain('Text("Nothing").tag(FeeChoice.nothing)');
    expect(form).toContain('Text("Full price").tag(FeeChoice.full)');
  })

  it('keeps a legacy percentage as its own choice until changed', () => {
    expect(form).toContain('legacyFeeChoice');
    expect(form).toContain('case .legacy: break');
  })

  it('numbers the sentence and the grey rule note', () => {
    expect(form).toContain('A family that cancels late owes');
    expect(form).toContain('Only new sign-ups get the new rule.');
    expect(form).toContain('the late fee is half the price\\(amount). The rest comes back.');
    expect(form).toContain('let amount = full.map { ": $\\(cents($0 * feePct / 100))" } ?? ""');
  })

  it('leaves the tournament refund steppers alone', () => {
    expect(form).toContain('Stepper("Full refund until (days before the first day)');
    expect(form).toContain('Stepper("Money back after that (%)');
  })
})
