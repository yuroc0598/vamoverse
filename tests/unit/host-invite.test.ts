import { describe, expect, test } from 'vitest'
import { ApiError } from '@/lib/api'
import { hostInviteAnswerEnd, hostInvitePermLines } from '@/lib/host-invite'

describe('hostInvitePermLines', () => {
  test('true permissions become plain sentences in order', () => {
    expect(hostInvitePermLines({ canViewSignups: true, canEditEvent: false, canMessage: true, canDelete: false })).toEqual([
      "See who's signed up.",
      'Message the group.',
    ])
  })
  test('no true permissions means no list', () => {
    expect(hostInvitePermLines({ canViewSignups: false })).toEqual([])
    expect(hostInvitePermLines(null)).toEqual([])
  })
})

describe('hostInviteAnswerEnd', () => {
  test('a gone invite ends with one sentence', () => {
    expect(hostInviteAnswerEnd(new ApiError('Invite', 404, 'not_found'))).toEqual({ terminal: true, text: "This invitation isn't open any more." })
  })
  test('a non-coach answer ends with the server sentence', () => {
    expect(hostInviteAnswerEnd(new ApiError('Only coaches can co-host.', 400, 'bad_request', { reason: 'not_a_coach' }))).toEqual({ terminal: true, text: 'Only coaches can co-host.' })
  })
  test('anything else stays on the buttons', () => {
    expect(hostInviteAnswerEnd(new ApiError('Down', 500, 'internal'))).toEqual({ terminal: false })
    expect(hostInviteAnswerEnd(new Error('net'))).toEqual({ terminal: false })
  })
})
