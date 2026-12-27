import { describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { InviteToButton } from '@/components/chat/invite-to'
import { knownKeeps } from '@/lib/student-label'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn(), back: vi.fn() }) }))

describe('InviteToButton label (item: client-profile rename)', () => {
  it('profile usage reads Invite to a lesson', () => {
    const html = renderToStaticMarkup(createElement(InviteToButton, { playerIds: ['ply_1'], targets: [], label: 'Invite to a lesson' }))
    expect(html).toContain('Invite to a lesson')
  })
  it('default label stays Invite to', () => {
    const html = renderToStaticMarkup(createElement(InviteToButton, { playerIds: ['ply_1'], targets: [] }))
    expect(html).toContain('Invite to')
    expect(html).not.toContain('Invite to a lesson')
  })
})

describe('knownKeeps', () => {
  it('keeps askers and waiters invitable while booked and invited stay out', () => {
    expect(knownKeeps('requested')).toBe(true)
    expect(knownKeeps('cancelled')).toBe(true)
    expect(knownKeeps('confirmed')).toBe(false)
    expect(knownKeeps('waitlisted')).toBe(true)
    expect(knownKeeps('invited')).toBe(false)
  })
})
