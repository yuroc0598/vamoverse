import { describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { confirmedLineOf, CONFIRMING_COMMANDS, mergeRows, type Confirmed } from '@/lib/todo-confirm'
import type { TodoCard } from '@/server/modules/calendar/todo-list'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const { TodoStrip, ConfirmedRow } = await import('@/components/todo-strip')

const LINE = 'Kai is in · Sat Dec 12, 9:00 AM'
const card = (id: string, over: Partial<TodoCard> = {}): TodoCard => ({
  id, kind: 'join_request', badge: true, path: `/sessions/${id}`, text: `${id} wants to join`, detail: null,
  actions: [{ key: 'approve', label: 'Let in', style: 'primary', command: 'bookings.approve', input: { bookingId: id }, path: null, confirm: null } as never],
  ...over,
} as TodoCard)

describe('Let in: only a committed confirmed outcome with a nonblank server line is confirmation', () => {
  it('returns the server line verbatim for confirmed', () => {
    expect(confirmedLineOf({ outcome: 'confirmed', confirmedLine: LINE, message: 'Kai is in. Kai Ito was told.' })).toBe(LINE)
    expect(confirmedLineOf({ outcome: 'confirmed', confirmedLine: '  padded  ' })).toBe('  padded  ')
  })

  it('never confirms Offered, Waitlisted, unknown, missing or incomplete results, even when the legacy message says is in', () => {
    const legacy = 'Lee is in. Lee Park was told.'
    for (const result of [
      { outcome: 'offered', confirmedLine: null, message: legacy }, { outcome: 'waitlisted', confirmedLine: null, message: 'x' },
      { outcome: 'offered', confirmedLine: LINE }, { outcome: 'waitlisted', confirmedLine: LINE }, { outcome: 'CONFIRMED', confirmedLine: LINE },
      { outcome: 'seated', confirmedLine: LINE }, { outcome: 7, confirmedLine: LINE }, { outcome: null, confirmedLine: LINE }, { confirmedLine: LINE },
      { outcome: 'confirmed' }, { outcome: 'confirmed', confirmedLine: null }, { outcome: 'confirmed', confirmedLine: '' }, { outcome: 'confirmed', confirmedLine: '   ' },
      { outcome: 'confirmed', confirmedLine: 5 }, { message: legacy }, {}, null, undefined, 'confirmed', 42, [],
    ]) expect(confirmedLineOf(result), JSON.stringify(result)).toBeNull()
  })

  it('only the Let in command is confirming', () => {
    expect([...CONFIRMING_COMMANDS]).toEqual(['bookings.approve'])
  })
})

describe('Let in: the row is replaced in place and survives the refresh that drops it', () => {
  const kept = (index: number, line = LINE): Confirmed => ({ line, href: '/sessions/b', index, refocus: false })

  it('replaces the same card where it stands and leaves its neighbours alone', () => {
    const rows = mergeRows([card('a'), card('b'), card('c')], { b: kept(1) })
    expect(rows.map((r) => [r.kind, r.kind === 'card' ? r.card.id : r.id])).toEqual([['card', 'a'], ['confirmed', 'b'], ['card', 'c']])
  })

  it('keeps the confirmed row at its place after the server list no longer has the request', () => {
    const rows = mergeRows([card('a'), card('c')], { b: kept(1) })
    expect(rows.map((r) => [r.kind, r.kind === 'card' ? r.card.id : r.id])).toEqual([['card', 'a'], ['confirmed', 'b'], ['card', 'c']])
    const empty = mergeRows([], { b: kept(0) })
    expect(empty).toHaveLength(1)
    expect(empty[0]).toMatchObject({ kind: 'confirmed', id: 'b' })
  })

  it('clamps a stale index, keeps several confirmations in their order and never duplicates', () => {
    const rows = mergeRows([card('a')], { x: kept(5, 'X'), y: kept(2, 'Y') })
    expect(rows.map((r) => (r.kind === 'confirmed' ? r.confirmed.line : 'card'))).toEqual(['card', 'Y', 'X'])
    const both = mergeRows([card('b')], { b: kept(0) })
    expect(both).toHaveLength(1)
  })

  it('renders the confirmation as plain text of the server line, with the same route and no Let in action', () => {
    const m = renderToStaticMarkup(createElement(ConfirmedRow, { confirmed: { line: LINE, href: '/sessions/b', index: 0, refocus: false } }))
    expect(m).toContain(`>${LINE}<`)
    expect(m).toContain('href="/sessions/b"')
    expect(m).toContain('data-confirmed="true"')
    expect(m).not.toContain('<button')
    expect(m).not.toContain('Let in')
  })

  it('the strip keeps an always-mounted polite status region and marks pending as aria-disabled so focus stays on the button', () => {
    const m = renderToStaticMarkup(createElement(TodoStrip, { title: 'To do', cards: [card('a')] }))
    expect(m).toContain('role="status" aria-live="polite" class="sr-only"')
    expect(m).toContain('To do (1)')
    expect(m).toContain('>Let in<')
    expect(m).not.toContain('data-confirmed')
    expect(m).not.toMatch(/<button[^>]* disabled=/)
    const empty = renderToStaticMarkup(createElement(TodoStrip, { title: 'To do', cards: [] }))
    expect(empty).toContain('role="status"')
    expect(empty).not.toContain('<section')
  })

  it('source: the success toast of the Let in command is never the legacy message', async () => {
    const { readFileSync } = await import('fs')
    const src = readFileSync('src/components/todo-strip.tsx', 'utf8')
    expect(src).toContain('CONFIRMING_COMMANDS.has(action.command)')
    expect(src.match(/toast\.success\(/g)).toHaveLength(1)
    expect(src).toMatch(/else toast\.success\(/)
    expect(src).not.toMatch(/confirmedLine\b/)
    expect(src).not.toMatch(/ disabled=\{/)
    expect(src.match(/aria-disabled=\{busy\}/g)).toHaveLength(3)
  })
})
