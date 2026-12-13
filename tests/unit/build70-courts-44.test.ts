import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Build 70 item 3: courts rows 44 = 28pt content (frame INSIDE padding) + 8/8.
const screen = readFileSync(new URL('../../ios-native/Vamoverse/MyPageEditScreen.swift', import.meta.url), 'utf8');

describe('courts rows 44pt', () => {
  it('minHeight sits on the text stack inside the row padding', () => {
    const body = screen.slice(screen.indexOf('private struct MyPageEditRow'), screen.indexOf('private struct MyPageBioEditor'));
    expect(body.indexOf('.frame(minHeight: rowMinHeight)')).toBeLessThan(body.indexOf('.padding(.vertical, rowVPadding)'));
    expect(screen).toContain('rowMinHeight: 28, rowVPadding: 8, rowHPadding: 12, fillHeight: true');
  });
  it('hairlines sit full-width between courts rows only', () => {
    const block = screen.slice(screen.indexOf('private func courtRows'), screen.indexOf('private func removeCourt'));
    expect(block).toContain('if index > 0 { Divider() }');
    expect(block).not.toContain('padding(.leading, 14)');
    expect(block).not.toContain('if !courts.isEmpty');
  });
  it('other sections keep legacy padding', () => {
    expect(screen).toContain('var rowVPadding: CGFloat = 18');
    expect(screen).toContain('var rowHPadding: CGFloat = 14');
  });
});
