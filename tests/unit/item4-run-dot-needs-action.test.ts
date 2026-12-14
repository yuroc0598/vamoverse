import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
const inbox = readFileSync(new URL('../../ios-native/Vamoverse/InboxScreens.swift', import.meta.url), 'utf8');
describe('collapsed-run dot follows thread needsAction (§4)', () => {
  it('run dot requires thread needsAction AND an answerable line in the run', () => {
    expect(inbox).toContain('(conversation?.thread.needsAction ?? false) && run.messages.contains(where: { isAnswerable($0) })');
    expect(inbox).not.toContain('hasOpenAction');
    expect(inbox).not.toContain('needsAction && lines.contains { isAnswerable($0) }');
  });
  it('open action: row dot reads the thread signal', () => {
    expect(inbox).toContain('if thread.needsAction {');
  });
  it('answered/none: the old line-only gate is gone', () => {
    expect(inbox).not.toContain('hasOpenAction: Bool {\n        lines.contains');
  });
});

describe('detail thread carries the signal', () => {
  it('Conversation.Thread tolerates needsAction', () => {
    const models = readFileSync(new URL('../../ios-native/VamoKit/Sources/VamoKit/PlayerModels.swift', import.meta.url), 'utf8');
    expect(models).toContain('public let needsAction: Bool?');
  });
});
