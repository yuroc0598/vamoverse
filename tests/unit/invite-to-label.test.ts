import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { InviteToButton } from '@/components/chat/invite-to'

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
