import { describe, expect, it } from 'vitest'
import {
  inviteCancelBody,
  inviteCancelTitle,
  inviteCardView,
  inviteDeclineSession,
  inviteDeclineTitle,
  inviteDeclineTold,
  inviteSessionWord,
  inviteWhen,
  laterInviteDrawsLine,
} from '@/lib/invite-card-view'
import type { InviteCard } from '@/lib/invite-card'
import { inviteCampLeo, inviteLessonMaya, INVITE_TIME_ZONE } from './invite-card-data'

const TZ = INVITE_TIME_ZONE
const maya = { isCoach: false, timeZone: TZ }
const alex = { isCoach: true, timeZone: TZ }

describe('invite card band and rows (16)', () => {
  it('names the inviter, the kind and the session rows', () => {
    const view = inviteCardView(inviteLessonMaya(), maya)
    expect(view.band).toEqual({ color: '#1F5FA8', text: 'Alex invites you', kindWord: 'Private' })
    expect(view.title).toBe('Private lesson')
    expect(view.when).toBe('Thu, Dec 3 · 7–8 PM')
    expect(view.place).toBe('Fremont Tennis Center')
    expect(view.price).toBe('$90')
    expect(view.priceBox).toBe(true)
  })
  it('the inviter reads You sent with the long kind word', () => {
    const view = inviteCardView(inviteLessonMaya(), alex, new Date(), { peerName: 'Maya Chen' })
    expect(view.band.text).toBe('You sent an invitation')
    const group: InviteCard = { ...inviteLessonMaya(), kind: 'group', title: 'Cardio Tennis' }
    expect(inviteCardView(group, alex).band.kindWord).toBe('Group lesson')
    expect(inviteCardView(group, maya).band.kindWord).toBe('Group lesson')
  })
  it('a camp names the child and spans the days', () => {
    const view = inviteCardView(inviteCampLeo(), maya)
    expect(view.band).toEqual({ color: '#0B6E73', text: 'Alex invites you', kindWord: 'Camp' })
    expect(view.title).toBe('Junior Camp · Leo')
    expect(view.when).toBe('Dec 28–30 · 9 AM–noon')
    expect(view.price).toBe('$255')
    expect(view.priceBox).toBe(false)
  })
  it('a camp with a cancelled middle day names the days that are left', () => {
    const card = inviteCampLeo()
    card.days = [{ date: '2026-12-28', label: '28' }, { date: '2026-12-30', label: '30' }]
    expect(inviteCardView(card, maya).when).toBe('Dec 28 and Dec 30 · 9 AM–noon')
  })

  it('a cancelled camp keeps the band and title with only the grey box', () => {
    const card = inviteCampLeo()
    card.state = 'event_cancelled'
    const view = inviteCardView(card, maya)
    expect(view.bare).toBe(true)
    expect(view.title).toBe('Junior Camp · Leo')
    expect(view.answers).toEqual([{ tone: 'off', title: 'Junior Camp was cancelled.', detail: 'No days remain.' }])
    expect(view.buttons).toEqual([])
  })
  it('a hidden child leaves no name', () => {
    const card = inviteCampLeo()
    card.forPlayer = { playerId: 'ply_x', name: null }
    expect(inviteCardView(card, maya).title).toBe('Junior Camp')
  })
})

describe('invite card waiting (16)', () => {
  it('the invited side answers, never in a box', () => {
    const view = inviteCardView(inviteLessonMaya(), maya)
    expect(view.need).toEqual({ title: 'Your answer is needed', detail: 'Answer by Wed, Dec 2 at 7 PM.' })
    expect(view.answers).toEqual([])
    expect(view.buttons).toEqual([
      { key: 'accept', label: 'Accept', primary: true },
      { key: 'decline', label: 'Decline', primary: false },
    ])
  })
  it('a camp opens its event instead', () => {
    const view = inviteCardView(inviteCampLeo(), maya)
    expect(view.buttons).toEqual([{ key: 'viewInvite', label: 'View invite', primary: true }])
  })
  it('the inviter waits and cancels in red words', () => {
    const card = inviteLessonMaya()
    card.allowed = ['cancel']
    const view = inviteCardView(card, alex, new Date(), { peerName: 'Maya Chen' })
    expect(view.need).toBeNull()
    expect(view.answers).toEqual([{ tone: 'waiting', title: 'Waiting for Maya', detail: 'Answer by Wed, Dec 2 at 7 PM.' }])
    expect(view.buttons).toEqual([{ key: 'cancel', label: 'Cancel invite', primary: false, danger: true }])
  })
  it('only allowed actions show', () => {
    const card = inviteLessonMaya()
    card.allowed = ['decline']
    const view = inviteCardView(card, maya)
    expect(view.buttons).toEqual([{ key: 'decline', label: 'Decline', primary: true }])
  })
})

