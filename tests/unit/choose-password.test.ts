import { describe, expect, it, vi } from 'vitest'
import { CommandError } from '@/lib/client/api'
import { AUTH_FLOW_COPY as C } from '@/lib/format'
import { SingleFlight } from '@/lib/group-mode'
import { choosePassword, type ChooseIo } from '@/lib/choose-password'

const gate = () => {
  let release: (value: unknown) => void = () => undefined
  const done = new Promise<unknown>((resolve) => { release = resolve })
  return { done, release }
}
const io = (over: Partial<ChooseIo> = {}) => ({
  set: vi.fn(async (_input: { password: string; chatBoundary: string }): Promise<unknown> => ({ next: 'done' })),
  reread: vi.fn(async (): Promise<{ userId?: string; next: 'setup' | 'done' | 'setPassword' } | null> => ({ userId: ME, next: 'setPassword' })),
  ...over,
}) as ChooseIo & { set: ReturnType<typeof vi.fn>; reread: ReturnType<typeof vi.fn> }
const PASS = 'a-brand-new-pass-1'
const ME = 'usr_me'
const OTHER = 'usr_other'

describe('choosing a password for a signed-in account that has none', () => {
  it('makes one call with just the password and the rendering session’s boundary, then continues to where the server says', async () => {
    const x = io({ set: vi.fn(async () => ({ next: 'setup' })) })
    expect(await choosePassword(new SingleFlight(), x, PASS, 'boundary-22', ME)).toEqual({ kind: 'done', next: 'setup' })
    expect(x.set).toHaveBeenCalledTimes(1)
    expect(x.set).toHaveBeenCalledWith({ password: PASS, chatBoundary: 'boundary-22' })
    expect(x.reread).not.toHaveBeenCalled()
    expect(await choosePassword(new SingleFlight(), io(), PASS, 'b', ME)).toEqual({ kind: 'done', next: 'done' })
  })

  it('without a boundary nothing is sent', async () => {
    const x = io()
    expect(await choosePassword(new SingleFlight(), x, PASS, null, ME)).toEqual({ kind: 'missing' })
    expect(x.set).not.toHaveBeenCalled()
  })

  it('a short password stays on the form and sends nothing; the flight is released for the next try', async () => {
    const flight = new SingleFlight()
    const x = io()
    expect(await choosePassword(flight, x, 'short', 'b', ME)).toEqual({ kind: 'invalid', message: C.passwordShort })
    expect(x.set).not.toHaveBeenCalled()
    expect((await choosePassword(flight, x, PASS, 'b', ME)).kind).toBe('done')
  })

  it('an immediate second submit sends nothing', async () => {
    const g = gate()
    const x = io({ set: vi.fn(() => g.done) })
    const flight = new SingleFlight()
    const first = choosePassword(flight, x, PASS, 'b', ME)
    expect(await choosePassword(flight, x, PASS, 'b', ME)).toEqual({ kind: 'busy' })
    g.release({ next: 'done' })
    expect(await first).toEqual({ kind: 'done', next: 'done' })
    expect(x.set).toHaveBeenCalledTimes(1)
  })

  it('a weak or common password is shown on the form with the server wording and is not an uncertain outcome', async () => {
    const x = io({ set: vi.fn(async () => { throw new CommandError('auth: That password is too easy to guess.', 'bad_request', 400, { reason: 'common_password', field: 'password' }) }) })
    expect(await choosePassword(new SingleFlight(), x, 'password123', 'b', ME)).toEqual({ kind: 'refused', message: 'That password is too easy to guess.' })
    expect(x.reread).not.toHaveBeenCalled()
  })

  it('a 401, session_changed or session_expired goes to Sign in without replay or re-read', async () => {
    for (const error of [new CommandError('x', 'unauthorized', 401), new CommandError('x', 'unauthorized', 401, { reason: 'session_changed' }), new CommandError('x', 'forbidden', 403, { reason: 'session_expired' })]) {
      const x = io({ set: vi.fn(async () => { throw error }) })
      expect(await choosePassword(new SingleFlight(), x, PASS, 'b', ME)).toEqual({ kind: 'signin' })
      expect(x.set).toHaveBeenCalledTimes(1)
      expect(x.reread).not.toHaveBeenCalled()
    }
  })

  it.each([
    ['no response', () => new TypeError('Failed to fetch')],
    ['a server error', () => new CommandError('boom', 'internal', 503)],
    ['a timeout', () => new CommandError('slow', 'timeout', 408)],
  ])('%s: re-reads the actor instead of replaying; if the password applied it continues as success', async (_name, make) => {
    const x = io({ set: vi.fn(async () => { throw make() }), reread: vi.fn(async () => ({ userId: ME, next: 'done' as const })) })
    expect(await choosePassword(new SingleFlight(), x, PASS, 'b', ME)).toEqual({ kind: 'done', next: 'done' })
    expect(x.set).toHaveBeenCalledTimes(1)
    expect(x.reread).toHaveBeenCalledTimes(1)
    const setup = io({ set: vi.fn(async () => { throw make() }), reread: vi.fn(async () => ({ userId: ME, next: 'setup' as const })) })
    expect(await choosePassword(new SingleFlight(), setup, PASS, 'b', ME)).toEqual({ kind: 'done', next: 'setup' })
  })

  it('an unanswered call whose re-read still says set a password did not apply: the form stays with the generic line and a retry is the person’s choice', async () => {
    const x = io({ set: vi.fn(async () => { throw new TypeError('offline') }) })
    const flight = new SingleFlight()
    expect(await choosePassword(flight, x, PASS, 'b', ME)).toEqual({ kind: 'again', message: C.fallback })
    expect(x.set).toHaveBeenCalledTimes(1)
    x.set.mockResolvedValueOnce({ next: 'done' })
    expect((await choosePassword(flight, x, PASS, 'b', ME)).kind).toBe('done')
    expect(x.set).toHaveBeenCalledTimes(2)
  })

  it('an unanswered call whose re-read also fails never claims success and never says it may have gone through', async () => {
    const x = io({ set: vi.fn(async () => { throw new TypeError('offline') }), reread: vi.fn(async () => { throw new TypeError('offline') }) })
    const out = await choosePassword(new SingleFlight(), x, PASS, 'b', ME)
    expect(out).toEqual({ kind: 'again', message: C.fallback })
    expect(JSON.stringify(out)).not.toMatch(/may have/i)
  })

  it('a re-read that finds the session ended, or no account, goes to Sign in', async () => {
    const ended = io({ set: vi.fn(async () => { throw new TypeError('x') }), reread: vi.fn(async () => { throw new CommandError('x', 'unauthorized', 401) }) })
    expect(await choosePassword(new SingleFlight(), ended, PASS, 'b', ME)).toEqual({ kind: 'signin' })
    const none = io({ set: vi.fn(async () => { throw new TypeError('x') }), reread: vi.fn(async () => null) })
    expect(await choosePassword(new SingleFlight(), none, PASS, 'b', ME)).toEqual({ kind: 'signin' })
  })

  it('a retry that the server answers with current_password_required means the first call applied, so it re-reads and continues instead of showing that message', async () => {
    const x = io({ set: vi.fn(async () => { throw new CommandError('Enter your current password.', 'bad_request', 400, { reason: 'current_password_required', field: 'currentPassword' }) }), reread: vi.fn(async () => ({ userId: ME, next: 'done' as const })) })
    expect(await choosePassword(new SingleFlight(), x, PASS, 'b', ME)).toEqual({ kind: 'done', next: 'done' })
    expect(x.reread).toHaveBeenCalledTimes(1)
  })

  it('a re-read that returns a different account never counts as success, whatever its next step: it goes to Sign in', async () => {
    for (const next of ['done', 'setup', 'setPassword'] as const) {
      for (const failure of [() => new TypeError('Failed to fetch'), () => new CommandError('boom', 'internal', 502)]) {
        const x = io({ set: vi.fn(async () => { throw failure() }), reread: vi.fn(async () => ({ userId: OTHER, next })) })
        expect(await choosePassword(new SingleFlight(), x, PASS, 'b', ME), `${next}`).toEqual({ kind: 'signin' })
        expect(x.set).toHaveBeenCalledTimes(1)
      }
    }
  })

  it('a re-read with no user id, or an empty expected account, is not trusted either', async () => {
    const anonymous = io({ set: vi.fn(async () => { throw new TypeError('x') }), reread: vi.fn(async () => ({ next: 'done' as const })) })
    expect(await choosePassword(new SingleFlight(), anonymous, PASS, 'b', ME)).toEqual({ kind: 'signin' })
    const none = io()
    expect(await choosePassword(new SingleFlight(), none, PASS, 'b', '')).toEqual({ kind: 'missing' })
    expect(none.set).not.toHaveBeenCalled()
  })

  it('the same account with a changed cookie in between still needs the user ids to match, and a matching one continues', async () => {
    const x = io({ set: vi.fn(async () => { throw new TypeError('x') }), reread: vi.fn(async () => ({ userId: ME, next: 'setup' as const })) })
    expect(await choosePassword(new SingleFlight(), x, PASS, 'b', ME)).toEqual({ kind: 'done', next: 'setup' })
  })

  it('a successful answer with no readable next is settled by re-reading, not assumed', async () => {
    const x = io({ set: vi.fn(async () => ({})), reread: vi.fn(async () => ({ userId: ME, next: 'done' as const })) })
    expect(await choosePassword(new SingleFlight(), x, PASS, 'b', ME)).toEqual({ kind: 'done', next: 'done' })
    expect(x.reread).toHaveBeenCalledTimes(1)
  })
})
