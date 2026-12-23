import { afterEach, describe, expect, it, vi } from 'vitest'
import { addCourt } from '@/api/sdk.gen'
import { ApiError } from '@/lib/api'

const choose = vi.hoisted(() => {
  process.env.NEXT_PUBLIC_API_BASE_URL = 'https://vamoverse.app'
  return vi.fn()
})
vi.mock('@/lib/client/choose', () => ({ choose }))

const { sendOnce } = await import('@/lib/client/wishes')
const { send, sendRequest } = await import('@/lib/client/actions')

const UNKNOWN = 'We can’t tell if this went through. Check before you try again.'
const refusal = (status: number, reason?: string) => new ApiError(reason === 'outcome_unknown' ? UNKNOWN : 'No.', status, 'some_code', { reason })

function newWish(...answers: unknown[]) {
  const keys: string[] = []
  const operation = Symbol('operation')
  const ask = async (key: string) => {
    keys.push(key)
    const answer = answers.shift()
    if (answer instanceof Error) throw answer
    return answer
  }
  return { keys, press: (words = 'Center') => sendOnce(operation, words, ask).catch((error: unknown) => error) }
}

afterEach(() => {
  vi.unstubAllGlobals()
  choose.mockReset()
})

describe('the key of a wish', () => {
  it.each([
    ['the answer got lost', refusal(0)],
    ['the page stopped waiting', new DOMException('Aborted', 'AbortError')],
    ['the server failed', refusal(500)],
    ['the server cannot be reached', refusal(502)],
    ['the server took too long', refusal(504)],
    ['it is still running', refusal(409, 'still_running')],
  ])('stays when %s, so a second press cannot save twice', async (_, unclear) => {
    const { keys, press } = newWish(unclear, 'saved', 'saved')
    expect(await press()).toBe(unclear)
    expect(await press()).toBe('saved')
    await press()
    expect(keys[1]).toBe(keys[0])
    expect(keys[2]).not.toBe(keys[0])
    expect(choose).not.toHaveBeenCalled()
  })

  it.each([undefined, 400, 401, 403, 404, 409, 422, 429])('ends with a clear answer (%s)', async (status) => {
    const { keys, press } = newWish(status ? refusal(status, 'some_reason') : 'saved', 'saved')
    await press()
    await press()
    expect(keys[1]).not.toBe(keys[0])
  })

  it.each([
    ['at once', [refusal(500, 'outcome_unknown')]],
    ['on the second press', [refusal(500), refusal(409, 'outcome_unknown')]],
  ])('when nobody knows what happened, told %s, the next press asks first', async (_, unclear) => {
    const { keys, press } = newWish(...unclear, 'saved')
    for (const told of [...unclear]) expect(await press()).toBe(told)
    expect(choose).not.toHaveBeenCalled()

    choose.mockResolvedValueOnce('back')
    expect(await press()).toBe(unclear.at(-1))
    expect(choose).toHaveBeenCalledWith(UNKNOWN, { back: 'Back', again: 'Send again' }, ['back', 'again'], 'Send it again?')
    expect(keys).toHaveLength(unclear.length)

    choose.mockResolvedValueOnce('again')
    expect(await press()).toBe('saved')
    expect(new Set(keys).size).toBe(2)
    expect(keys.at(-1)).not.toBe(keys[0])
  })

  it('belongs to one wish: other words get their own', async () => {
    const { keys, press } = newWish(refusal(0), refusal(0), refusal(0))
    for (const words of ['Center', 'Hill', 'Center']) await press(words)
    expect(keys[1]).not.toBe(keys[0])
    expect(keys[2]).toBe(keys[0])
  })
})

describe('what the pages send', () => {
  function server(...statuses: number[]) {
    const keys: (string | null)[] = []
    vi.stubGlobal('fetch', async (request: Request) => {
      keys.push(request.headers.get('Idempotency-Key'))
      const status = statuses.shift() ?? 201
      return new Response(status === 201 ? '{"id":"crt_1"}' : '{"error":{"code":"internal","message":"No."}}', { status })
    })
    return keys
  }

  it('keeps the key of a call and of a button the server offers', async () => {
    for (const press of [
      () => send(addCourt, { body: { name: 'Kept' } }),
      () => sendRequest({ method: 'POST', path: '/v1/bookings/bkg_1/mark-paid', body: { method: 'venmo' } }),
    ]) {
      const keys = server(500, 201, 201)
      await expect(press()).rejects.toMatchObject({ status: 500 })
      await press()
      await press()
      expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/)
      expect([keys[1] === keys[0], keys[2] === keys[0]]).toEqual([true, false])
    }
  })

  it('leaves a key alone that the page keeps itself', async () => {
    const keys = server(500, 201)
    await send(addCourt, { body: { name: 'Mine' } }, 'kept-by-the-page').catch(() => undefined)
    await send(addCourt, { body: { name: 'Mine' } }, 'kept-by-the-page')
    expect(keys).toEqual(['kept-by-the-page', 'kept-by-the-page'])
  })
})
