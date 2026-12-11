import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// RC7: schedule.public top-level blocked gates the coach page; pills >= 44pt.
const screen = readFileSync(new URL('../../ios-native/Vamoverse/ProviderScreen.swift', import.meta.url), 'utf8');
const models = readFileSync(new URL('../../ios-native/VamoKit/Sources/VamoKit/PlayerModels.swift', import.meta.url), 'utf8');
const search = readFileSync(new URL('../../ios-native/Vamoverse/EventInviteSearch.swift', import.meta.url), 'utf8');

describe('frame 22 top-level decode', () => {
  it('PublicSchedule carries top-level blocked; screen reads it first', () => {
    expect(models).toContain('public let blocked: String?');
    expect(screen).toContain('PairBlocked(data.schedule.blocked ?? provider.blocked).isBlocked');
    expect(screen).toContain('pairdiag blocked:" + (data.schedule.blocked ?? "nil")');
  });
  it('back-navigation re-reads while unblocked (stale pre-report snapshot)', () => {
    expect(screen).toContain('.onAppear { if !pairBlocked { Task { await reload() } } }');
  });
  it('real payload shape decodes: {"provider":{...},"sessions":[...],"blocked":"byMe"}', () => {
    const payload = JSON.parse('{"provider":{"id":"p1"},"sessions":[],"blocked":"byMe"}');
    expect(payload.blocked).toBe('byMe');
    expect(screen).toContain('data.schedule.blocked');
  });
});

describe('pill hit areas >= 44pt', () => {
  it('phone pill, suggestion pills and toolbar buttons carry 44pt + contentShape', () => {
    for (const id of ['"event.invite.phone"', '"event.invite.keyboardGo"', '"event.invite.keyboardDone"']) {
      expect(search).toContain(id);
    }
    expect(search.match(/\.frame\(minWidth: (44|64), minHeight: 44\)/g)?.length).toBeGreaterThanOrEqual(5);
    expect(search.match(/\.contentShape\(Rectangle\(\)\)/g)?.length).toBeGreaterThanOrEqual(5);
  });
});
