import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Build 70 item 2: labeled .contain containers swallowed children (D: AXGroups
// with zero children). Containers keep .contain + identifier, NO label.
const views = readFileSync(new URL('../../ios-native/Vamoverse/CalendarAgendaViews.swift', import.meta.url), 'utf8');
const pearl = readFileSync(new URL('../../ios-native/Vamoverse/EmeraldPearl.swift', import.meta.url), 'utf8');

describe('calendar AX containers expose children', () => {
  it('chips container has no label', () => {
    expect(views).toContain('.accessibilityIdentifier("calendar.chips")');
    expect(views).not.toContain('.accessibilityLabel("Show")');
  });
  it('segmented container has no label', () => {
    expect(pearl).toContain('.accessibilityIdentifier(identifier ?? "")');
    expect(pearl).not.toContain('.accessibilityLabel(label ?? "")');
  });
  it('per-child labels + selected traits stay', () => {
    expect(views).toContain('.accessibilityLabel(chip.label)');
    expect(pearl).toContain('.accessibilityLabel(option.label)');
  });
  it('See-my-page button is not combined away', () => {
    const edit = readFileSync(new URL('../../ios-native/Vamoverse/MyPageEditScreen.swift', import.meta.url), 'utf8');
    expect(edit).toContain('.accessibilityIdentifier("mypageEdit.seeMyPage")');
  });
});
