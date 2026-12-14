import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// 6.8#2 blocker: recap digest panel + group runs onto the v6 renderer. Base c68-8.
const inbox = readFileSync(new URL('../../ios-native/Vamoverse/InboxScreens.swift', import.meta.url), 'utf8');
const rows = readFileSync(new URL('../../ios-native/VamoKit/Sources/VamoKit/ChatRows.swift', import.meta.url), 'utf8');

describe('recap digest panel (collapsed by default, v6 toggle + info lines)', () => {
  it('starts collapsed and toggles through the v6 collapse row', () => {
    expect(inbox).toContain('@State private var collapsed = true');
    expect(inbox).toContain('Text(collapsed ? UpdateRuns.label(count: recapCount, day: recapDay');
    expect(inbox).toContain('}).id(conversation.thread.id)');
    expect(inbox).toContain('.accessibilityIdentifier("conversation.updatesToggle")');
    expect(inbox).toContain('UpdateRuns.label(count: recapCount, day: recapDay');
  });

  it('expanded recap rows are centred v6 info lines with inline cue and weekday date', () => {
    expect(inbox).toContain('+ Text(cueWords(action.label)).font(.footnote.weight(.semibold)).foregroundStyle(EP.green)');
    expect(inbox).toContain('UpdateRuns.displayDate(row.date');
    expect(inbox).toContain('ViewerName.text(row.detail, spans: row.personSpans, viewerId: viewer)');
    expect(inbox).not.toContain('Button(action.label) { navigator.open(link');
    expect(inbox).toContain('Button { navigator.open(link, isProvider: session.account?.isProvider ?? false) } label: {');
    expect(inbox).toContain('.accessibilityIdentifier("conversation.recap.action.\\(row.id)")');
  });

  it('recap answer rows use the grey v6 action-card chrome with pills', () => {
    expect(inbox).toContain('.background(EP.syslineCard, in: RoundedRectangle(cornerRadius: 14))');
    expect(inbox).toContain('tall: true, card: true, inviteState:');
  });

  it('server display dates parse to weekday form with nearest-past year', () => {
    expect(rows).toContain('public static func displayYmd(_ text: String, now: Date, calendar: Calendar) -> String?');
    expect(rows).toContain('public static func displayDate(_ text: String, now: Date, calendar: Calendar) -> String');
  });
});

describe('group threads collapse runs like 1:1 threads', () => {
  it('group rows group typed updates into runs with the collapse row', () => {
    expect(inbox).toContain('ForEach(groupRows(conversation)) { groupChatRow($0, threadKind: conversation.thread.kind).id($0.id) }');
    expect(inbox).toContain('UpdateRuns.group(conversation.messages, calendar: ChatMessageTime.calendar(),');
    expect(inbox).toContain('private func groupChatRow(_ row: ChatRow, threadKind: String) -> some View');
    expect(inbox).toContain('.accessibilityIdentifier("conversation.updates")');
  });
});
