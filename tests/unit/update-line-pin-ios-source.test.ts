import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// P0 (6.6 blocker): 1:1 update rows must render as update lines even when
// their message kind is 'text' — the line/bubble split keys on typed updates.
const inbox = readFileSync(new URL('../../ios-native/Vamoverse/InboxScreens.swift', import.meta.url), 'utf8');

describe('direct update lines (P0)', () => {
  it('directRow sends typed updates to the system line regardless of kind', () => {
    expect(inbox).toContain('if message.kind == "text" && !UpdateRuns.isTypedUpdate(message) { directBubble(message, threadKind: threadKind) } else { directSystemLine(message) }');
  });
});
