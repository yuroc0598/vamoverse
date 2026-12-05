import { describe, expect, it } from 'vitest'
import { isDenial, isGroupMode, mayComplete, SingleFlight } from '@/lib/group-mode'

describe('group posting mode guards', () => {
  it('accepts only the two real modes and rejects unknown, malformed and missing values', () => {
    expect(isGroupMode('chat')).toBe(true)
    expect(isGroupMode('announcement')).toBe(true)
    for (const bad of ['', 'Chat', 'announce', 'everyone', ' chat', null, undefined, 0, {}, ['chat']]) expect(isGroupMode(bad)).toBe(false)
  })

  it('treats 403 and 404 as denial, and nothing else', () => {
    expect(isDenial({ status: 403 })).toBe(true)
    expect(isDenial({ status: 404 })).toBe(true)
    for (const other of [{ status: 500 }, { status: 400 }, new Error('x'), null, undefined, 'x', {}]) expect(isDenial(other)).toBe(false)
  })

  it('lets exactly one write start until it ends, even for two taps in the same tick', () => {
    const flight = new SingleFlight()
    expect([flight.begin(), flight.begin(), flight.begin()]).toEqual([true, false, false])
    flight.end()
    expect(flight.begin()).toBe(true)
  })

  it('completes only for the same thread, the same epoch and a still-mounted screen', () => {
    const started = { threadId: 'cnv_1', epoch: 2 }
    expect(mayComplete(started, { threadId: 'cnv_1', epoch: 2, mounted: true })).toBe(true)
    expect(mayComplete(started, { threadId: 'cnv_1', epoch: 2, mounted: false })).toBe(false)
    expect(mayComplete(started, { threadId: 'cnv_2', epoch: 2, mounted: true })).toBe(false)
    expect(mayComplete(started, { threadId: 'cnv_1', epoch: 3, mounted: true })).toBe(false)
  })
})
