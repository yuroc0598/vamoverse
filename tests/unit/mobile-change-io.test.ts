import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/lib/api'
import { finishPhoneChange, getAccount, resendPhoneChangeCode, startPhoneChange } from '@/api/sdk.gen'
import { MOBILE_CHANGE_OPERATIONS, createMobileChangeIo, type Post } from '@/lib/client/mobile-change-io'
import { createMobileChangeFlow as createFlow, type MobileChangeIo, type MobileChangeOptions } from '@/lib/mobile-change'

const FIXTURE_NOW = Date.parse('2026-12-08T10:00:00.000Z')
const createMobileChangeFlow = (io: MobileChangeIo, options: MobileChangeOptions = {}) => createFlow(io, { now: () => FIXTURE_NOW, ...options })

const SENT = { phone: '+14155550100', phoneText: '(415) 555-0100', expiresAt: '2026-12-08T10:10:00.000Z', resendAt: '2026-12-08T10:00:30.000Z', attemptsLeft: 5 }
const posted = (reply: (operation: unknown, wish: unknown) => unknown = () => SENT) =>
  vi.fn(async (operation: unknown, wish: unknown) => reply(operation, wish)) as unknown as Post & { mock: { calls: [unknown, unknown][] } }

describe('the Change mobile transport sends exactly the contract’s operations and wishes', () => {
  it('names the three contract operations and the account read, and nothing else', () => {
    expect(MOBILE_CHANGE_OPERATIONS).toEqual({ start: startPhoneChange, verify: finishPhoneChange, resend: resendPhoneChangeCode, read: getAccount })
  })

  it('start sends only the number, or the number and current password; never a boundary or a flag', async () => {
    const post = posted()
    const io = createMobileChangeIo(post)
    await io.start({ phone: '+14155550100' })
    await io.start({ phone: '+14155550100', currentPassword: 'a-long-pass-phrase-9' })
    expect(post.mock.calls).toEqual([
      [startPhoneChange, { body: { phone: '+14155550100' } }],
      [startPhoneChange, { body: { phone: '+14155550100', currentPassword: 'a-long-pass-phrase-9' } }],
    ])
    for (const [, wish] of post.mock.calls) expect(Object.keys((wish as { body: object }).body)).not.toContain('chatBoundary')
  })

  it('an empty password is not sent at all', async () => {
    const post = posted()
    await createMobileChangeIo(post).start({ phone: '+14155550100', currentPassword: '' })
    expect(post.mock.calls[0][1]).toEqual({ body: { phone: '+14155550100' } })
  })

  it('verify sends the number and the six digits; resend sends only the number', async () => {
    const post = posted((operation) => (operation === finishPhoneChange ? { actor: { userId: 'usr_1', phone: '+14155550100' }, phone: '+14155550100', phoneText: '(415) 555-0100' } : SENT))
    const io = createMobileChangeIo(post)
    expect(await io.verify({ phone: '+14155550100', code: '000000' })).toEqual({ phone: '+14155550100', phoneText: '(415) 555-0100', userId: 'usr_1', actorPhone: '+14155550100' })
    await io.resend?.({ phone: '+14155550100' })
    expect(post.mock.calls).toEqual([
      [finishPhoneChange, { body: { phone: '+14155550100', code: '000000' } }],
      [resendPhoneChangeCode, { body: { phone: '+14155550100' } }],
    ])
  })

  it('reads the account with the page’s session boundary and returns only the number', async () => {
    const post = posted(() => ({ phone: '+14155550100', phoneText: '(415) 555-0100', displayName: 'x', email: 'a@b.c' }))
    expect(await createMobileChangeIo(post, 'boundary-22-characters').readAccount()).toEqual({ userId: null, phone: '+14155550100' })
    expect(post.mock.calls[0]).toEqual([getAccount, { headers: { 'X-Page-Session': 'boundary-22-characters' } }])
    expect(await createMobileChangeIo(posted(() => ({ phone: null })), 'b').readAccount()).toEqual({ userId: null, phone: null })
    expect(await createMobileChangeIo(posted(() => null), 'b').readAccount()).toBeNull()
  })

  it('without a session boundary nothing is read and nothing is requested', async () => {
    const post = posted(() => ({ phone: '+14155550100' }))
    expect(await createMobileChangeIo(post, null).readAccount()).toBeNull()
    expect(await createMobileChangeIo(post).readAccount()).toBeNull()
    expect(post).not.toHaveBeenCalled()
  })

  it('a read from another session fails, so it can never prove a change', async () => {
    const changed = new ApiError('x', 401, 'unauthorized', { reason: 'session_changed' })
    await expect(createMobileChangeIo(posted(() => { throw changed }), 'boundary-22-characters').readAccount()).rejects.toBe(changed)
  })

  it('returns only the number, its text and the actor’s id, and drops the rest of the actor and any token-like field', async () => {
    const out = await createMobileChangeIo(posted(() => ({ actor: { userId: 'u1', email: 'a@b.c' }, session: { token: 'secret' }, phone: '+14155550100', phoneText: '(415) 555-0100' }))).verify({ phone: '+14155550100', code: '123456' })
    expect(Object.keys(out).sort()).toEqual(['actorPhone', 'phone', 'phoneText', 'userId'])
    expect(JSON.stringify(out)).not.toContain('secret')
    expect(JSON.stringify(out)).not.toContain('a@b.c')
  })

  it('a malformed success is an error, never a code step or a confirmed change', async () => {
    for (const bad of [null, {}, { phone: '+1', phoneText: 'x' }, { ...SENT, attemptsLeft: '5' }, { ...SENT, resendAt: 5 }, { ...SENT, phone: '' }]) {
      await expect(createMobileChangeIo(posted(() => bad)).start({ phone: '+14155550100' })).rejects.toThrow()
    }
    for (const bad of [null, {}, { phone: '+14155550100' }, { phone: '', phoneText: 'x' }]) {
      await expect(createMobileChangeIo(posted(() => bad)).verify({ phone: '+14155550100', code: '123456' })).rejects.toThrow()
    }
  })

  it('server failures propagate untouched so the flow can read the reason and details', async () => {
    const failure = new ApiError('server text', 400, 'bad_request', { reason: 'wrong_password', field: 'currentPassword', attemptsLeft: 2 })
    await expect(createMobileChangeIo(posted(() => { throw failure })).start({ phone: '+14155550100', currentPassword: 'x' })).rejects.toBe(failure)
  })
})

