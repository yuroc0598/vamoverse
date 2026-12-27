import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const session = readFileSync(new URL('../../ios-native/Vamoverse/SessionScreen.swift', import.meta.url), 'utf8');
const signup = readFileSync(new URL('../../ios-native/Vamoverse/EventSignup.swift', import.meta.url), 'utf8');

describe('overbooking guard on the iPhone (6)', () => {
  it('blocks Next with the live notice when over-ticked', () => {
    expect(session).toContain('OverbookGuard.notice(ticked: playerIds.count, spotsLeft: spotsLeft)');
    expect(session).toContain('guard spotsNotice == nil else { return }');
    expect(session).toContain('"book.spotsNotice"');
  })

  it('keeps already-booked children untickable with the line', () => {
    expect(session).toContain('player.eligibility?.reason == "already_booked"');
    expect(session).toContain('Text("Already booked for this date.")');
    expect(session).toContain('.disabled(booked && !on)');
  })

  it('bounces a short quote and a lost race back to Who', () => {
    expect(session).toContain('covered < playerIds.count');
    expect(session).toContain('error.reason == "not_enough_spots"');
  })

  it('guards camp options and signed-up children at submit', () => {
    expect(signup).toContain('OverbookGuard.alreadySignedUp(name: first)');
    expect(signup).toContain('OverbookGuard.notice(ticked: booking.count, spotsLeft: free)');
    expect(signup).toContain('guard spotsNotice == nil else { return }');
    expect(signup).toContain('"signup.spotsNotice"');
  })
})
