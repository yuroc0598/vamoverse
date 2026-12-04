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

import { familyBackTarget, familyReturnTarget } from '@/lib/family-hub'

describe('Family hub return to the Profile opener', () => {
  it('accepts only the fixed profile origin and never an arbitrary redirect', () => {
    expect(familyReturnTarget('profile')).toBe('/settings/profile')
    for (const bad of [undefined, '', 'Profile', '/settings/profile', 'https://evil.example/x', '//evil.example', ['profile'], 'profile ', 'settings', null]) expect(familyReturnTarget(bad), String(bad)).toBeNull()
  })

  it('goes back to Profile only from an Add form that was landed on directly', () => {
    const add = { kind: 'add' } as const
    expect(familyBackTarget({ view: add, pushed: false, directAdd: true, returnTo: '/settings/profile' })).toEqual({ kind: 'route', href: '/settings/profile' })
  })

  it('keeps the ordinary Back: pushed panes use history, local panes return to the index, no opener means the index', () => {
    const add = { kind: 'add' } as const
    expect(familyBackTarget({ view: add, pushed: true, directAdd: false, returnTo: '/settings/profile' })).toEqual({ kind: 'history' })
    expect(familyBackTarget({ view: add, pushed: false, directAdd: true, returnTo: null })).toEqual({ kind: 'index' })
    expect(familyBackTarget({ view: add, pushed: false, directAdd: false, returnTo: '/settings/profile' })).toEqual({ kind: 'index' })
    expect(familyBackTarget({ view: { kind: 'child', id: 'ply_a' }, pushed: false, directAdd: true, returnTo: '/settings/profile' })).toEqual({ kind: 'index' })
  })
})
