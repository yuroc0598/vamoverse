import { describe, expect, it, vi } from 'vitest'

vi.mock('next/navigation', () => ({
  redirect: (to: string) => { throw new Error(`NEXT_REDIRECT ${to}`) },
}))

const { default: PaymentsPage } = await import('@/app/(app)/payments/page')

describe('old payments address (213)', () => {
  it('leads to the player payments page', () => {
    expect(() => PaymentsPage()).toThrow('NEXT_REDIRECT /money')
  })
})
