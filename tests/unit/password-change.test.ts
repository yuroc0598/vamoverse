import { describe, expect, it, vi } from 'vitest'
import { CommandError } from '@/lib/client/api'
import { ACCOUNT_COPY } from '@/lib/format'
import { SingleFlight } from '@/lib/group-mode'
import { changePassword, type PasswordIo } from '@/lib/password-change'
import { PROFILE_FIELD_COPY } from '@/lib/profile-fields'

const form = { currentPassword: 'a-long-pass-phrase-9', password: 'a-brand-new-pass-1', confirm: 'a-brand-new-pass-1' }
const gate = () => {
  let release: () => void = () => undefined
  let fail: (error: unknown) => void = () => undefined
  const done = new Promise<void>((resolve, reject) => { release = resolve; fail = reject })
  return { done, release, fail }
}
const io = (setPassword: PasswordIo['setPassword'] = async () => undefined) => ({ setPassword: vi.fn(setPassword) })

describe('the signed-in password change goes out once, bound to the page’s session', () => {
  it('sends the new and current password with the boundary of the session that rendered the page', async () => {
    const x = io()
    expect(await changePassword(new SingleFlight(), x, form, 'boundary-22-characters')).toEqual({ kind: 'done' })
    expect(x.setPassword).toHaveBeenCalledTimes(1)
    expect(x.setPassword).toHaveBeenCalledWith({ password: 'a-brand-new-pass-1', currentPassword: 'a-long-pass-phrase-9', chatBoundary: 'boundary-22-characters' })
  })

  it('fails closed without a boundary: nothing is sent, not even for an otherwise valid form', async () => {
    const x = io()
    expect(await changePassword(new SingleFlight(), x, form, null)).toEqual({ kind: 'missing' })
    expect(await changePassword(new SingleFlight(), x, form, '')).toEqual({ kind: 'missing' })
    expect(x.setPassword).not.toHaveBeenCalled()
  })

  it('an immediate second submit, before the first has answered, sends nothing and the first still completes', async () => {
    const g = gate()
    const x = io(() => g.done)
    const flight = new SingleFlight()
    const first = changePassword(flight, x, form, 'b')
    const second = await changePassword(flight, x, form, 'b')
    const third = await changePassword(flight, x, form, 'b')
    expect([second, third]).toEqual([{ kind: 'busy' }, { kind: 'busy' }])
    expect(x.setPassword).toHaveBeenCalledTimes(1)
    g.release()
    expect(await first).toEqual({ kind: 'done' })
    expect(x.setPassword).toHaveBeenCalledTimes(1)
  })

  it('the flight is taken synchronously, so two submits in the same tick still send one request', async () => {
    const x = io()
    const flight = new SingleFlight()
    const results = await Promise.all([changePassword(flight, x, form, 'b'), changePassword(flight, x, form, 'b')])
    expect(results.map((r) => r.kind).sort()).toEqual(['busy', 'done'])
    expect(x.setPassword).toHaveBeenCalledTimes(1)
  })

  it('releases the flight after success, after a refusal and after a client-side check, so the person can try again', async () => {
    const flight = new SingleFlight()
    const x = io()
    await changePassword(flight, x, form, 'b')
    x.setPassword.mockRejectedValueOnce(new CommandError('Wrong password.', 'bad_request', 400, { reason: 'wrong_password', field: 'currentPassword' }))
    expect((await changePassword(flight, x, form, 'b')).kind).toBe('refused')
    expect((await changePassword(flight, x, { ...form, confirm: 'different' }, 'b')).kind).toBe('invalid')
    expect((await changePassword(flight, x, form, 'b')).kind).toBe('done')
    expect(x.setPassword).toHaveBeenCalledTimes(3)
  })

  it('checks length and confirmation before anything is sent', async () => {
    const x = io()
    expect(await changePassword(new SingleFlight(), x, { ...form, password: 'short', confirm: 'short' }, 'b')).toEqual({ kind: 'invalid', field: 'password', message: ACCOUNT_COPY.passwordTooShort })
    expect(await changePassword(new SingleFlight(), x, { ...form, confirm: 'nope-nope-nope' }, 'b')).toEqual({ kind: 'invalid', field: 'confirm', message: ACCOUNT_COPY.passwordMismatch })
    expect(x.setPassword).not.toHaveBeenCalled()
  })

  it('a changed session (401 session_changed, session_expired or any 401) says to reload, keeps no replay, and sends once', async () => {
    for (const error of [new CommandError('x', 'unauthorized', 401, { reason: 'session_changed' }), new CommandError('x', 'unauthorized', 401, { reason: 'session_expired' }), new CommandError('x', 'unauthorized', 401), new CommandError('x', 'forbidden', 403, { reason: 'session_changed' })]) {
      const x = io(async () => { throw error })
      expect(await changePassword(new SingleFlight(), x, form, 'b')).toEqual({ kind: 'session', message: PROFILE_FIELD_COPY.session })
      expect(x.setPassword).toHaveBeenCalledTimes(1)
    }
  })

  it('a weak, common or wrong-current password stays on its field with the server wording', async () => {
    const weak = io(async () => { throw new CommandError('That password is too easy to guess.', 'bad_request', 400, { reason: 'common_password', field: 'password' }) })
    expect(await changePassword(new SingleFlight(), weak, form, 'b')).toEqual({ kind: 'refused', field: 'password', message: 'That password is too easy to guess.' })
    const wrong = io(async () => { throw new CommandError('That password isn’t right.', 'bad_request', 400, { reason: 'wrong_password', field: 'currentPassword' }) })
    expect(await changePassword(new SingleFlight(), wrong, form, 'b')).toEqual({ kind: 'refused', field: 'currentPassword', message: 'That password isn’t right.' })
    const named = io(async () => { throw new CommandError('Too short.', 'bad_request', 400, { reason: 'weak_password' }) })
    expect(await changePassword(new SingleFlight(), named, form, 'b')).toMatchObject({ kind: 'refused', field: 'password' })
  })

  it('any other failure is shown without a field and is not retried', async () => {
    const x = io(async () => { throw new TypeError('Failed to fetch') })
    expect(await changePassword(new SingleFlight(), x, form, 'b')).toEqual({ kind: 'refused', field: null, message: 'Failed to fetch' })
    expect(x.setPassword).toHaveBeenCalledTimes(1)
  })
})
