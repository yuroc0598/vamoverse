import { describe, expect, it } from 'vitest'
import { DEFAULT_PREFERENCES, clock, firstLocalInstant, kindEnabled, kindPreference, quietUntil } from '@/server/modules/notifications/preferences'

describe('which preference governs a notification', () => {
  it('maps each real kind to exactly one control', () => {
    const cases: [string, string | null][] = [
      ['message.new', 'messages'], ['message.broadcast', 'messages'],
      ['group.added', 'groupUpdates'], ['group.renamed', 'groupUpdates'],
      ['booking.confirmed', 'bookings'], ['booking.moved', 'bookings'], ['session.cancelled', 'bookings'], ['session.moved', 'bookings'],
      ['waitlist.offered', 'bookings'], ['event.cancelled', 'bookings'], ['event.day_moved', 'bookings'], ['draw.published', 'bookings'], ['match.scheduled', 'bookings'],
      ['booking.confirm_reminder', 'bookings'], ['session.move_reminder', 'bookings'],
      ['payment.reminder', 'payments'], ['payment.received', 'payments'], ['payment.failed', 'payments'], ['package.purchased', 'payments'], ['payment.disputed', null],
      ['booking.invited', 'invites'], ['booking.requested', 'invites'], ['invite.event', 'invites'], ['invite.offering', 'invites'],
      ['connection.request', 'invites'], ['connection.accepted', 'invites'], ['event.host_invited', 'invites'],
      ['reminder.24h', 'reminder24h'], ['reminder.2h', 'reminder2h'],
      ['certification.expiring', null], ['provider.safety_reviewed', null], ['admin.safety_review', null], ['account.phone_changed', null], ['something.new', null],
    ]
    for (const [kind, expected] of cases) expect(kindPreference(kind), kind).toBe(expected)
  })

  it('exempts a payment dispute from the Payments switch only', () => {
    const paymentsOff = { ...DEFAULT_PREFERENCES, payments: false }
    expect(kindEnabled(paymentsOff, 'payment.disputed')).toBe(true)
    expect(kindEnabled(paymentsOff, 'payment.received')).toBe(false)
    expect(kindEnabled(paymentsOff, 'payment.reminder')).toBe(false)
    expect(kindEnabled(paymentsOff, 'payment.failed')).toBe(false)
  })

  it('never turns off a kind that has no control', () => {
    const everythingOff = { ...DEFAULT_PREFERENCES, messages: false, groupUpdates: false, bookings: false, payments: false, invites: false, reminder24h: false, reminder2h: false }
    expect(kindEnabled(everythingOff, 'certification.expiring')).toBe(true)
    expect(kindEnabled(everythingOff, 'admin.safety_review')).toBe(true)
    expect(kindEnabled(everythingOff, 'message.new')).toBe(false)
    expect(kindEnabled(DEFAULT_PREFERENCES, 'message.new')).toBe(true)
  })
})

