import type { InviteCard } from '@/lib/invite-card'

export const INVITE_TIME_ZONE = 'America/Los_Angeles'

export function inviteLessonMaya(): InviteCard {
  return {
    inviteId: 'bkg_1',
    kind: 'lesson',
    title: 'Private lesson',
    startsAt: '2026-12-04T03:00:00.000Z',
    endsAt: '2026-12-04T04:00:00.000Z',
    timezone: INVITE_TIME_ZONE,
    place: 'Fremont Tennis Center',
    priceCents: 9000,
    invitedBy: 'Alex Rivera',
    forPlayer: null,
    answerBy: '2026-12-03T03:00:00.000Z',
    state: 'waiting',
    allowed: ['accept', 'decline'],
    days: null,
  }
}

export function inviteCampLeo(): InviteCard {
  return {
    inviteId: 'reg_1',
    kind: 'camp',
    title: 'Junior Camp',
    startsAt: '2026-12-28T17:00:00.000Z',
    endsAt: '2026-12-30T20:00:00.000Z',
    timezone: INVITE_TIME_ZONE,
    place: 'Fremont Tennis Center',
    priceCents: 25500,
    invitedBy: 'Alex Rivera',
    forPlayer: { playerId: 'ply_leo', name: 'Leo Kim' },
    answerBy: '2026-12-27T17:00:00.000Z',
    state: 'waiting',
    allowed: [],
    days: [{ date: '2026-12-28', label: '28' }, { date: '2026-12-29', label: '29' }, { date: '2026-12-30', label: '30' }],
  }
}
