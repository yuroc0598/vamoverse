import { describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }) }))

import type { CoHostRow } from '@/app/(app)/events/cohost-shell'
const { CoHostList, CoHostSearch } = await import('@/app/(app)/events/cohost-shell')

const row = (over: Partial<CoHostRow> = {}): CoHostRow => ({
  hostId: 'h1', userId: 'u1', name: 'Ava', slug: 'ava', role: 'cohost', status: 'accepted', ...over,
})

describe('co-host manage shell (77-3)', () => {
  it('shows pending rows as invited with Allow and Deny, and zero perms', () => {
    const m = renderToStaticMarkup(createElement(CoHostList, {
      eventId: 'e1', canManage: true,
      hosts: [row({ hostId: 'h2', userId: 'u2', name: 'Bo', slug: 'bo', status: 'pending_host_approval' })],
    }))
    expect(m).toContain('Bo')
    expect(m).toContain('Invited to co-host')
    expect(m).toContain('>Allow</button>')
    expect(m).toContain('>Deny</button>')
    expect(m).not.toContain('Co-host</span>')
  })

  it('renders unknown statuses as invited with Remove, and hides every action from non-managers and the organizer row', () => {
    const hosts = [
      { ...row({ name: 'Masked', slug: null }), status: 'something_new' } as unknown as CoHostRow,
      row({ hostId: 'h0', role: 'creator', status: 'accepted', name: 'Owen' }),
    ]
    const m = renderToStaticMarkup(createElement(CoHostList, { eventId: 'e1', canManage: true, hosts }))
    expect(m).toContain('Invited to co-host')
    expect(m).toContain('>Remove</button>')
    const plain = renderToStaticMarkup(createElement(CoHostList, { eventId: 'e1', canManage: false, hosts }))
    expect(plain).not.toContain('>Allow</button>')
    expect(plain).not.toContain('>Remove</button>')
    expect(plain).toContain('Owen')
  })

  it('offers search by name, @username, or phone — with no email path', () => {
    const m = renderToStaticMarkup(createElement(CoHostSearch, { eventId: 'e1' }))
    expect(m).toContain('Invite a co-host')
    expect(m).toContain('Name, @username, or phone')
    expect(m).not.toContain('email')
  })
})
