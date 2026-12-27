import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const events = readFileSync(new URL('../../ios-native/VamoKit/Sources/VamoKit/Events.swift', import.meta.url), 'utf8');
const screens = readFileSync(new URL('../../ios-native/Vamoverse/EventScreens.swift', import.meta.url), 'utf8');
const signup = readFileSync(new URL('../../ios-native/Vamoverse/EventSignup.swift', import.meta.url), 'utf8');

describe('unlimited camp spots on the iPhone (no number)', () => {
  it('hides spots only when both capacities are missing', () => {
    expect(events).toContain('eventCapacity == nil && groupCapacity == nil');
    expect(events).toContain('withoutSeats');
  })

  it('strips the seats segment on the event, manage and sign-up pages', () => {
    expect(screens).toContain('EventSpots.withoutSeats(line)');
    expect(screens).toContain('EventSpots.withoutSeats($0)');
    expect(signup).toContain('EventSpots.withoutSeats($0)');
  })
})
