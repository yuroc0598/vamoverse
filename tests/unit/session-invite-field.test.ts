import { describe, expect, it } from 'vitest'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { SessionInviteField, formatInvitePhone, inviteFieldState } from '@/components/session-invite-field'

const known = [{ id: 'ply_1', name: 'Maya Chen' }]
const render = (props: Partial<React.ComponentProps<typeof SessionInviteField>> = {}) =>
  renderToStaticMarkup(
    React.createElement(SessionInviteField, {
      eventTitle: 'Cardio Tennis', spotsLeft: 3, waitlistCount: 0, known,
      pendingInvite: false, pendingText: false, onInvite: () => undefined, onText: () => undefined, ...props,
    }),
  )

describe('inviting from a class (94, 159)', () => {
  it('reads a name, an unknown name, a short number and a full number', () => {
    expect(inviteFieldState('', known)).toEqual({ kind: 'idle' })
    expect(inviteFieldState('maya', known)).toEqual({ kind: 'known', person: known[0] })
    expect(inviteFieldState('Zoe', known)).toEqual({ kind: 'unknown' })
    expect(inviteFieldState('415555', known)).toEqual({ kind: 'shortPhone' })
    expect(inviteFieldState('4155550142', known)).toEqual({ kind: 'phone', digits: '4155550142' })
    expect(formatInvitePhone('4155550142')).toBe('(415) 555-0142')
  })

  it('offers Invite with the spots, or the full line with the waitlist', () => {
    const open = render({ initialQuery: 'maya' })
    expect(open).toContain('3 spots left.')
    expect(open).toContain('Maya Chen')
    expect(open).toContain('Invite to this session')
    expect(open).not.toContain('disabled=""')
    const full = render({ initialQuery: 'maya', spotsLeft: 0, waitlistCount: 2 })
    expect(full).toContain('Full · 2 on waitlist · Raise the player limit in Edit to invite someone.')
    expect(full).toContain('disabled=""')
  })

  it('walks a phone number from typing to Send text, off when full', () => {
    expect(render({ initialQuery: 'Zoe' })).toContain('No one by that name. Enter a phone number to text an invite.')
    expect(render({ initialQuery: '415' })).toContain('Keep typing. A phone number needs 10 digits.')
    const text = render({ initialQuery: '4155550142' })
    expect(text).toContain('Text an invite to (415) 555-0142')
    expect(text).toContain('They get a link to join Cardio Tennis.')
    expect(text).toContain('Send text')
    expect(text).not.toContain('disabled=""')
    const full = render({ initialQuery: '4155550142', spotsLeft: 0 })
    expect(full).toContain('Full. Raise the player limit in Edit first.')
    expect(full).toContain('disabled=""')
  })
})
