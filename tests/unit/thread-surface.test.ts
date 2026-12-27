import { describe, expect, it, vi } from 'vitest'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { BackLink } from '@/components/back-to-me'
import { SurfaceView } from '@/components/chat/thread-surface'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }) }))

const h = React.createElement
const header = h('div', null, h('h1', null, 'Doubles Clinic with Alex'), h('p', null, 'Fri 6:30 PM · 2 players'), h('a', { href: '/messages/cnv_old/info' }, 'More'), h('button', null, 'Invite to'), h('a', { href: '/messages/cnv_old/info' }, 'Settings'))
const body = h('div', null, h('p', null, 'Anyone need a ride Wednesday?'), h('textarea', { defaultValue: 'my unsent draft' }), h('button', null, 'Reply to Alex'), h('a', { href: '/people/ply_old' }, 'Maya Chen'))

const view = (invalid: boolean) => SurfaceView({ invalid, header, children: body })

describe('the terminal state', () => {
  const markup = renderToStaticMarkup(view(true) as React.ReactElement)

  it('has exactly one anchor: the existing Chat label, pointing to /messages, and nothing else interactive', () => {
    expect(markup.match(/<a /g)).toHaveLength(1)
    expect(markup).toMatch(/<a [^>]*href="\/messages"[^>]*>/)
    expect(markup).toContain('Chat')
    expect(markup).not.toMatch(/<(button|input|textarea|select|form|dialog)/)
    expect(markup).not.toContain('role=')
    expect(markup).not.toMatch(/href="\/messages\//)
  })

  it('is a non-prefetching link', () => {
    const element = view(true) as React.ReactElement<{ href: string; label: string; prefetch?: boolean }>
    expect(element.type).toBe(BackLink)
    expect(element.props).toMatchObject({ href: '/messages', label: 'Chat', prefetch: false })
    const link = BackLink(element.props) as React.ReactElement<{ prefetch?: boolean; href: string }>
    expect(link.props.prefetch).toBe(false)
    expect(link.props.href).toBe('/messages')
  })

  it('keeps nothing of the old session: not the title, subtitle, names, message text, draft, labels, thread or info links', () => {
    for (const old of ['Doubles Clinic', 'Fri 6:30', 'players', 'Alex', 'Maya', 'ride Wednesday', 'unsent draft', 'Invite to', 'Reply to', 'More', 'Settings', 'cnv_old', 'ply_old', '/info']) expect(markup).not.toContain(old)
    expect(markup.replace(/<[^>]+>/g, '').trim()).toBe('Chat')
  })
})

describe('the live surface', () => {
  it('renders the header and the conversation, and no back-only link', () => {
    const markup = renderToStaticMarkup(view(false) as React.ReactElement)
    expect(markup).toContain('Doubles Clinic with Alex')
    expect(markup).toContain('Anyone need a ride Wednesday?')
    expect(markup).toContain('my unsent draft')
  })

  it('BackLink keeps its existing default (prefetch left to Next) everywhere else', () => {
    const link = BackLink({ href: '/messages', label: 'Chat' }) as React.ReactElement<{ prefetch?: boolean }>
    expect(link.props.prefetch).toBeUndefined()
  })
})
