import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/lib/api'

const choose = vi.hoisted(() => {
  process.env.NEXT_PUBLIC_API_BASE_URL = 'https://vamoverse.app'
  return vi.fn()
})
vi.mock('@/lib/client/choose', () => ({ choose }))

const { sendWithQuestions } = await import('@/lib/client/actions')
const { LESSON_PICK_COPY } = await import('@/lib/format')

afterEach(() => {
  choose.mockReset()
})

describe('the clash question', () => {
  it('shows the server sentence with the stays-note and Add anyway first', async () => {
    choose.mockResolvedValueOnce(null)
    const operation = vi.fn().mockRejectedValueOnce(new ApiError('Wed, Dec 23: 3.5 Doubles Clinic · up to 8 players.', 409, 'conflict', { reason: 'clash' }))
    await sendWithQuestions(operation as never, { body: {}, query: {} })
    expect(choose).toHaveBeenCalledTimes(1)
    expect(choose).toHaveBeenCalledWith('Wed, Dec 23: 3.5 Doubles Clinic · up to 8 players.', { add: 'Add anyway', cancel: 'Back' }, ['add', 'cancel'], 'You’re busy then', { note: LESSON_PICK_COPY.clashStays })
    expect(LESSON_PICK_COPY.clashStays).toBe('If you add it, both bookings stay and Calendar marks the clash.')
  })

  it('retries with allowOverlap after Add anyway', async () => {
    choose.mockResolvedValueOnce('add')
    const operation = vi.fn()
      .mockRejectedValueOnce(new ApiError('busy', 409, 'conflict', { reason: 'clash' }))
      .mockResolvedValueOnce({ ok: true })
    const out = await sendWithQuestions(operation as never, { body: { a: 1 }, query: {} })
    expect(out).toEqual({ ok: true })
    expect(operation.mock.calls[1][0].body).toEqual({ a: 1, allowOverlap: true, removeEmpty: false })
  })

  it('keeps every date once a booking came in after Remove it', async () => {
    choose.mockResolvedValueOnce('remove').mockResolvedValueOnce('move')
    const operation = vi.fn()
      .mockRejectedValueOnce(new ApiError('open', 409, 'conflict', { reason: 'overlap_empty', choices: { remove: 'Remove it and publish', keep: 'Keep both and publish', cancel: 'Cancel' } }))
      .mockRejectedValueOnce(new ApiError('booked', 409, 'conflict', { reason: 'overlap_booked' }))
      .mockResolvedValueOnce({ ok: true })
    const answers = vi.fn()
    expect(await sendWithQuestions(operation as never, { body: { a: 1 }, query: {} }, {}, answers)).toEqual({ ok: true })
    expect(operation.mock.calls.map(([wish]) => wish.body)).toEqual([{ a: 1 }, { a: 1, allowOverlap: true, removeEmpty: true }, { a: 1, allowOverlap: true, removeEmpty: false }])
    expect(answers.mock.calls.map(([body]) => body)).toEqual([{ a: 1, allowOverlap: true, removeEmpty: true }, { a: 1, allowOverlap: true, removeEmpty: false }])
  })

  it('asks nothing else with a note', async () => {
    choose.mockResolvedValueOnce(null)
    const operation = vi.fn().mockRejectedValueOnce(new ApiError('busy', 409, 'conflict', { reason: 'overlap_booked' }))
    await sendWithQuestions(operation as never, { body: {}, query: {} })
    expect(choose).toHaveBeenCalledWith('busy', { move: 'Move anyway', cancel: 'Back' }, ['move', 'cancel'], 'You’re busy then', undefined)
  })
})
