import { describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { WaitingList, type WaitingPerson } from '@/app/(app)/students/waiting-list'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }) }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

const people: WaitingPerson[] = [
  { requestId: 'lrq_noah', playerId: 'ply_noah', name: 'Noah Kim', photoUrl: null, sub: 'Dave asked', position: 1, kind: 'private' },
  { requestId: 'lrq_maya', playerId: 'ply_maya', name: 'Maya Chen', photoUrl: null, sub: 'NTRP 3.5', position: 2, kind: 'hitting' },
]

const show = (list: WaitingPerson[], hitter: boolean) =>
  renderToStaticMarkup(createElement(WaitingList, { people: list, hitter }))

describe('students waiting list (292)', () => {
  it('lists who waits in order with pick and remove', () => {
    const m = show(people, false)
    expect(m).toContain('Waiting for a lesson.')
    expect(m).toContain('Noah Kim')
    expect(m).toContain('#1 on your waitlist')
    expect(m).toContain('Dave asked')
    expect(m).toContain('Maya Chen')
    expect(m).toContain('#2 on your waitlist')
    expect(m).toContain('NTRP 3.5')
    expect(m.indexOf('Noah Kim')).toBeLessThan(m.indexOf('Maya Chen'))
    expect(m).toContain('href="/offerings/new?for=ply_noah&amp;kind=private&amp;request=lrq_noah&amp;from=%2Fstudents"')
    expect(m).toContain('href="/offerings/new?for=ply_maya&amp;kind=hitting&amp;request=lrq_maya&amp;from=%2Fstudents"')
    expect(m).toContain('href="/people/ply_noah?from=%2Fstudents"')
    expect(m).toContain('>Pick a time<')
    expect(m).toContain('>Remove<')
  })

  it('a paid hitter waits for a session', () => {
    const m = show(people, true)
    expect(m).toContain('Waiting for a session.')
    expect(m).not.toContain('Waiting for a lesson.')
  })

  it('with nobody waiting the part is gone', () => {
    expect(show([], false)).toBe('')
  })
})
