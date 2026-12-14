import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
const inbox = readFileSync(new URL('../../ios-native/Vamoverse/InboxScreens.swift', import.meta.url), 'utf8');
const cases = JSON.parse(readFileSync(new URL('../fixtures/item4-run-cases.json', import.meta.url), 'utf8'));
const answerLabels = ['Got it', 'Remind', 'Accept', 'Decline', 'OK', "Can't make it"];
const clientAnswerable = (item: any): boolean => {
  if (item.kind !== 'system' || item.update == null) return false;
  if (['payment_received'].includes(item.update.kind)) return false;
  const acts = [item.update.action, item.update.secondAction].filter(Boolean);
  return acts.some((a: any) => a.path == null && answerLabels.includes(a.label));
};
describe('tightened run-dot predicate (§4, BE1 real fields)', () => {
  it('client gates on path-nil in-place labels', () => {
    expect(inbox).toContain('$0.path == nil && labels.contains($0.label)');
    expect(inbox).toContain('"Got it", "Remind", "Accept", "Decline", "OK", "Can\'t make it"');
    expect(inbox).toContain('isAnswerable($0)');
  });
  it('fixture verdicts match the predicate', () => {
    for (const [name, item] of Object.entries(cases)) {
      if (name === 'provenance' || typeof item !== 'object') continue;
      expect({ name, got: clientAnswerable(item) }).toMatchObject({ name, got: (item as any).expectDot });
    }
  });
});