describe('the flow driven through the transport against a fake server', () => {
  it('start then verify succeeds, with one request each and no resend, no read-back and no other operation', async () => {
    const post = posted((operation) => (operation === finishPhoneChange ? { actor: {}, phone: '+14155550100', phoneText: '(415) 555-0100' } : SENT))
    const flow = createMobileChangeFlow(createMobileChangeIo(post))
    flow.setDraft('(415) 555-0100')
    expect(await flow.start('a-long-pass-phrase-9')).toBe(true)
    flow.setCode('000000')
    expect(await flow.verify()).toBe(true)
    expect(post.mock.calls.map(([operation]) => operation)).toEqual([startPhoneChange, finishPhoneChange])
    expect(flow.state().done).toEqual({ phone: '+14155550100', phoneText: '(415) 555-0100' })
    expect(JSON.stringify(flow.state())).not.toContain('a-long-pass-phrase-9')
  })

  it('an occupied number looks exactly like a wrong code, so the flow has nothing to say about occupancy', async () => {
    const post = posted((operation) => { if (operation === finishPhoneChange) throw new ApiError('x', 400, 'bad_request', { reason: 'code_wrong', field: 'code', attemptsLeft: 4 }); return SENT })
    const flow = createMobileChangeFlow(createMobileChangeIo(post))
    flow.setDraft('4155550100')
    await flow.start(null)
    flow.setCode('000000')
    await flow.verify()
    expect(flow.state().problem).toMatchObject({ kind: 'code', reason: 'code_wrong', attemptsLeft: 4 })
  })

  it('an uncertain verify reads the account once and, when it shows the new number, finishes without sending the code again', async () => {
    const post = posted((operation) => {
      if (operation === finishPhoneChange) throw new TypeError('Failed to fetch')
      if (operation === getAccount) return { phone: '+14155550100', phoneText: '(415) 555-0100' }
      return SENT
    })
    const flow = createMobileChangeFlow(createMobileChangeIo(post, 'boundary-22-characters'), { originalPhone: '+14155550199' })
    flow.setDraft('4155550100')
    await flow.start(null)
    flow.setCode('000000')
    expect(await flow.verify()).toBe(true)
    expect(post.mock.calls.map(([operation]) => operation)).toEqual([startPhoneChange, finishPhoneChange, getAccount])
    expect(post.mock.calls[2][1]).toEqual({ headers: { 'X-Page-Session': 'boundary-22-characters' } })
  })
})
