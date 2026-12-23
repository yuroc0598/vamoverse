import { describe, expect, it, vi } from 'vitest'
import { AppError, type ErrorCode } from '@/web/errors'

vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('NEXT_NOT_FOUND') }, redirect: vi.fn() }))
vi.mock('next/headers', () => ({ headers: vi.fn(), cookies: vi.fn() }))

const { orNotFound } = await import('@/web/guards')

const refused = (code: ErrorCode) => orNotFound(Promise.reject(new AppError(code, 'No.')))

describe('a page the server refuses', () => {
  it.each(['not_found', 'bad_request', 'invalid_input'] as const)('does not exist when the address is wrong (%s)', async (code) => {
    await expect(refused(code)).rejects.toThrow('NEXT_NOT_FOUND')
  })

  it.each(['forbidden', 'unavailable', 'internal'] as const)('keeps its reason otherwise (%s)', async (code) => {
    await expect(refused(code)).rejects.toMatchObject({ code })
  })
})
