import { readFileSync } from 'fs'
import { describe, expect, it, vi } from 'vitest'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }) }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

const { toItem } = await import('@/app/(app)/messages/[id]/to-item')
const { classSizeLine } = await import('@/lib/format')

const page = readFileSync('src/app/(app)/messages/[id]/page.tsx', 'utf8')
const convo = readFileSync('src/app/(app)/messages/[id]/conversation.tsx', 'utf8')

const msg = (over: Record<string, unknown> = {}) => ({
  id: 'm1', kind: 'text' as const, senderName: 'Dana Cole', senderPhotoUrl: null, body: 'hi',
  createdAt: new Date('2026-11-22T09:00:00Z'), mine: false, fromCoach: false,
  senderShownAs: 'real', senderProfile: null, ...over,
})

describe('whose parent somebody is (308)', () => {
  it('the first load and later messages share one mapping that makes the parent line', () => {
    expect(page).toContain('initial={messages.map((m) => toItem(m))}')
    expect(toItem(msg({ parentOf: [{ playerId: 'p1', name: 'Max Cole' }] })).parentLine).toBe('Max’s parent')
    expect(toItem(msg({ parentOf: [{ playerId: 'p1', name: 'Max Cole' }], senderName: 'Max Cole' })).parentLine).toBeNull()
    expect(toItem(msg()).parentLine).toBeNull()
  })

  it('name and parent stand on one line inside the bubble, the name bold', () => {
    expect(convo).toContain('<b className="font-bold">{m.senderName}</b>{m.parentLine ? ` · ${m.parentLine}` : null}')
    expect(convo).not.toContain('<span className="text-xs text-emerald-pearl-readable">{m.parentLine}</span>')
  })

  it('the hover dots take no space on a phone; long-press still opens them', () => {
    expect(convo).toContain('hover:bg-emerald-pearl-pearl-white max-md:hidden')
    expect(convo).toContain('onContextMenu: (e: React.MouseEvent) => { e.preventDefault(); openMenu(id, e.clientX, e.clientY) }')
  })

  it('counts families for a class of children, players for adults', () => {
    expect(classSizeLine(5, true)).toBe('5 families')
    expect(classSizeLine(1, true)).toBe('1 family')
    expect(classSizeLine(5, false)).toBe('5 players')
    expect(classSizeLine(1, false)).toBe('1 player')
    expect(page).toContain('classSizeLine(classCount, (details as { juniors?: boolean } | null)?.juniors ?? false)')
  })
})
