import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// First screen after login is CHAT for every role (Yurong 20:59).
// Pending links (invite/QR/notification/resume/VamoOpenLink) still override
// via openPendingLinks() after reset.
const nav = readFileSync(new URL('../../ios-native/Vamoverse/Navigator.swift', import.meta.url), 'utf8');
const tabs = readFileSync(new URL('../../ios-native/Vamoverse/MainTabs.swift', import.meta.url), 'utf8');

describe('chat-first launch', () => {
  it('default tab is chat', () => {
    expect(nav).toContain('var selected: AppTab = .chat');
    expect(nav).not.toContain('var selected: AppTab = .calendar');
  });
  it('reset lands on chat for every role', () => {
    expect(nav).toContain('selected = .chat');
    expect(nav).not.toMatch(/selected = \.calendar/);
  });
  it('a pending link wins (find → find tab)', () => {
    expect(nav).toContain('case .find, .findStart: .find');
  });
  it('pending links override after reset', () => {
    const i = tabs.indexOf('navigator.reset(isProvider: account.isProvider)\n            CalendarViewMemory.resetToList()\n            openPendingLinks()');
    expect(i).toBeGreaterThan(-1);
    expect(tabs).toContain('.onChange(of: navigator.pending)');
  });
});
