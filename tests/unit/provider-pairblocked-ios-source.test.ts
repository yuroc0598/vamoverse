import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Frame 22: pair-blocked provider page gates on schedule.public provider.blocked.
const screen = readFileSync(new URL('../../ios-native/Vamoverse/ProviderScreen.swift', import.meta.url), 'utf8');
const models = readFileSync(new URL('../../ios-native/VamoKit/Sources/VamoKit/PlayerModels.swift', import.meta.url), 'utf8');
const pair = readFileSync(new URL('../../ios-native/VamoKit/Sources/VamoKit/PairBlock.swift', import.meta.url), 'utf8');

describe('provider pair-blocked', () => {
  it('Provider decodes the blocked key (byMe/byThem/none)', () => {
    expect(models).toContain('public let blocked: String?');
    expect(pair).toContain('case byMe');
    expect(pair).toContain('public var isBlocked: Bool { self != .none }');
  });
  it('note + Book/Message disables key off pairBlocked', () => {
    expect(screen).toContain('"provider.blockedNote"');
    expect(screen).toContain('.disabled(pairBlocked)');
    expect(screen).toContain('.disabled(busy || pairBlocked)');
  });
  it('byMe offers Unblock (resolve thread, unblock, toast, reload)', () => {
    expect(screen).toContain('"provider.unblock"');
    expect(screen).toContain('if let tid = await threadIdFor(provider) { await unblockProvider(provider, threadId: tid, reload: reload) }');
    expect(screen).toContain('.messagesUnblock, ThreadActionInput(threadId: threadId)');
    expect(screen).toContain('"Unblocked."');
  });
  it('DIAG probe exposes raw blocked + caps flag', () => {
    expect(screen).toContain('"provider.pairdiag"');
    expect(screen).toContain('capabilities.enabled(.reportV3)');
  });
});

describe('person page pair-blocked', () => {
  const student = readFileSync(new URL('../../ios-native/Vamoverse/StudentScreen.swift', import.meta.url), 'utf8');
  const cmds = readFileSync(new URL('../../ios-native/VamoKit/Sources/VamoKit/ProviderCommands.swift', import.meta.url), 'utf8');
  it('ClientDetail decodes blocked tolerantly; Invite/Message gate + note', () => {
    expect(cmds).toContain('public let blocked: String?');
    expect(student).toContain('"student.blockedNote"');
    expect(student).toContain('"student.message"');
    expect(student).toContain('"student.invite"');
    expect(student.match(/\.disabled\(pairBlocked\)/g)?.length).toBeGreaterThanOrEqual(3);
  });
});
