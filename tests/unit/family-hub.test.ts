import { describe, expect, it } from 'vitest'
import { resolveFamilyAnchor, settleFamilyView } from '@/lib/family-hub'

const ids = ['ply_a', 'ply_b']

describe('Family hub local selection', () => {
  it('resolves a legacy #id to the exact managed child only', () => {
    expect(resolveFamilyAnchor('#ply_b', ids)).toEqual({ kind: 'child', id: 'ply_b' })
    expect(resolveFamilyAnchor('ply_a', ids)).toEqual({ kind: 'child', id: 'ply_a' })
  })

  it('fails closed to the index for an unknown, foreign or empty anchor', () => {
    expect(resolveFamilyAnchor('#ply_zzz', ids)).toEqual({ kind: 'index' })
    expect(resolveFamilyAnchor('#', ids)).toEqual({ kind: 'index' })
    expect(resolveFamilyAnchor('', ids)).toEqual({ kind: 'index' })
    expect(resolveFamilyAnchor('#ply_a', [])).toEqual({ kind: 'index' })
  })

  it('keeps the Add child anchor', () => {
    expect(resolveFamilyAnchor('#add', ids)).toEqual({ kind: 'add' })
  })

  it('falls back to the index when the selected child is no longer managed', () => {
    expect(settleFamilyView({ kind: 'child', id: 'ply_a' }, ['ply_b'])).toEqual({ kind: 'index' })
    expect(settleFamilyView({ kind: 'child', id: 'ply_a' }, ids)).toEqual({ kind: 'child', id: 'ply_a' })
    expect(settleFamilyView({ kind: 'add' }, [])).toEqual({ kind: 'add' })
  })
})