describe('quiet hours', () => {
  const on = { quietHours: true, quietFrom: '22:00', quietTo: '07:00' }
  const la = 'America/Los_Angeles'

  it('is never quiet while off, and a zero-length window is never quiet', () => {
    expect(quietUntil(new Date('2026-12-08T07:00:00Z'), la, { ...on, quietHours: false })).toBeNull()
    expect(quietUntil(new Date('2026-12-08T07:00:00Z'), la, { quietHours: true, quietFrom: '22:00', quietTo: '22:00' })).toBeNull()
  })

  it('holds an overnight window until its end in the user’s own time zone', () => {
    expect(quietUntil(new Date('2026-12-08T07:30:00Z'), la, on)?.toISOString()).toBe('2026-12-08T15:00:00.000Z')
    expect(quietUntil(new Date('2026-12-08T13:59:30Z'), la, on)?.toISOString()).toBe('2026-12-08T15:00:00.000Z')
    expect(quietUntil(new Date('2026-12-08T06:00:00Z'), la, on)?.toISOString()).toBe('2026-12-08T15:00:00.000Z')
  })

  it('does not hold outside the window, including exactly at its end', () => {
    expect(quietUntil(new Date('2026-12-08T05:59:00Z'), la, on)).toBeNull()
    expect(quietUntil(new Date('2026-12-08T15:00:00Z'), la, on)).toBeNull()
    expect(quietUntil(new Date('2026-12-08T20:00:00Z'), la, on)).toBeNull()
    expect(quietUntil(new Date('2026-12-09T05:59:00Z'), la, on)).toBeNull()
  })

  it('handles a same-day window and a time zone that is ahead of UTC', () => {
    const lunch = { quietHours: true, quietFrom: '12:00', quietTo: '13:00' }
    expect(quietUntil(new Date('2026-12-08T20:15:00Z'), la, lunch)?.toISOString()).toBe('2026-12-08T21:00:00.000Z')
    expect(quietUntil(new Date('2026-12-08T21:00:00Z'), la, lunch)).toBeNull()
    expect(quietUntil(new Date('2026-12-08T14:00:00Z'), 'Asia/Tokyo', on)?.toISOString()).toBe('2026-12-08T22:00:00.000Z')
  })

  it('formats a stored time as HH:MM', () => {
    expect(clock('07:00:00')).toBe('07:00')
    expect(clock('22:00')).toBe('22:00')
  })
})

