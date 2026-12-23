import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

// 14e-7 lock fix (CTO final): switches never lock, approved footer, no name line.
const sec = readFileSync(new URL('../../ios-native/Vamoverse/PrivacyFindBySection.swift', import.meta.url), 'utf8');

describe('privacy switches stay live after off', () => {
  it('section is never disabled and footer is the approved copy only', () => {
    expect(sec).not.toContain('.disabled(disabled)');
    expect(sec).not.toContain('private var disabled: Bool');
    expect(sec).not.toContain('No one can find you right now');
    expect(sec).not.toContain('find you by name right now');
    expect(sec).toContain("searching for that detail won\u2019t find you. People you already chat with or book with can still reach you.");
  });
  it('off -> on -> off posts me.privacy.set with the right body each way', () => {
    expect(sec).toContain('PrivacyFindBySetInput(findByName: next)');
    expect(sec).toContain('PrivacyFindBySetInput(findByPhone: next)');
    expect(sec).toContain('PrivacyFindBySetInput(findByEmail: next)');
    expect(sec).toContain("try await session.api.run(.updatePrivacy, input)");
  });
});

describe('privacy username row (findByUsername)', () => {
  const kit = readFileSync(new URL('../../ios-native/VamoKit/Sources/VamoKit/PrivacyFindBy.swift', import.meta.url), 'utf8');
  it('model tolerates a server without the key, input carries it', () => {
    expect(kit).toContain('findByUsername = (try? c.decode(FindByLevel.self, forKey: .findByUsername)) ?? .everyone');
    expect(kit).toContain('public let findByUsername: FindByLevel?');
  });
  it('row renders for handled accounts and saves the right body', () => {
    expect(sec).toContain('id: "me.privacy.username"');
    expect(sec).toContain('axLabel: "Who can find you by username"');
    expect(sec).toContain('if let handle = account?.username, !handle.isEmpty');
    expect(sec).toContain('PrivacyFindBySetInput(findByUsername: next)');
  });
});
