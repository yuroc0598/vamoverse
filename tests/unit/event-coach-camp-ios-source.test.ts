import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const shell = readFileSync(new URL('../../ios-native/Vamoverse/EventDetailsScreen.swift', import.meta.url), 'utf8');

describe('coach camp day on the iPhone (V1 part 3)', () => {
  it('shows ages and the day range above the day buttons', () => {
    expect(shell).toContain('agesLine');
    expect(shell).toContain('"Ages \\(min)–\\(max)"');
    expect(shell).toContain('"eventDetails.ages"');
  })

  it('styles day buttons to the mock with a cancelled state', () => {
    expect(shell).toContain('.frame(width: 114, height: 50)');
    expect(shell).toContain('Color(hex: 0x0B6E73)');
    expect(shell).toContain('Color(hex: 0xEDF5F4)');
    expect(shell).toContain('day.status == "cancelled"');
    expect(shell).toContain('Text("cancelled")');
  })

  it('shows the coach row with the three numbers from the server counts', () => {
    expect(shell).toContain('"Coach · \\(host.name)"');
    expect(shell).toContain('detail.counts.owedCents');
    expect(shell).toContain('detail.counts.waitlisted');
    expect(shell).toContain('data.eventDetail?.counts.confirmed');
    expect(shell).toContain('"All paid"');
    expect(shell).toContain('"eventDetails.numbers"');
  })

  it('reminds every unpaid registration at once', () => {
    expect(shell).toContain('.remindRegistration, RegistrationIdInput(registrationId: registrationId)');
    expect(shell).toContain('"You reminded \\(MoveCancelCopy.andList(names))."');
    expect(shell).toContain('"eventDetails.remindAll"');
  })

  it('moves a camp day with the words of a camp day, not of a class', () => {
    expect(shell).toContain('return data.eventDetail?.event.kind == "match" ? "tournament" : "camp"');
    expect(shell.match(/sessionKind: moveKind, /g)).toHaveLength(3);
    expect(shell).not.toContain('sessionKind: data.view.kind');
  })
})
