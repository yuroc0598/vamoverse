import { describe, expect, it, vi } from 'vitest'
import { CommandError } from '@/lib/client/api'
import { MOBILE_CHANGE_COMMANDS, createMobileChangeIo, type Post } from '@/lib/client/mobile-change-io'
import { createMobileChangeFlow } from '@/lib/mobile-change'

const SENT = { phone: '+14155550100', phoneText: '(415) 555-0100', expiresAt: '2026-12-08T10:10:00.000Z', resendAt: '2026-12-08T10:00:30.000Z', attemptsLeft: 5 }
const posted = (reply: (name: string, input: unknown) => unknown = () => SENT) => vi.fn(async (name: string, input: unknown) => reply(name, input)) satisfies Post

describe('the Change mobile transport sends exactly the contract’s commands and bodies', () => {
  it('names the three contract commands and the account read, and nothing else', () => {
    expect(MOBILE_CHANGE_COMMANDS).toEqual({ start: 'account.changePhoneStart', verify: 'account.changePhoneVerify', resend: 'account.changePhoneResend', read: 'account.me' })
  })

  it('start sends only the number, or the number and current password; never a boundary or a flag', async () => {
    const post = posted()
    const io = createMobileChangeIo(post)
    await io.start({ phone: '+14155550100' })
    await io.start({ phone: '+14155550100', currentPassword: 'a-long-pass-phrase-9' })
    expect(post.mock.calls).toEqual([
      ['account.changePhoneStart', { phone: '+14155550100' }],
      ['account.changePhoneStart', { phone: '+14155550100', currentPassword: 'a-long-pass-phrase-9' }],
    ])
    for (const [, body] of post.mock.calls) expect(Object.keys(body as object)).not.toContain('chatBoundary')
  })

  it('an empty password is not sent at all', async () => {
    const post = posted()
    await createMobileChangeIo(post).start({ phone: '+14155550100', currentPassword: '' })
    expect(post.mock.calls[0][1]).toEqual({ phone: '+14155550100' })
  })

  it('verify sends the number and the six digits; resend sends only the number', async () => {
    const post = posted((name) => (name === 'account.changePhoneVerify' ? { actor: { id: 'x' }, phone: '+14155550100', phoneText: '(415) 555-0100' } : SENT))
    const io = createMobileChangeIo(post)
    expect(await io.verify({ phone: '+14155550100', code: '000000' })).toEqual({ phone: '+14155550100', phoneText: '(415) 555-0100' })
    await io.resend?.({ phone: '+14155550100' })
    expect(post.mock.calls).toEqual([
      ['account.changePhoneVerify', { phone: '+14155550100', code: '000000' }],
      ['account.changePhoneResend', { phone: '+14155550100' }],
    ])
  })

  it('reads the signed-in account with account.me for an uncertain verify and returns only its id and number', async () => {
    const post = posted(() => ({ userId: 'usr_1', phone: '+14155550100', phoneText: '(415) 555-0100', displayName: 'x', tabs: [] }))
    expect(await createMobileChangeIo(post).readAccount()).toEqual({ userId: 'usr_1', phone: '+14155550100' })
    expect(post.mock.calls[0]).toEqual(['account.me', {}])
    expect(await createMobileChangeIo(posted(() => ({ userId: 'usr_1', phone: null }))).readAccount()).toEqual({ userId: 'usr_1', phone: null })
    expect(await createMobileChangeIo(posted(() => null)).readAccount()).toBeNull()
    expect(await createMobileChangeIo(posted(() => undefined)).readAccount()).toBeNull()
    expect(await createMobileChangeIo(posted(() => ({ phone: '+14155550100' }))).readAccount()).toBeNull()
  })

  it('returns only the fields the flow needs and drops the actor and any token-like field', async () => {
    const out = await createMobileChangeIo(posted(() => ({ actor: { id: 'u1' }, session: { token: 'secret' }, phone: '+14155550100', phoneText: '(415) 555-0100' }))).verify({ phone: '+14155550100', code: '123456' })
    expect(Object.keys(out).sort()).toEqual(['phone', 'phoneText'])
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
    const failure = new CommandError('server text', 'bad_request', 400, { reason: 'wrong_password', field: 'currentPassword', attemptsLeft: 2 })
    await expect(createMobileChangeIo(posted(() => { throw failure })).start({ phone: '+14155550100', currentPassword: 'x' })).rejects.toBe(failure)
  })
})

describe('the flow driven through the transport against a fake server', () => {
  it('start then verify succeeds, with one request each and no resend, no read-back and no other command', async () => {
    const post = posted((name) => (name === 'account.changePhoneVerify' ? { actor: {}, phone: '+14155550100', phoneText: '(415) 555-0100' } : SENT))
    const flow = createMobileChangeFlow(createMobileChangeIo(post))
    flow.setDraft('(415) 555-0100')
    expect(await flow.start('a-long-pass-phrase-9')).toBe(true)
    flow.setCode('000000')
    expect(await flow.verify()).toBe(true)
    expect(post.mock.calls.map(([name]) => name)).toEqual(['account.changePhoneStart', 'account.changePhoneVerify'])
    expect(flow.state().done).toEqual({ phone: '+14155550100', phoneText: '(415) 555-0100' })
    expect(JSON.stringify(flow.state())).not.toContain('a-long-pass-phrase-9')
  })

  it('an occupied number looks exactly like a wrong code, so the flow has nothing to say about occupancy', async () => {
    const post = posted((name) => { if (name === 'account.changePhoneVerify') throw new CommandError('x', 'bad_request', 400, { reason: 'code_wrong', field: 'code', attemptsLeft: 4 }); return SENT })
    const flow = createMobileChangeFlow(createMobileChangeIo(post))
    flow.setDraft('4155550100')
    await flow.start(null)
    flow.setCode('000000')
    await flow.verify()
    expect(flow.state().problem).toMatchObject({ kind: 'code', reason: 'code_wrong', attemptsLeft: 4 })
  })

  it('an uncertain verify reads the account once and, when it shows the new number, finishes without sending the code again', async () => {
    const post = posted((name) => {
      if (name === 'account.changePhoneVerify') throw new TypeError('Failed to fetch')
      if (name === 'account.me') return { userId: 'usr_1', phone: '+14155550100', phoneText: '(415) 555-0100' }
      return SENT
    })
    const flow = createMobileChangeFlow(createMobileChangeIo(post))
    flow.setDraft('4155550100')
    await flow.start(null)
    flow.setCode('000000')
    expect(await flow.verify()).toBe(true)
    expect(post.mock.calls.map(([name]) => name)).toEqual(['account.changePhoneStart', 'account.changePhoneVerify', 'account.me'])
  })
})
