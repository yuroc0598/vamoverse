import { describe, expect, it } from 'vitest'
import { isDenial, resolveTap, tapPhoto } from '@/lib/photo-tap'

const from = '/messages/cnv_1'
const PID = 'ply_0123456789abcdef0123456789abcdef'
const UID = 'usr_0123456789abcdef0123456789abcdef'
const base = { shownAs: 'real', profile: null, mine: false, row: 'text', name: 'Maya Chen', from } as const

describe('resolveTap: real people', () => {
  it('opens the existing public page for an authorized provider target', () => {
    expect(resolveTap({ ...base, profile: { type: 'provider', slug: 'alex-rivera' } })).toEqual({ kind: 'link', href: '/p/alex-rivera' })
  })

  it('opens the existing guarded people page, with the thread as the way back, for an authorized person target', () => {
    expect(resolveTap({ ...base, profile: { type: 'person', playerId: PID } })).toEqual({ kind: 'link', href: `/people/${PID}?from=%2Fmessages%2Fcnv_1` })
    expect(resolveTap({ ...base, profile: { type: 'person', playerId: PID }, from: '/messages/cnv_1/info' })).toEqual({ kind: 'link', href: `/people/${PID}?from=%2Fmessages%2Fcnv_1%2Finfo` })
  })

  it('only builds a link from a supported target shape: a slug or player id that is not that shape is inert, so a target cannot add path or query parts', () => {
    for (const slug of ['a/b?x=1', 'ab', 'Alex-Rivera', '-alex', 'alex rivera', 'x'.repeat(41), '../p/x']) expect(resolveTap({ ...base, profile: { type: 'provider', slug } })).toEqual({ kind: 'inert' })
    for (const playerId of ['ply_abc', 'usr_0123456789abcdef0123456789abcdef', 'ply_0123456789ABCDEF0123456789ABCDEF', 'ply_0123456789abcdef0123456789abcdef/x', '../ply_0123456789abcdef0123456789abcdef']) expect(resolveTap({ ...base, profile: { type: 'person', playerId } })).toEqual({ kind: 'inert' })
    expect(resolveTap({ ...base, profile: { type: 'provider', slug: 'pro-coach' } })).toEqual({ kind: 'link', href: '/p/pro-coach' })
  })

  it('opens the account page, with the thread as the way back, for a plain adult target', () => {
    expect(resolveTap({ ...base, profile: { type: 'account', userId: UID } })).toEqual({ kind: 'link', href: `/players/${UID}?from=%2Fmessages%2Fcnv_1` })
    for (const userId of ['usr_abc', 'ply_0123456789abcdef0123456789abcdef', 'usr_0123456789ABCDEF0123456789ABCDEF', '../usr_0123456789abcdef0123456789abcdef']) expect(resolveTap({ ...base, profile: { type: 'account', userId } })).toEqual({ kind: 'inert' })
    expect(resolveTap({ ...base, profile: { type: 'account' } })).toEqual({ kind: 'inert' })
  })
})

describe('resolveTap: aliases', () => {
  it('opens only the alias card for an explicit alias', () => {
    expect(resolveTap({ ...base, shownAs: 'alias', name: 'Bold Heron' })).toEqual({ kind: 'alias', name: 'Bold Heron' })
  })

  it('never links or leaks a profile for an alias, even when one is supplied or the data is malformed', () => {
    for (const profile of [{ type: 'provider', slug: 'alex-rivera' }, { type: 'person', playerId: PID }, { type: 'person' }, 'x', 7, []]) {
      expect(resolveTap({ ...base, shownAs: 'alias', profile, name: 'Bold Heron' })).toEqual({ kind: 'alias', name: 'Bold Heron' })
    }
  })

  it('stays inert for an alias with no usable name', () => {
    for (const name of ['', '   ', null, undefined, 3]) expect(resolveTap({ ...base, shownAs: 'alias', name })).toEqual({ kind: 'inert' })
  })
})

