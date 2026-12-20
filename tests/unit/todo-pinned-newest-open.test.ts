import { describe, expect, it } from 'vitest'
import { pinnedOf } from '@/server/modules/calendar/todo-thread'
import type { CommandOutput } from '@/server/commands/registry'

type Item = CommandOutput<'todo.thread'>['open'][number]
const open = (id: string, at: string): Item => ({
  id, kind: 'invite', title: `Title ${id}`, context: '', detail: '', at,
  state: 'open', outcome: null, completedAt: null, pending: null, manual: false, path: `/b/${id}`,
  actions: [],
})
const done = (id: string, completedAt: string): Item => ({
  id, kind: 'payment', title: `Title ${id}`, context: '', detail: '', at: '2026-11-01T00:00:00.000Z',
  state: 'done', outcome: 'Paid', completedAt, pending: null, manual: false, path: '',
  actions: [],
})

describe('pinnedOf (gap 3: completed must not hide an open invite)', () => {
  it('previews the newest open item even when a done item is newer', () => {
    const p = pinnedOf([open('invite', '2026-12-01T18:00:00.000Z')], [done('pay', '2026-12-02T18:00:00.000Z')])
    expect(p.count).toBe(1)
    expect(p.preview).toBe('Title invite')
  })
  it('falls back to the newest done item when nothing is open', () => {
    const p = pinnedOf([], [done('pay', '2026-12-02T18:00:00.000Z')])
    expect(p.count).toBe(0)
    expect(p.preview).toContain('Paid')
  })
})
