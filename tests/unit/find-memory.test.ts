import { afterEach, describe, expect, it } from 'vitest'
import { clearFind, HOLD_MS, holdFind, peekFind, restoreSnapshot, type FindSnapshot } from '@/lib/find-memory'
import { EMPTY_PLAYER_FILTERS, EMPTY_SESSION_FILTERS } from '@/lib/find-r4'

const snap = (patch: Partial<FindSnapshot> = {}): FindSnapshot => ({
  side: 'players', sf: { ...EMPTY_SESSION_FILTERS, q: 'fremont', what: 'camp', dateFrom: '2026-12-16', dateTo: '2026-12-16', time: 'evening', max: 60, anyLevel: true, audience: 'kids', childId: 'ply_noah' },
  pf: { q: '@sam', role: 'hitter', level: 'high', area: 'Oakland' }, scrollY: 420, ...patch,
})

afterEach(clearFind)

describe('the held Find state', () => {
  it('comes back for the same session boundary and for nobody else', () => {
    holdFind('boundary-a', snap())
    expect(peekFind('boundary-a')).toEqual(snap())
    expect(peekFind('boundary-a')).toEqual(snap())
    expect(peekFind('boundary-b')).toBeNull()
    expect(peekFind('boundary-a')).toBeNull()
  })

  it('a guest boundary never sees a signed-in one’s state and a signed-in one never sees a guest’s', () => {
    holdFind('guest', snap({ side: 'sessions' }))
    expect(peekFind('digest-of-a-session')).toBeNull()
    holdFind('digest-of-a-session', snap())
    expect(peekFind('guest')).toBeNull()
    expect(peekFind('digest-of-a-session')).toBeNull()
  })

  it('expires, and clearing leaves nothing', () => {
    holdFind('a', snap(), 1_000)
    expect(peekFind('a', 1_000 + HOLD_MS + 1)).toBeNull()
    expect(peekFind('a', 1_000 + 1)).toBeNull()
    holdFind('a', snap(), 5_000)
    expect(peekFind('a', 5_000 + HOLD_MS)).not.toBeNull()
    clearFind()
    expect(peekFind('a', 5_001)).toBeNull()
  })

  it('keeps only the latest hold', () => {
    holdFind('a', snap({ scrollY: 1 }))
    holdFind('a', snap({ scrollY: 2 }))
    expect(peekFind('a')!.scrollY).toBe(2)
  })

  it('is plain memory: no storage, cookie or address is touched', async () => {
    const { readFileSync } = await import('fs')
    for (const file of ['src/lib/find-memory.ts', 'src/components/find/find-screen.tsx', 'src/components/find/find-parts.tsx']) {
      expect(readFileSync(file, 'utf8'), file).not.toMatch(/localStorage|sessionStorage|document\.cookie|indexedDB|URLSearchParams|history\.|location\./)
    }
  })
})

describe('restoreSnapshot', () => {
  it('gives back exactly what was held for a signed-in viewer', () => {
    expect(restoreSnapshot(snap(), { signedIn: true })).toEqual(snap())
  })

  it('a guest gets Sessions only and no child', () => {
    const r = restoreSnapshot(snap(), { signedIn: false })!
    expect(r.side).toBe('sessions')
    expect(r.sf.childId).toBeNull()
  })

  it('clamps anything that is not one of the offered choices', () => {
    const r = restoreSnapshot({
      side: 'x' as never, scrollY: -5,
      sf: { q: 'q'.repeat(300), what: 'semi' as never, dateFrom: '16.12.2026', dateTo: '2026-12-18', time: 'noon' as never, max: 55, anyLevel: 'yes' as never, audience: 'seniors' as never, childId: 42 as never, meOnly: 'yes' as never },
      pf: { q: 7 as never, role: 'admin' as never, level: 'mid' as never, area: 'Reno' as never },
    }, { signedIn: true })!
    expect(r.side).toBe('sessions')
    expect(r.scrollY).toBe(0)
    expect(r.sf).toEqual({ ...EMPTY_SESSION_FILTERS, q: 'q'.repeat(80) })
    expect(r.pf).toEqual(EMPTY_PLAYER_FILTERS)
  })

  it('returns nothing for nothing', () => {
    expect(restoreSnapshot(null, { signedIn: true })).toBeNull()
  })
})
