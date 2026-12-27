import { createElement, type ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/s/ses_full',
  useSearchParams: () => new URLSearchParams(''),
}))
vi.mock('next/link', () => ({
  default: ({ children, href }: { children: ReactNode; href: string }) => createElement('a', { href }, children),
}))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

const { BookPanel } = await import('@/app/(public)/s/[id]/book-panel')
const { JOIN_REQUEST_COPY } = await import('@/lib/format')

const session = {
  id: 'ses_full', title: 'Saturday Match Play', kind: 'group', providerName: 'Alex Rivera', providerSlug: 'alex-rivera',
  priceCents: 4000, capacity: 8, booked: 8, timezone: 'America/Los_Angeles',
  startsAt: '2026-12-05T19:00:00.000Z', endsAt: '2026-12-05T20:30:00.000Z', methods: [], payOptions: [],
  locationName: 'Fremont Tennis Center', cancelWindowHours: 24, lateCancelFeePct: 50, noShowFeePct: 100,
} as never

const family = [{ id: 'ply_me', name: 'Ken Ito', junior: false, needsRatingOrTier: false, needsApproval: false, blocked: null, note: null }]

function render(full: boolean): string {
  return renderToStaticMarkup(createElement(BookPanel as never, {
    session, signedIn: true, family, picked: [], credits: 0, full, payOptions: [], suggestedMethod: null,
    noun: 'lesson', perLesson: false, plan: null, ask: null,
  }))
}

describe('full class sheet', () => {
  it('tells a full class how joining back works', () => {
    const html = render(true)
    expect(html).toContain('This lesson is full')
    expect(html).toContain(JOIN_REQUEST_COPY.fullTold)
    expect(html.indexOf('This lesson is full')).toBeLessThan(html.indexOf(JOIN_REQUEST_COPY.fullTold))
    expect(html.indexOf(JOIN_REQUEST_COPY.fullTold)).toBeLessThan(html.indexOf('Join the waitlist'))
  })
  it('shows no told line while spots are left', () => {
    const html = render(false)
    expect(html).toContain('Book your spot')
    expect(html).not.toContain(JOIN_REQUEST_COPY.fullTold)
  })
  it('leaves bar-high room under a full sheet so the last line scrolls free', () => {
    const html = render(true)
    expect(html).toContain('aria-hidden="true" class="h-[104px]"')
    expect(html.indexOf('aria-hidden="true" class="h-[104px]"')).toBeGreaterThan(html.indexOf('Join the waitlist'))
    expect(render(false)).not.toContain('aria-hidden="true" class="h-[104px]"')
  })
})
