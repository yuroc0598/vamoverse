import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const find = readFileSync(new URL('../../ios-native/Vamoverse/FindScreen.swift', import.meta.url), 'utf8');
const look = readFileSync(new URL('../../ios-native/Vamoverse/FindLook.swift', import.meta.url), 'utf8');
const part = (text: string, from: string, to: string) => {
  const start = text.indexOf(from);
  const end = text.indexOf(to, start + from.length);
  return start < 0 || end < 0 ? '' : text.slice(start, end);
};

describe('Who in Find on the iPhone: a name stays on one line, whoever is chosen', () => {
  const row = part(find, 'private func whoRow(_ viewer: FindViewer) -> some View {', '\n    }\n');
  const chip = part(find, 'private struct FindChip: View {', '\n}\n');
  const pill = part(look, 'struct FindPill: View {', '\n}\n');
  const frame = part(look, 'struct FindWhoChipFrame: ViewModifier {', '\n}\n');

  it('never breaks a name of the Who row', () => {
    expect(row.match(/FindChip\(/g)).toHaveLength(2);
    expect(row.match(/style: \.who\)/g)).toHaveLength(2);
    expect(chip).toContain('wraps: style != .who');
    expect(pill).toContain('.lineLimit(wraps ? nil : 1)');
  });

  it('gives every name its own width and starts a new line when there are many children', () => {
    expect(row).toMatch(/FindFlow \{\n\s+FindChip\(title: "Me"/);
    expect(row.indexOf('ForEach(viewer.children)')).toBeGreaterThan(row.indexOf('FindFlow {'));
    const flow = part(look, 'struct FindFlow: Layout {', '\n}\n');
    expect(flow).toContain('var size = view.sizeThatFits(.unspecified)');
    expect(flow).toContain('if x > 0, x + size.width > width {');
  });

  it('is the same size with nobody, one or two people chosen', () => {
    expect(frame.match(/\bselected\b/g)).toHaveLength(3);
    expect(frame).toContain('.foregroundStyle(selected ? Color.white : EP.ink)');
    expect(frame).toContain('.background(selected ? Color(hex: 0x456E59) : Color.clear,');
    expect(frame).toContain('.frame(height: 32)');
  });
});
