import { describe, expect, it } from 'vitest'
import { isDenial, isGroupMode, mayComplete, postingLocked, shownMode, SingleFlight, verifiedMode } from '@/lib/group-mode'

describe('group posting mode guards', () => {
  it('accepts only the two real modes and rejects unknown, malformed and missing values', () => {
    expect(isGroupMode('chat')).toBe(true)
    expect(isGroupMode('announcement')).toBe(true)
    for (const bad of ['', 'Chat', 'announce', 'everyone', ' chat', null, undefined, 0, {}, ['chat']]) expect(isGroupMode(bad)).toBe(false)
  })

  it('treats a changed session (401), a refusal (403) and a missing thread (404) as denial, and nothing else', () => {
    for (const status of [401, 403, 404]) expect(isDenial({ status })).toBe(true)
    for (const other of [{ status: 500 }, { status: 400 }, { status: 429 }, new Error('x'), null, undefined, 'x', {}]) expect(isDenial(other)).toBe(false)
  })

  it('lets exactly one write start until it ends, even for two taps in the same tick', () => {
    const flight = new SingleFlight()
    expect([flight.begin(), flight.begin(), flight.begin()]).toEqual([true, false, false])
    flight.end()
    expect(flight.begin()).toBe(true)
  })

  it('completes only for the same thread, the same Web session, the same epoch and a still-mounted screen', () => {
    const started = { threadId: 'cnv_1', boundary: 'sess_a', epoch: 2 }
    expect(mayComplete(started, { threadId: 'cnv_1', boundary: 'sess_a', epoch: 2, mounted: true })).toBe(true)
    expect(mayComplete(started, { threadId: 'cnv_1', boundary: 'sess_a', epoch: 2, mounted: false })).toBe(false)
    expect(mayComplete(started, { threadId: 'cnv_2', boundary: 'sess_a', epoch: 2, mounted: true })).toBe(false)
    expect(mayComplete(started, { threadId: 'cnv_1', boundary: 'sess_b', epoch: 2, mounted: true })).toBe(false)
    expect(mayComplete(started, { threadId: 'cnv_1', boundary: null, epoch: 2, mounted: true })).toBe(false)
    expect(mayComplete(started, { threadId: 'cnv_1', boundary: 'sess_a', epoch: 3, mounted: true })).toBe(false)
  })
})

describe('the checkmark follows a verified server result and then the next server read', () => {
  const stamp = 'render-1'

  it('shows the served mode until a verified result is held for this render', () => {
    expect(shownMode('chat', null, stamp)).toBe('chat')
    expect(shownMode('chat', { mode: 'announcement', stamp }, stamp)).toBe('announcement')
    expect(verifiedMode({ mode: 'announcement', stamp }, stamp)).toBe('announcement')
  })

  it('goes back to the served mode as soon as a newer server render arrives, even when it equals the mode shown before the write', () => {
    const held = { mode: 'announcement', stamp } as const
    expect(shownMode('chat', held, 'render-2')).toBe('chat')
    expect(verifiedMode(held, 'render-2')).toBeNull()
    expect(shownMode('announcement', held, 'render-2')).toBe('announcement')
  })

  it('locks the choices while a write is in flight or until the fresh render arrives, and never shows an unknown served mode', () => {
    expect(postingLocked(true, null, stamp)).toBe(true)
    expect(postingLocked(false, { mode: 'chat', stamp }, stamp)).toBe(true)
    expect(postingLocked(false, { mode: 'chat', stamp }, 'render-2')).toBe(false)
    expect(postingLocked(false, null, stamp)).toBe(false)
    expect(shownMode('Everyone', null, stamp)).toBeNull()
    expect(shownMode(undefined, null, stamp)).toBeNull()
  })
})
