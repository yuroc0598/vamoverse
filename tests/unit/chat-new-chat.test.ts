import { describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }) }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

const { NewChat, foundRow, foundTarget } = await import('@/app/(app)/messages/new/new-chat')

const contacts = {
  coaches: [
    { label: 'Ken Ito', username: 'kenito', area: 'San Jose', ntrp: null, utr: 5.2, roleLabel: 'Coach', junior: false, target: { userId: 'usr_ken' } },
  ],
  students: [
    { label: 'Maya Chen', username: 'mayachen', area: 'Fremont', ntrp: 3.5, utr: null, roleLabel: 'Player', junior: false, target: { userId: 'usr_maya' } },
  ],
  others: [
    { label: 'Dave Kim', username: 'davekim', area: 'Fremont', ntrp: null, utr: null, roleLabel: 'Parent', junior: false, target: { userId: 'usr_dave' } },
    { label: 'Leo Kim', username: 'leokim', area: 'Fremont', ntrp: null, utr: null, roleLabel: null, junior: true, target: { userId: 'usr_leo' } },
  ],
}

describe('new message picks a person (135)', () => {
  it('shows role, rating and city, but never that somebody is a parent, and never a child', () => {
    const m = renderToStaticMarkup(createElement(NewChat, { contacts: contacts as never }))
    expect(m).toContain('Dave Kim')
    expect(m).toContain('Maya Chen')
    expect(m).toContain('>Student<')
    expect(m).toContain('Player · NTRP 3.5 · Fremont')
    expect(m).toContain('Coach · UTR 5.2 · San Jose')
    expect(m).not.toContain('Leo Kim')
    expect(m).not.toContain('Parent')
  })

  it('always shows the search field, with a hint when there is nobody', () => {
    const empty = { coaches: [], students: [], others: [] }
    const m = renderToStaticMarkup(createElement(NewChat, { contacts: empty as never }))
    expect(m).toContain('id="new-chat-search"')
    expect(m).toContain('Search for a person by name, @user or phone.')
  })

  it('starts a found person with the chat search target, badges only own students', () => {
    const person = (over = {}) => ({ name: 'Noah Park', username: 'noahp', showUsername: true, playerId: 'ply_noah', target: { playerId: 'ply_noah', userId: 'usr_noah' }, area: 'Fremont', ntrp: 3.5, utr: null, roleLabel: 'Player', secondLine: null, secondName: null, ...over })
    const row = foundRow(person() as never, new Set(['ply_noah']))
    expect(row.target).toEqual({ playerId: 'ply_noah' })
    expect(row.student).toBe(true)
    expect(row.username).toBe('noahp')
    expect(foundRow(person() as never, new Set()).student).toBe(false)
    expect(foundRow(person() as never, new Set()).target).toEqual({ userId: 'usr_noah' })
    expect(foundRow(person({ showUsername: false }) as never, new Set()).username).toBeNull()
    expect(foundTarget(person({ target: { providerId: 'prv_x', userId: 'usr_noah' } }) as never, false)).toEqual({ providerId: 'prv_x' })
  })

  it('leaves the Student label away for a paid hitter', () => {
    const m = renderToStaticMarkup(createElement(NewChat, { contacts: contacts as never, hideStudent: true }))
    expect(m).toContain('Maya Chen')
    expect(m).not.toContain('>Student<')
  })
})
