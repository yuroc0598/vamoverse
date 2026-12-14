import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
const inbox = readFileSync(new URL('../../ios-native/Vamoverse/InboxScreens.swift', import.meta.url), 'utf8');
describe('group/direct collapsed runs dot on thread needsAction (§4)', () => {
  it('both run headers gate on needsAction plus an answerable line', () => {
    expect(inbox.split('(conversation?.thread.needsAction ?? false) && run.messages.contains').length - 1).toBe(2);
  });
  it('run dot uses the 9pt style with VO label', () => {
    expect(inbox).toContain('.accessibilityLabel("Needs your answer")');
  });
});
