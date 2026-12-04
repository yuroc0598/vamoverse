import { describe, expect, it } from 'vitest'
import { appendHits, failurePhase, moreFailed, type Hit } from '@/lib/chat-search-state'
import { CommandError } from '@/lib/client/api'
import { searchHitHref } from '@/lib/chat-search'

const hit = (id: string): Hit => ({ messageId: id, text: id, sentAt: new Date(0), sender: { label: 'A', shownAs: 'real', mine: false } })

describe('search failures are never shown as No matches', () => {
  it('maps a denied or missing chat to unavailable, a changed session to ended and anything else to a retryable failure', () => {
    expect(failurePhase(new CommandError('x', 'not_found', 404))).toEqual({ kind: 'unavailable' })
    expect(failurePhase(new CommandError('x', 'forbidden', 403))).toEqual({ kind: 'unavailable' })
    expect(failurePhase(new CommandError('x', 'unauthorized', 401, { reason: 'session_changed' }))).toEqual({ kind: 'ended' })
    expect(failurePhase(new CommandError('x', 'internal', 500))).toEqual({ kind: 'failed' })
    expect(failurePhase(new TypeError('network'))).toEqual({ kind: 'failed' })
    expect(failurePhase(new CommandError('x', 'bad_request', 400))).toEqual({ kind: 'failed' })
  })

  it('keeps the shown results when only Show more fails, and ends or hides them for a denial', () => {
    const hits = [hit('a')]
    expect(moreFailed(hits, 'c', new TypeError('network'))).toEqual({ kind: 'results', hits, next: 'c', more: 'failed' })
    expect(moreFailed(hits, 'c', new CommandError('x', 'not_found', 404))).toEqual({ kind: 'unavailable' })
    expect(moreFailed(hits, 'c', new CommandError('x', 'unauthorized', 401, { reason: 'session_changed' }))).toEqual({ kind: 'ended' })
  })

  it('appends pages without repeating a message', () => {
    expect(appendHits([hit('a'), hit('b')], [hit('b'), hit('c')]).map((h) => h.messageId)).toEqual(['a', 'b', 'c'])
  })

  it('jumps by message id only, with the query kept out of the address', () => {
    expect(searchHitHref('cnv_1', 'msg_2')).toBe('/messages/cnv_1?hit=msg_2')
    expect(searchHitHref('cnv_1', 'a b&q=x')).not.toContain('q=x&')
  })
})
