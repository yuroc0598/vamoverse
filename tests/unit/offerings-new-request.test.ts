import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'

const box = vi.hoisted(() => ({ lesson: null as unknown, calls: [] as string[] }))
const seen = vi.hoisted(() => ({ props: null as Record<string, unknown> | null }))

vi.mock('@/components/offering-form', () => ({
  OfferingForm: (props: Record<string, unknown>) => {
    seen.props = props
    return null
  },
}))
vi.mock('@/web/guards', () => ({ requireProviderPage: async () => {} }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ back: vi.fn() }) }))
vi.mock('@/web/ask', async () => {
  const sdk = await import('@/api/sdk.gen')
  return {
    ask: async (op: unknown) => {
      if (op === sdk.getCoachSettings) return { timezone: 'America/Los_Angeles', defaultStart: { date: '2026-12-26', time: '10:00' }, offersHitting: true, offersCoaching: true }
      if (op === sdk.listCourts) return { items: [] }
      if (op === sdk.getCoachDays) return { days: [] }
      if (op === sdk.getCoachLessonRequest) {
        box.calls.push('request')
        if (box.lesson instanceof Error) throw box.lesson
        return box.lesson
      }
      throw new Error('unexpected op')
    },
    everything: async () => [],
  }
})

const { default: Page } = await import('@/app/(app)/offerings/new/page')

const card = (over: Record<string, unknown> = {}) => ({
  requestId: 'lrq_1', version: 'v1', requestedAt: '2026-12-24T10:00:00.000Z', state: 'open',
  endReason: null, answeredBy: null, answeredRef: null,
  coach: { providerId: 'pro_1', name: 'Alex Rivera' },
  askedBy: { userId: 'usr_dave', name: 'Dave Kim' },
  player: { playerId: 'ply_leo', name: 'Leo Kim', level: 'NTRP 2.5', photoUrl: null, forChild: 'Leo' },
  kind: 'private', lengthMinutes: 60, priceCents: 9000, position: null, waitingCount: 0,
  invite: null, answeredBooking: null, allowed: ['take_back'],
  ...over,
})
const show = async (query: Record<string, string>) => {
  box.calls = []
  seen.props = null
  return renderToStaticMarkup(await Page({ searchParams: Promise.resolve(query) }))
}

describe('the new offering page with a lesson request (291)', () => {
  it('fills length, price and player from an open request', async () => {
    box.lesson = card()
    const m = await show({ request: 'lrq_1' })
    expect(box.calls).toEqual(['request'])
    expect(seen.props?.lessonRequest).toEqual({ requestId: 'lrq_1', playerId: 'ply_leo', playerName: 'Leo Kim', viewerName: 'Dave Kim', forChild: 'Leo' })
    expect(seen.props?.initialDurationMinutes).toBe(60)
    expect(seen.props?.initialPriceCents).toBe(9000)
    expect(m).not.toContain('That request isn’t open any more.')
  })

  it('shows the empty form with one line when the request is answered', async () => {
    box.lesson = card({ state: 'answered', answeredBy: 'booking', answeredRef: 'bkg_1' })
    const m = await show({ request: 'lrq_1' })
    expect(seen.props?.lessonRequest).toBeNull()
    expect(seen.props?.initialDurationMinutes).toBeUndefined()
    expect(seen.props?.initialPriceCents).toBeUndefined()
    expect(m).toContain('That request isn’t open any more.')
  })

  it('shows the empty form with one line when the request is gone or somebody else’s', async () => {
    box.lesson = new Error('gone')
    const m = await show({ request: 'lrq_x' })
    expect(seen.props?.lessonRequest).toBeNull()
    expect(m).toContain('That request isn’t open any more.')
  })

  it('asks for nothing without a request id', async () => {
    box.lesson = card()
    const m = await show({})
    expect(box.calls).toEqual([])
    expect(seen.props?.lessonRequest).toBeNull()
    expect(m).not.toContain('That request isn’t open any more.')
  })
})
