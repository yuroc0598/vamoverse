import { describe, expect, it } from 'vitest'
import { appendHits, failurePhase, moreFailed, type Hit } from '@/lib/chat-search-state'
import { ApiError } from '@/lib/api'
import { searchHitHref } from '@/lib/chat-search'

const hit = (id: string): Hit => ({ messageId: id, text: id, sentAt: new Date(0), sender: { label: 'A', shownAs: 'real', mine: false } })

describe('search failures are never shown as No matches', () => {
  it('maps a denied or missing chat to unavailable, a changed session to ended and anything else to a retryable failure', () => {
    expect(failurePhase(new ApiError('x', 404, 'not_found', {}))).toEqual({ kind: 'unavailable' })
    expect(failurePhase(new ApiError('x', 403, 'forbidden', {}))).toEqual({ kind: 'unavailable' })
    expect(failurePhase(new ApiError('x', 401, 'unauthorized', { reason: 'session_changed' }))).toEqual({ kind: 'ended' })
    expect(failurePhase(new ApiError('x', 500, 'internal', {}))).toEqual({ kind: 'failed' })
    expect(failurePhase(new TypeError('network'))).toEqual({ kind: 'failed' })
    expect(failurePhase(new ApiError('x', 400, 'bad_request', {}))).toEqual({ kind: 'failed' })
  })

  it('keeps the shown results when only Show more fails, and ends or hides them for a denial', () => {
    const hits = [hit('a')]
    expect(moreFailed(hits, 'c', new TypeError('network'))).toEqual({ kind: 'results', hits, next: 'c', more: 'failed' })
    expect(moreFailed(hits, 'c', new ApiError('x', 404, 'not_found', {}))).toEqual({ kind: 'unavailable' })
    expect(moreFailed(hits, 'c', new ApiError('x', 401, 'unauthorized', { reason: 'session_changed' }))).toEqual({ kind: 'ended' })
  })

  it('appends pages without repeating a message', () => {
    expect(appendHits([hit('a'), hit('b')], [hit('b'), hit('c')]).map((h) => h.messageId)).toEqual(['a', 'b', 'c'])
  })

  it('jumps by message id only, with the query kept out of the address', () => {
    expect(searchHitHref('cnv_1', 'msg_2')).toBe('/messages/cnv_1?hit=msg_2')
    expect(searchHitHref('cnv_1', 'a b&q=x')).not.toContain('q=x&')
  })
})
