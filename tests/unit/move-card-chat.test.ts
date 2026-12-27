import { describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MoveCardView } from '@/components/chat/move-card'
import { declineToastText } from '@/lib/move-card'
import type { MoveCard } from '@/lib/move-card'
import { moveCard271, MOVE_TIME_ZONE } from './move-card-data'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }) }))

const TZ = MOVE_TIME_ZONE

const card271 = (): MoveCard => ({ ...moveCard271(), note: 'Our court is taken until 4:30 PM' })

const show = (card: MoveCard, over: Record<string, string | null> = {}) => renderToStaticMarkup(createElement(MoveCardView, {
  card,
  isCoach: false,
  timeZone: TZ,
  detailPath: '/b/bkg_1',
  sheetPath: null,
  declinePath: null,
  ...over,
}))

describe('move card in chat (271)', () => {
  it('asks for each child with the old time out and the new one marked', () => {
    const html = show(card271(), { sheetPath: '/moves/chg_1/answers' })
    expect(html).toContain('Alex asks to change the time')
    expect(html).toContain('Noah and Leo’s group lesson')
    expect(html).toContain('line-through')
    expect(html).toContain('Answer for each child')
    expect(html).toContain('/moves/chg_1/answers')
    expect(html).toContain('Court availability')
    expect(html).toContain('Our court is taken until 4:30 PM')
  })
  it('hides the sheet button until Sessions and Money names its page', () => {
    expect(show(card271())).not.toContain('Answer for each child')
  })
  it('one child left answers inline, and the class decline opens its question', () => {
    const card = card271()
    card.players = [card.players[1]!]
    const html = show(card)
    expect(html).toContain('Accept change')
    expect(html).toContain('>Decline<')
    expect(html).not.toContain('/moves/chg_1/answers?choice=no')
    expect(show(card, { declinePath: '/moves/chg_1/answers?choice=no' })).toContain('href="/moves/chg_1/answers?choice=no"')
  })
  it('after Move now the family gets OK with the cancel question linked', () => {
    const card = card271()
    card.state = 'applied'
    card.appliedBy = 'move_now'
    card.players = card.players.map((p) => ({ ...p, answer: 'told' as const, allowed: ['ok', 'cant_make_it'] }))
    const html = show(card, { cantMakeItPath: '/moves/chg_1/cant-make-it' })
    expect(html).toContain('Alex changed the time')
    expect(html).toContain('>OK<')
    expect(html).toContain('Can’t make it')
    expect(html).toContain('/moves/chg_1/cant-make-it')
  })
  it('a replaced request shows band, name and grey box only', () => {
    const html = show({ ...card271(), state: 'replaced' }, { sheetPath: '/moves/chg_1/answers', declinePath: '/moves/chg_1/answers?choice=no' })
    expect(html).toContain('Replaced by a newer change')
    expect(html).toContain('Noah and Leo’s group lesson')
    expect(html).toContain('Replaced by a newer request')
    expect(html).not.toContain('Court availability')
    expect(html).not.toContain('<button')
    expect(html).not.toContain('<a')
  })
  it('a change of place keeps the day on one line and shows no terms', () => {
    const card = card271()
    card.dates = [{
      ...card.dates[0]!,
      changes: ['place'],
      old: { startsAt: '2026-12-04T17:00:00.000Z', endsAt: '2026-12-04T18:00:00.000Z', place: 'Fremont Tennis Center' },
      new: { startsAt: '2026-12-04T17:00:00.000Z', endsAt: '2026-12-04T18:00:00.000Z', place: 'Central Park Courts' },
    }]
    const html = show(card, { sheetPath: '/moves/chg_1/answers' })
    expect(html).toContain('Fri, Dec 4 · 9–10 AM')
    expect(html).not.toContain('free to cancel')
  })
  it('a single button fills the width in green', () => {
    const html = show(card271(), { sheetPath: '/moves/chg_1/answers' })
    expect(html).toContain('w-full')
    expect(html).toContain('bg-[#426D57]')
  })
  it('a declined lesson that cancels names the cancel in the band', () => {
    const card = card271()
    card.kind = 'one_on_one'
    card.ifDeclined = 'cancel'
    card.state = 'ended'
    card.endReason = 'declined'
    card.endedBy = { name: 'Dave Kim', isYou: true }
    card.dates = [{ ...card.dates[0]!, kind: 'lesson', state: 'cancelled' }]
    card.allowed = []
    const html = show(card)
    expect(html).toContain('The lesson is cancelled')
    expect(html).toContain('You declined')
  })
})

describe('decline toast by state (267)', () => {
  it('reads the state: others pending, moved without, nobody can, lesson unchanged', () => {
    expect(declineToastText('class', 'Alex', 'Sat, Dec 5 · 2–3 PM', false, false, ['Noah'])).toBe('Declined. Alex is told.')
    expect(declineToastText('class', 'Alex', 'Sat, Dec 5 · 2–3 PM', true, true, ['Noah'])).toBe('Declined. The class moved without Noah.')
    expect(declineToastText('class', 'Alex', 'Sat, Dec 5 · 2–3 PM', false, true, ['Noah'])).toBe('Declined. The class stays at Sat, Dec 5 · 2–3 PM.')
    expect(declineToastText('one_on_one', 'Alex', 'Sat, Dec 5 · 2–3 PM', false, false, ['Mia'])).toBe('Declined. It stays at Sat, Dec 5 · 2–3 PM. Alex is told.')
  })
})
