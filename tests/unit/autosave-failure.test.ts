import { describe, expect, it } from 'vitest'
import { CommandError } from '@/lib/client/api'
import { classifyWrite } from '@/lib/client/autosave-failure'
import { PROFILE_FIELD_COPY } from '@/lib/profile-fields'

describe('how a failed write is classified', () => {
  it('a server rejection of the value (400, 409, 422) keeps the typed text and shows the server wording without a command prefix', () => {
    for (const status of [400, 409, 422]) {
      expect(classifyWrite(new CommandError('@x is taken. Try another.', 'conflict', status))).toEqual({ kind: 'rejected', message: '@x is taken. Try another.' })
    }
    expect(classifyWrite(new CommandError('account.update: Enter a valid email.', 'bad_request', 400))).toEqual({ kind: 'rejected', message: 'Enter a valid email.' })
  })

  it('an explicit auth or session error is a session problem: 401, or the session_changed and session_expired reasons', () => {
    expect(classifyWrite(new CommandError('Sign in', 'unauthorized', 401))).toEqual({ kind: 'session', message: PROFILE_FIELD_COPY.session })
    for (const reason of ['session_changed', 'session_expired']) {
      expect(classifyWrite(new CommandError('x', 'unauthorized', 403, { reason })), reason).toEqual({ kind: 'session', message: PROFILE_FIELD_COPY.session })
    }
  })

  it('a definite refusal that ran nothing (403 permission, 404, 429) restores the last confirmed value and is not a session problem', () => {
    for (const status of [403, 404, 429]) expect(classifyWrite(new CommandError('no', 'forbidden', status)), String(status)).toEqual({ kind: 'failed', message: PROFILE_FIELD_COPY.failed })
  })

  it('a missing or uncertain response is unconfirmed: network, timeout, 408, 5xx and anything unrecognised', () => {
    const unconfirmed = { kind: 'unconfirmed', message: PROFILE_FIELD_COPY.unconfirmed }
    for (const status of [0, 408, 500, 502, 503, 504, 418, 413]) expect(classifyWrite(new CommandError('boom', 'internal', status)), String(status)).toEqual(unconfirmed)
    expect(classifyWrite(new TypeError('Failed to fetch'))).toEqual(unconfirmed)
    expect(classifyWrite(new DOMException('aborted', 'AbortError'))).toEqual(unconfirmed)
    expect(classifyWrite('weird')).toEqual(unconfirmed)
    expect(classifyWrite(undefined)).toEqual(unconfirmed)
  })

  it('a 5xx that carries a rolled-back looking reason is still unconfirmed, because no reason is reviewed as a rollback guarantee', () => {
    expect(classifyWrite(new CommandError('rolled back', 'internal', 503, { reason: 'rolled_back' }))).toEqual({ kind: 'unconfirmed', message: PROFILE_FIELD_COPY.unconfirmed })
  })
})
