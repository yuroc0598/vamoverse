import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { campFamily, campForm } from '../helpers/camp-form'

const place = vi.hoisted(() => ({ query: '', page: null as unknown }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => {}, refresh: () => {} }),
  usePathname: () => '/e/evt_1',
  useSearchParams: () => new URLSearchParams(place.query),
  notFound: () => { throw new Error('NEXT_NOT_FOUND') },
}))
vi.mock('@/web/ask', () => ({ ask: async () => place.page }))

const { SignupForm } = await import('@/app/(public)/e/[id]/signup-form')
const { default: EventPage } = await import('@/app/(public)/e/[id]/page')
type Member = ReturnType<typeof campFamily>

const UNTIL = new Date('2026-12-30T23:59:59.000Z')
const CLOSED = 'Sign-ups have closed.'
const shut = (o: Member['options'][number]) => ({ ...o, eligible: false, inviteOpen: false, inviteUntil: null, reason: 'deadline_passed', message: CLOSED }) as Member['options'][number]
const invited = (m: Member, optionId: string): Member => ({
  ...m,
  options: m.options.map((o) => o.optionId === optionId ? { ...o, eligible: true, inviteOpen: true, inviteUntil: UNTIL, waitlist: false } : shut(o)),
})
const closed = (m: Member): Member => ({ ...m, options: m.options.map(shut) })
const optionValues = (html: string) => [...html.matchAll(/<option value="([^"]*)"/g)].map((m) => m[1])
const boxOf = (html: string, name: string) => html.match(new RegExp(`<input[^>]*>\\s*<label[^>]*>${name}</label>`))?.[0] ?? ''

describe('sign-up after the deadline, invited family only', () => {
  it('offers only the invited child and the invited option, never the waitlist', () => {
    const html = renderToStaticMarkup(createElement(SignupForm, {
      ...campForm([invited(campFamily('Noah Kim'), 'all'), closed(campFamily('Leo Kim'))], {}),
      kind: 'camp', audience: 'juniors', ageMin: 8, ageMax: 14, inviteOnly: true,
    }))
    expect(html).toContain('<form')
    expect(html).toContain('Noah Kim')
    expect(boxOf(html, 'Noah Kim')).not.toContain('disabled')
    expect(boxOf(html, 'Leo Kim')).toContain('disabled')
    expect(optionValues(html)).toEqual(['', 'all'])
    expect(html).not.toContain('Join the waitlist')
    expect(html).not.toContain('joining the waitlist')
  })
  it('hides the waitlist even when the choice is flagged for it', () => {
    const flagged = invited(campFamily('Noah Kim'), 'all')
    flagged.options = flagged.options.map((o) => o.optionId === 'all' ? { ...o, waitlist: true } : o)
    const html = renderToStaticMarkup(createElement(SignupForm, { ...campForm([flagged], {}), kind: 'camp', audience: 'juniors', inviteOnly: true }))
    expect(html).toContain('<form')
    expect(html).not.toContain('Join the waitlist')
    expect(html).not.toContain('joining the waitlist')
    expect(html).not.toContain('unless a spot opens')
    expect(html).toContain('>Register<')
  })
  const lastSpots = (family: Member[], seatsLeft: number) => {
    const props = campForm(family, Object.fromEntries(family.map((m) => [m.id, 'all'])))
    const options = props.options.map((o) => o.id === 'all' ? { ...o, seatsLeft, full: seatsLeft === 0, payOptions: [...o.payOptions, { ...o.payOptions[0], method: 'cash' as const }] } : o)
    return renderToStaticMarkup(createElement(SignupForm, { ...props, options, kind: 'camp', audience: 'juniors' }))
  }
  it('lets an invited child pay for the last spot its own invite holds, before the deadline too', () => {
    const html = lastSpots([invited(campFamily('Noah Kim'), 'all')], 0)
    expect(html).toContain('name="signup-pay-method"')
    expect(html).not.toContain('waitlist')
  })
  it('counts only the children without an invite against the public spots', () => {
    const noah = invited(campFamily('Noah Kim'), 'all')
    const leo = invited(campFamily('Leo Kim'), 'all')
    const full = 'Nothing was booked or charged.'
    expect(lastSpots([noah, leo], 0)).not.toContain(full)
    expect(lastSpots([noah, campFamily('Leo Kim')], 1)).not.toContain(full)
    expect(lastSpots([noah, campFamily('Leo Kim')], 0)).toContain(full)
    expect(lastSpots([campFamily('Noah Kim'), campFamily('Leo Kim')], 1)).toContain(full)
  })
  it('ignores the flag and offers every eligible choice when the page is still open', () => {
    const html = renderToStaticMarkup(createElement(SignupForm, { ...campForm([campFamily('Noah Kim')], {}), kind: 'camp', audience: 'juniors' }))
    expect(optionValues(html)).toEqual(['', 'all', 'monday', 'wednesday'])
    expect(html).toContain('Noah Kim')
  })
  it('shows nobody to pick when no choice is invited', () => {
    const html = renderToStaticMarkup(createElement(SignupForm, { ...campForm([closed(campFamily('Noah Kim'))], {}), kind: 'camp', audience: 'juniors', inviteOnly: true }))
    expect(html).not.toContain('<form')
    expect(html).toContain('disabled')
  })
})

describe('the camp page after the deadline', () => {
  const form = campForm([], {})
  const event = {
    id: 'evt_1', title: 'Winter Junior Camp', description: null, kind: 'camp', methods: [], daysLabel: 'Mon–Wed', locationName: null, locationNote: null,
    ageMin: 8, ageMax: 14, audience: 'juniors', level: null, status: 'published', timezone: 'America/Los_Angeles', bring: null,
    refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, refundSummary: 'Free to cancel until 7 days before.',
  }
  const page = (family: Member[], waitlistOpen: boolean) => ({
    event, options: form.options, days: form.days, family, hosts: [{ name: 'Alex Rivera', slug: 'alex' }], waiver: null,
    viewer: { signedIn: true, phoneVerified: true, eligible: true, reason: null, message: null }, myRegistrations: [], partnerInvite: null,
    open: waitlistOpen, waitlistOpen, closedReason: waitlistOpen ? null : CLOSED,
  })
  const params = Promise.resolve({ id: 'evt_1' })
  const searchParams = Promise.resolve({})

  it('shows the form to the invited family, without a line that sign-ups have closed above it', async () => {
    place.page = page([invited(campFamily('Noah Kim'), 'all'), closed(campFamily('Leo Kim'))], false)
    const html = renderToStaticMarkup(await EventPage({ params, searchParams }))
    expect(html).not.toContain(`font-medium">${CLOSED}`)
    expect(html).toContain('Who’s playing')
    expect(html).toContain('Noah Kim')
    expect(boxOf(html, 'Leo Kim')).toContain('disabled')
    expect(optionValues(html)).toEqual(['', 'all'])
  })
  it('shows no form without an invite once sign-ups have closed', async () => {
    place.page = page([closed(campFamily('Noah Kim'))], false)
    const html = renderToStaticMarkup(await EventPage({ params, searchParams }))
    expect(html).toContain(`font-medium">${CLOSED}`)
    expect(html).not.toContain('Who’s playing')
    expect(html).not.toContain('<form')
  })
  it('shows the form to everybody while sign-ups are open', async () => {
    place.page = page([campFamily('Noah Kim')], true)
    const html = renderToStaticMarkup(await EventPage({ params, searchParams }))
    expect(html).toContain('Who’s playing')
    expect(optionValues(html)).toEqual(['', 'all', 'monday', 'wednesday'])
  })
})