describe('invite card answers', () => {
  const states: InviteCard['state'][] = ['accepted', 'declined', 'expired', 'cancelled', 'blocked']
  it('ended cards carry no buttons', () => {
    for (const state of states) {
      expect(inviteCardView({ ...inviteLessonMaya(), state }, maya).buttons).toEqual([])
      expect(inviteCardView({ ...inviteLessonMaya(), state }, alex).buttons).toEqual([])
    }
  })
  it('accepted books the reader or the child', () => {
    expect(inviteCardView({ ...inviteLessonMaya(), state: 'accepted' }, maya).answers).toEqual([
      { tone: 'yes', title: 'You accepted', detail: 'You’re booked.' },
    ])
    expect(inviteCardView({ ...inviteCampLeo(), state: 'accepted' }, maya).answers).toEqual([
      { tone: 'yes', title: 'You accepted', detail: 'Leo is booked.' },
    ])
    expect(inviteCardView({ ...inviteLessonMaya(), state: 'accepted' }, alex, new Date(), { peerName: 'Maya Chen' }).answers).toEqual([
      { tone: 'yes', title: 'Maya accepted', detail: 'Maya is booked.' },
    ])
  })
  it('declined, expired, cancelled and blocked read the table', () => {
    expect(inviteCardView({ ...inviteLessonMaya(), state: 'declined' }, maya).answers).toEqual([
      { tone: 'no', title: 'You declined', detail: 'Nothing was booked or charged.' },
    ])
    expect(inviteCardView({ ...inviteLessonMaya(), state: 'declined' }, alex, new Date(), { peerName: 'Maya Chen' }).answers).toEqual([
      { tone: 'no', title: 'Maya declined', detail: 'Nothing was booked or charged.' },
    ])
    expect(inviteCardView({ ...inviteLessonMaya(), state: 'expired' }, maya).answers).toEqual([
      { tone: 'off', title: 'No answer in time', detail: 'The invite ended. Nothing was booked or charged.' },
    ])
    expect(inviteCardView({ ...inviteLessonMaya(), state: 'expired', endReason: null }, maya).answers).toEqual([
      { tone: 'off', title: 'No answer in time', detail: 'The invite ended. Nothing was booked or charged.' },
    ])
    expect(inviteCardView({ ...inviteLessonMaya(), state: 'expired', endReason: 'unavailable' }, maya).answers).toEqual([
      { tone: 'off', title: 'This invite is no longer available', detail: 'Nothing was booked or charged.' },
    ])
    expect(inviteCardView({ ...inviteLessonMaya(), state: 'expired', endReason: 'unavailable' }, alex, new Date(), { peerName: 'Maya Chen' }).answers).toEqual([
      { tone: 'off', title: 'This invite is no longer available', detail: 'Nothing was booked or charged.' },
    ])
    expect(inviteCardView({ ...inviteLessonMaya(), state: 'cancelled' }, maya).answers).toEqual([
      { tone: 'off', title: 'Alex cancelled this invite', detail: 'Nothing was booked or charged.' },
    ])
    expect(inviteCardView({ ...inviteLessonMaya(), state: 'cancelled' }, alex).answers).toEqual([
      { tone: 'off', title: 'You cancelled this invite', detail: 'Nothing was booked or charged.' },
    ])
    expect(inviteCardView({ ...inviteLessonMaya(), state: 'blocked' }, maya).answers).toEqual([
      { tone: 'off', title: 'This invite is no longer available', detail: 'Nothing was booked or charged.' },
    ])
  })
})

describe('invite decline question (127)', () => {
  it('names the child when there is one', () => {
    expect(inviteDeclineTitle(inviteLessonMaya())).toBe('Decline this invite?')
    expect(inviteDeclineTitle(inviteCampLeo())).toBe('Decline Leo’s invite?')
  })
  it('repeats the session on one line', () => {
    expect(inviteDeclineSession(inviteLessonMaya())).toBe('Private lesson · Thu, Dec 3 · 7–8 PM')
    expect(inviteSessionWord(inviteCampLeo())).toBe('Junior Camp')
  })
  it('tells who is told, with the free spot for shared sessions', () => {
    expect(inviteDeclineTold(inviteLessonMaya())).toBe('Alex is told. Nothing is charged.')
    expect(inviteDeclineTold({ ...inviteLessonMaya(), kind: 'group' })).toBe('Alex is told, and someone else can have the spot. Nothing is charged.')
  })
})

describe('invite cancel question (18)', () => {
  it('names the invitee and the session', () => {
    expect(inviteCancelTitle('Maya')).toBe('Cancel the invite to Maya?')
    expect(inviteCancelBody(inviteLessonMaya(), 'Maya')).toBe(
      'Private lesson, Thu, Dec 3 at 7 PM. Maya hasn’t accepted, so nothing was paid. Maya is told.',
    )
  })
})

describe('invite moments', () => {
  it('spans camp days with noon at midday', () => {
    expect(inviteWhen('2026-12-04T03:00:00.000Z', '2026-12-04T04:00:00.000Z', TZ)).toBe('Thu, Dec 3 · 7–8 PM')
    expect(inviteWhen('2026-12-28T17:00:00.000Z', '2026-12-30T20:00:00.000Z', TZ)).toBe('Dec 28–30 · 9 AM–noon')
  })
})

describe('later invite updates (138)', () => {
  it('draws a line for cancelled and declined, nothing for the rest', () => {
    expect(laterInviteDrawsLine('cancelled')).toBe(true)
    expect(laterInviteDrawsLine('declined')).toBe(true)
    for (const state of ['waiting', 'accepted', 'expired', 'blocked', 'event_cancelled'] as const) {
      expect(laterInviteDrawsLine(state)).toBe(false)
    }
  })
})
