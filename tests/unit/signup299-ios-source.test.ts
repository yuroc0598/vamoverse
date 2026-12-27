import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const signup = readFileSync(new URL('../../ios-native/Vamoverse/EventSignup.swift', import.meta.url), 'utf8');
const events = readFileSync(new URL('../../ios-native/VamoKit/Sources/VamoKit/Events.swift', import.meta.url), 'utf8');

describe('sign up another child on the iPhone (299)', () => {
  it('names a rejoining child and preselects only them, never a new sibling', () => {
    expect(events).toContain('Sign up \\(');
    expect(signup).toContain('SignUpAnotherCopy.candidates');
    expect(signup).toContain('SignUpAnotherCopy.droppedOut(registrations: page.myRegistrations, playerId: candidates[0].playerId)');
    expect(signup).toContain('anotherPlayerIds = rejoin ? [candidates[0].playerId] : []');
  })

  it('orders the days by time', () => {
    expect(signup).toContain('d.days.sorted { $0.startsAt < $1.startsAt }');
  })
})