describe('resolveTap: everything else is inert', () => {
  it('own messages, even with a real profile target', () => {
    expect(resolveTap({ ...base, mine: true, profile: { type: 'provider', slug: 'alex-rivera' } })).toEqual({ kind: 'inert' })
    expect(resolveTap({ ...base, mine: true, shownAs: 'alias', name: 'Bold Heron' })).toEqual({ kind: 'inert' })
  })

  it('system and update rows', () => {
    for (const row of ['system', 'update', 'other']) expect(resolveTap({ ...base, row, profile: { type: 'provider', slug: 'alex-rivera' } })).toEqual({ kind: 'inert' })
  })

  it('a missing profile, an unknown shown-as, an unknown target type, and incomplete targets', () => {
    expect(resolveTap({ ...base })).toEqual({ kind: 'inert' })
    expect(resolveTap({ ...base, shownAs: null, profile: { type: 'provider', slug: 'alex-rivera' } })).toEqual({ kind: 'inert' })
    expect(resolveTap({ ...base, shownAs: 'maybe', profile: { type: 'provider', slug: 'alex-rivera' } })).toEqual({ kind: 'inert' })
    for (const profile of [undefined, 'provider', 4, [], {}, { type: 'kid', playerId: PID }, { type: 'child', slug: 'x' }, { type: 'provider' }, { type: 'provider', slug: '' }, { type: 'provider', slug: '  ' }, { type: 'provider', slug: 5 }, { type: 'person' }, { type: 'person', playerId: null }]) {
      expect(resolveTap({ ...base, profile })).toEqual({ kind: 'inert' })
    }
  })

  it('ID-shaped values are not a target: only the server-provided shape counts', () => {
    expect(resolveTap({ ...base, profile: 'ply_abc' })).toEqual({ kind: 'inert' })
    expect(resolveTap({ ...base, name: 'ply_abc', profile: null })).toEqual({ kind: 'inert' })
  })

  it('a message without a row kind is treated as a text row (member rows pass no row)', () => {
    const { row: _row, ...member } = base
    expect(resolveTap({ ...member, profile: { type: 'provider', slug: 'alex-rivera' } })).toEqual({ kind: 'link', href: '/p/alex-rivera' })
  })
})

describe('tapPhoto', () => {
  it('allows a supplied photo only for an explicit real presentation', () => {
    expect(tapPhoto('real', '/api/photos/pho_0123456789abcdef0123456789abcdef')).toBe('/api/photos/pho_0123456789abcdef0123456789abcdef')
    expect(tapPhoto('real', null)).toBeNull()
    expect(tapPhoto('real', '')).toBeNull()
  })

  it('never passes a supplied photo for an alias (including one with a blank label), a missing or unknown shown-as, or non-string data', () => {
    const photo = '/api/photos/pho_0123456789abcdef0123456789abcdef'
    for (const shownAs of ['alias', null, undefined, 'maybe', 'REAL', 1, {}]) expect(tapPhoto(shownAs, photo)).toBeNull()
    expect(resolveTap({ ...base, shownAs: 'alias', name: '' })).toEqual({ kind: 'inert' })
    expect(tapPhoto('real', 42 as unknown as string)).toBeNull()
  })
})

describe('isDenial', () => {
  it('treats an authoritative access answer as a denial: 401, 403 or 404 or those codes', () => {
    for (const e of [{ status: 401 }, { status: 403 }, { status: 404 }, { code: 'unauthorized' }, { code: 'forbidden' }, { code: 'not_found' }, Object.assign(new Error('x'), { status: 404, code: 'not_found' })]) expect(isDenial(e)).toBe(true)
  })

  it('does not treat a network failure, a server error, rate limiting or junk as a denial', () => {
    for (const e of [new TypeError('Failed to fetch'), { status: 500 }, { status: 429 }, { status: 409, code: 'conflict' }, { code: 'internal' }, null, undefined, 'forbidden', 403, {}]) expect(isDenial(e)).toBe(false)
  })
})
