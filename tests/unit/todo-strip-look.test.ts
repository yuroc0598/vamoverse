import { vi } from 'vitest'
import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { TodoStrip } from '@/components/todo-strip'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => undefined, refresh: () => undefined }) }))

const card = (id: string, person: { name: string; photoUrl: string | null } | null) => ({
  id, kind: 'move_ok', badge: true, path: '/b/1', person, text: 'Alex moved Leo’s lesson to 6 PM Thu, Dec 3. Can I make it?',
  actions: [
    { key: 'ok', label: 'OK', style: 'primary', command: 'bookings.moveAnswer', input: { bookingId: 'b1', answer: 'ok' }, path: null, confirm: null },
    { key: 'cant', label: 'Can’t make it', style: 'secondary', command: null, input: null, path: '/b/1', confirm: null },
  ],
})

const html = (cards: ReturnType<typeof card>[]) => renderToStaticMarkup(createElement(TodoStrip, { title: 'To do', cards: cards as never }))

describe('the To do rows', () => {
  it('draw the first action dark and filled and the second accent-outlined, both 44px tall, in the same order and with the same labels', () => {
    const out = html([card('move:1', null)])
    const buttons = [...out.matchAll(/<button[^>]*class="([^"]*)"[^>]*>([^<]*)</g)].map((m) => [m[2], m[1]])
    expect(buttons.map((b) => b[0])).toEqual(['OK', 'Can’t make it'])
    expect(buttons[0][1]).toMatch(/bg-gray-900 text-white/)
    expect(buttons[0][1]).not.toContain('bg-clay-500')
    expect(buttons[1][1]).toMatch(/border-clay-500/)
    expect(buttons[1][1]).toMatch(/text-clay-700/)
    expect(buttons[1][1]).not.toContain('bg-gray-900')
    for (const [, cls] of buttons) expect(cls).toMatch(/h-11/)
    expect(out).toContain('To do (1)')
    expect(out).toContain('min-[1150px]:grid-cols-2')
    expect(out).not.toContain('md:grid-cols-2')
  })

  it('lead with one small photo of the authorized person, falling back to initials, and add nothing when there is no person', () => {
    const photo = html([card('move:1', { name: 'Alex', photoUrl: '/api/photos/pho_0123456789abcdef0123456789abcdef' })])
    expect(photo).toContain('<img')
    expect(photo).toContain('pl-10')
    expect((photo.match(/<img/g) ?? []).length).toBe(1)
    const initials = html([card('move:2', { name: 'Alex', photoUrl: null })])
    expect(initials).not.toContain('<img')
    expect(initials).toMatch(/aria-hidden="true"[^>]*>A</)
    const none = html([card('move:3', null)])
    expect(none).not.toContain('pl-10')
    expect(none).not.toContain('<img')
    expect(none).not.toContain('aria-hidden="true" class="flex shrink-0')
  })
})
