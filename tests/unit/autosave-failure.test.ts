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
  it('anything operational restores the last confirmed value with the fixed wording: 401, 403, 404, 429, 5xx and a network error', () => {
    for (const status of [401, 403, 404, 429, 500, 503]) expect(classifyWrite(new CommandError('boom', 'internal', status)), String(status)).toEqual({ kind: 'failed', message: PROFILE_FIELD_COPY.failed })
    expect(classifyWrite(new TypeError('Failed to fetch'))).toEqual({ kind: 'failed', message: PROFILE_FIELD_COPY.failed })
    expect(classifyWrite('weird')).toEqual({ kind: 'failed', message: PROFILE_FIELD_COPY.failed })
  })
})
