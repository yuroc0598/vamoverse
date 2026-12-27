import type { MoveCard } from '@/lib/move-card'

export const MOVE_TIME_ZONE = 'America/Los_Angeles'

export function moveCard271(): MoveCard {
  return {
    changeId: 'chg_1',
    version: 'v_a1',
    kind: 'class',
    askedBy: 'coach',
    askedByName: 'Alex Rivera',
    state: 'open',
    appliedBy: null,
    endReason: null,
    endedBy: null,
    replacedBy: null,
    reason: { key: 'court_availability', label: 'Court availability' },
    note: null,
    ifDeclined: null,
    answerBy: '2026-12-05T22:00:00.000Z',
    coachAnswer: null,
    dates: [{
      sessionId: 'ses_1',
      title: 'Group lesson',
      timezone: MOVE_TIME_ZONE,
      kind: 'group',
      changes: ['time'],
      old: { startsAt: '2026-12-05T22:00:00.000Z', endsAt: '2026-12-05T23:00:00.000Z', place: 'Fremont Tennis Center' },
      new: { startsAt: '2026-12-05T23:00:00.000Z', endsAt: '2026-12-06T00:00:00.000Z', place: 'Fremont Tennis Center' },
      state: 'open',
      bookings: [
        {
          bookingId: 'bkg_noah', playerId: 'ply_noah', state: 'booked',
          ifMoves: { freeCancelUntil: '2026-12-04T23:00:00.000Z', chargeAt: null, chargedAtOnce: false },
          back: { totalCents: 5680, lines: [{ way: 'card', method: null, priceCents: 5500, cardFeeCents: 180, lessons: 0 }] },
          clashes: [],
        },
        {
          bookingId: 'bkg_leo', playerId: 'ply_leo', state: 'booked',
          ifMoves: { freeCancelUntil: '2026-12-04T23:00:00.000Z', chargeAt: null, chargedAtOnce: false },
          back: { totalCents: 5680, lines: [{ way: 'card', method: null, priceCents: 5500, cardFeeCents: 180, lessons: 0 }] },
          clashes: [],
        },
      ],
    }],
    players: [
      { playerId: 'ply_noah', name: 'Noah Kim', family: null, answer: 'pending', allowed: ['answer'] },
      { playerId: 'ply_leo', name: 'Leo Kim', family: null, answer: 'pending', allowed: ['answer'] },
    ],
    counts: { accepted: 0, declined: 0, pending: 2, total: 2 },
    allowed: ['answer'],
  }
}