describe('quiet hours across clock changes', () => {
  const night = { quietHours: true, quietFrom: '22:00', quietTo: '07:00' }
  const la = 'America/Los_Angeles'
  const iso = (value: Date | null) => value?.toISOString() ?? null

  it('finds the first instant of a local time, a repeated time, and a time that does not exist', () => {
    expect(new Date(firstLocalInstant('2026-12-08', '07:00', la)).toISOString()).toBe('2026-12-08T15:00:00.000Z')
    expect(new Date(firstLocalInstant('2026-11-01', '01:30', la)).toISOString()).toBe('2026-11-01T08:30:00.000Z')
    expect(new Date(firstLocalInstant('2026-03-08', '02:30', la)).toISOString()).toBe('2026-03-08T10:00:00.000Z')
    expect(new Date(firstLocalInstant('2026-03-08', '03:00', la)).toISOString()).toBe('2026-03-08T10:00:00.000Z')
    expect(new Date(firstLocalInstant('2026-10-04', '02:15', 'Australia/Lord_Howe')).toISOString()).toBe('2026-10-03T15:30:00.000Z')
    expect(new Date(firstLocalInstant('2026-10-04', '02:30', 'Australia/Lord_Howe')).toISOString()).toBe('2026-10-03T15:30:00.000Z')
    expect(new Date(firstLocalInstant('2026-10-04', '03:30', 'Australia/Adelaide')).toISOString()).toBe('2026-10-03T17:00:00.000Z')
    expect(new Date(firstLocalInstant('2026-04-05', '02:30', 'Australia/Adelaide')).toISOString()).toBe('2026-04-04T16:00:00.000Z')
  })

  it('ends an ordinary night at the next 07:00 local, in standard and daylight time', () => {
    expect(iso(quietUntil(new Date('2026-12-08T07:30:00Z'), la, night))).toBe('2026-12-08T15:00:00.000Z')
    expect(iso(quietUntil(new Date('2026-07-08T07:30:00Z'), la, night))).toBe('2026-07-08T14:00:00.000Z')
  })

  it('ends the night at 07:00 local after the spring-forward and fall-back nights, not an hour late or early', () => {
    expect(iso(quietUntil(new Date('2026-03-08T06:30:00Z'), la, night))).toBe('2026-03-08T14:00:00.000Z')
    expect(iso(quietUntil(new Date('2026-03-08T09:59:00Z'), la, night))).toBe('2026-03-08T14:00:00.000Z')
    expect(iso(quietUntil(new Date('2026-11-01T06:00:00Z'), la, night))).toBe('2026-11-01T15:00:00.000Z')
    expect(iso(quietUntil(new Date('2026-11-01T09:30:00Z'), la, night))).toBe('2026-11-01T15:00:00.000Z')
    expect(quietUntil(new Date('2026-11-01T15:00:00Z'), la, night)).toBeNull()
    expect(quietUntil(new Date('2026-03-08T14:00:00Z'), la, night)).toBeNull()
  })

  it('uses the half-hour zones’ own offsets across their clock changes', () => {
    const adelaide = 'Australia/Adelaide'
    expect(iso(quietUntil(new Date('2026-10-03T13:00:00Z'), adelaide, night))).toBe('2026-10-03T20:30:00.000Z')
    expect(iso(quietUntil(new Date('2026-10-03T16:30:00Z'), adelaide, night))).toBe('2026-10-03T20:30:00.000Z')
    expect(iso(quietUntil(new Date('2026-04-04T12:00:00Z'), adelaide, night))).toBe('2026-04-04T21:30:00.000Z')
    expect(iso(quietUntil(new Date('2026-04-04T21:30:00Z'), adelaide, night))).toBeNull()
  })

  it('releases at the first valid instant after a skipped quiet end, even when the gap ends at :30', () => {
    const early = { quietHours: true, quietFrom: '00:00', quietTo: '02:15' }
    expect(iso(quietUntil(new Date('2026-10-03T14:30:00Z'), 'Australia/Lord_Howe', early))).toBe('2026-10-03T15:30:00.000Z')
    expect(iso(quietUntil(new Date('2026-10-03T15:00:00Z'), 'Australia/Lord_Howe', early))).toBe('2026-10-03T15:30:00.000Z')
    expect(quietUntil(new Date('2026-10-03T15:30:00Z'), 'Australia/Lord_Howe', early)).toBeNull()
    const laGap = { quietHours: true, quietFrom: '00:00', quietTo: '02:30' }
    expect(iso(quietUntil(new Date('2026-03-08T09:00:00Z'), la, laGap))).toBe('2026-03-08T10:00:00.000Z')
    expect(quietUntil(new Date('2026-03-08T10:00:00Z'), la, laGap)).toBeNull()
  })

  it('ends at the first occurrence of a repeated quiet end and does not go back into quiet hours in the second pass', () => {
    const repeated = { quietHours: true, quietFrom: '22:00', quietTo: '01:30' }
    expect(iso(quietUntil(new Date('2026-11-01T07:00:00Z'), la, repeated))).toBe('2026-11-01T08:30:00.000Z')
    expect(iso(quietUntil(new Date('2026-11-01T08:29:00Z'), la, repeated))).toBe('2026-11-01T08:30:00.000Z')
    expect(quietUntil(new Date('2026-11-01T08:30:00Z'), la, repeated)).toBeNull()
    expect(quietUntil(new Date('2026-11-01T09:00:00Z'), la, repeated)).toBeNull()
    expect(quietUntil(new Date('2026-11-01T09:45:00Z'), la, repeated)).toBeNull()
  })

  it('never returns a hold that is not after the moment it was asked', () => {
    const zones = ['America/Los_Angeles', 'Australia/Adelaide', 'Australia/Lord_Howe', 'Asia/Kolkata', 'Pacific/Auckland']
    const windows = [night, { quietHours: true, quietFrom: '22:00', quietTo: '01:30' }, { quietHours: true, quietFrom: '00:00', quietTo: '02:15' }, { quietHours: true, quietFrom: '02:30', quietTo: '03:00' }]
    for (const zone of zones) for (const window of windows) {
      for (let t = Date.parse('2026-03-06T00:00:00Z'); t < Date.parse('2026-03-10T00:00:00Z'); t += 17 * 60_000) {
        const until = quietUntil(new Date(t), zone, window)
        if (until) expect(until.getTime(), `${zone} ${new Date(t).toISOString()}`).toBeGreaterThan(t)
      }
      for (let t = Date.parse('2026-10-31T00:00:00Z'); t < Date.parse('2026-11-03T00:00:00Z'); t += 17 * 60_000) {
        const until = quietUntil(new Date(t), zone, window)
        if (until) expect(until.getTime(), `${zone} ${new Date(t).toISOString()}`).toBeGreaterThan(t)
      }
    }
  })
})
