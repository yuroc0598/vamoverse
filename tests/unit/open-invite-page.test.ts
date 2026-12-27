import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {}, push: () => {} }) }))

import { DayCancelList } from '@/app/(app)/r/[id]/camp-day-cancel'
import { DeclineInvite, InviteAnswerBox } from '@/app/(public)/e/[id]/invite-answer-box'

const day = { id: 'evd_1', startsAt: '2026-12-28T17:00:00.000Z', endsAt: '2026-12-28T20:00:00.000Z', status: 'scheduled', canCancel: true } as never
const words = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
const list = (status: string, kind = 'camp') => words(renderToStaticMarkup(createElement(DayCancelList, { days: [day], eventTitle: 'Junior Camp', timeZone: 'America/Los_Angeles', coachFirst: 'Alex', token: null, status, kind })))

describe('the page of an invite that is still open', () => {
  it('shows the days without a way to cancel them', () => {
    expect(list('invited')).toBe('Mon, Dec 28 · 9:00 AM – 12:00 PM')
  })
  it('lets only an open sign-up cancel a day, so a cancelled child never cancels the other one', () => {
    for (const status of ['held', 'confirmed', 'offered']) expect(list(status)).toBe('Mon, Dec 28 · 9:00 AM – 12:00 PM Cancel')
    for (const status of ['cancelled', 'invited', 'declined', 'waitlisted', 'expired', 'withdrawn']) {
      expect(list(status)).toBe('Mon, Dec 28 · 9:00 AM – 12:00 PM')
      expect(list(status, 'tournament')).toBe('Mon, Dec 28 · 9:00 AM – 12:00 PM')
    }
    expect(list('confirmed', 'tournament')).toBe('Mon, Dec 28 · 9:00 AM – 12:00 PM Cancel spot')
  })
  it('offers to decline', () => {
    expect(words(renderToStaticMarkup(createElement(DeclineInvite, { registrationId: 'reg_1', timeZone: 'America/Los_Angeles' })))).toBe('Decline')
  })
  it('says who invited, and for a spot from the waitlist that it opened', () => {
    const box = (opened?: boolean) => words(renderToStaticMarkup(createElement(InviteAnswerBox, { coach: 'Alex Rivera', player: 'Ryan Cole', answerBy: '2026-12-01T12:26:00.000Z', timeZone: 'America/Los_Angeles', registrationId: 'reg_1', opened })))
    expect(box()).toBe('Alex invited Ryan. Answer by Tue, Dec 1 at 4:26 AM. Decline')
    expect(box(true)).toBe('A spot opened for Ryan. Answer by Tue, Dec 1 at 4:26 AM. Decline')
    const page = readFileSync('src/app/(public)/e/[id]/page.tsx', 'utf8')
    expect(page).toContain('opened={Boolean(r.waitlistedAt)}')
    expect(page).toContain("r.waitlistedAt ? 'Spot offered' : 'Invited'")
  })
  it('leads to the sign-up of the invited option', () => {
    const page = readFileSync('src/app/(app)/r/[id]/page.tsx', 'utf8')
    expect(page).toContain('`/e/${e.id}?option=${r.optionId}`')
    expect(page).toContain('status={r.status} />')
  })
})
