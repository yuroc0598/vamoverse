import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// 6.8#2 blocker: recap digest panel + group runs onto the v6 renderer. Base c68-8.
const inbox = readFileSync(new URL('../../ios-native/Vamoverse/InboxScreens.swift', import.meta.url), 'utf8');
const rows = readFileSync(new URL('../../ios-native/VamoKit/Sources/VamoKit/ChatRows.swift', import.meta.url), 'utf8');

describe('in-thread run row (collapsed by default, run toggle + info lines)', () => {
  it('starts collapsed per run key and toggles through the in-thread run row', () => {
    expect(inbox).toContain('let open = openRuns.contains(run.key)');
    expect(inbox).toContain('Text(open ? "Hide \\(run.messages.count) updates ⌃"');
    expect(inbox).toContain('.accessibilityIdentifier("conversation.updates")');
    expect(inbox).not.toContain('@State private var collapsed = true');
    expect(inbox).not.toContain('conversation.updatesToggle');
  });

  it('expanded run rows are centred v6 info lines with inline cue and time note', () => {
    expect(inbox).toContain('+ Text(cueWords(action.label)).font(.footnote.weight(.semibold)).foregroundStyle(EP.green)');
    expect(inbox).toContain('updateTimeNote(message)');
    expect(inbox).not.toContain('ViewerName.text(row.detail, spans: row.personSpans, viewerId: viewer)');
    expect(inbox).not.toContain('Button(action.label) { navigator.open(link');
    expect(inbox).toContain('activateUpdate(message.id, expecting: link');
    expect(inbox).toContain('.accessibilityIdentifier("conversation.update.action")');
  });

  it('run answer rows use the grey v6 action-card chrome with pills', () => {
    expect(inbox).toContain('RoundedRectangle(cornerRadius: 14).fill(EP.syslineCard)');
    expect(inbox).toContain('tall: true, canAct: !message.mine, card: true,');
  });

  it('server display dates parse to weekday form with nearest-past year', () => {
    expect(rows).toContain('public static func displayYmd(_ text: String, now: Date, calendar: Calendar) -> String?');
    expect(rows).toContain('public static func displayDate(_ text: String, now: Date, calendar: Calendar) -> String');
  });
});

describe('group threads collapse runs like 1:1 threads', () => {
  it('group rows group typed updates into runs with the collapse row', () => {
    expect(inbox).toContain('ForEach(rows) { row in groupChatRow(row, threadKind: threadKind, firstOfDay: firsts, firstMoves: firstMoves).id(row.id) }');
    expect(inbox).toContain('UpdateRuns.group(conversation.messages, calendar: ChatMessageTime.calendar(),');
    expect(inbox).toContain('private func groupChatRow(_ row: ChatRow, threadKind: String, firstOfDay: Set<String>, firstMoves: Set<String>) -> some View');
    expect(inbox).toContain('.accessibilityIdentifier("conversation.updates")');
  });
});
