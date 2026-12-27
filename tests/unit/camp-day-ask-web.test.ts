import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { MoveCard } from '@/lib/moves-api'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }) }))

const { CoachMovePanel } = await import('@/components/move-coach-panel')

const asked = {
  changeId: 'chg_day', version: 'v_1', kind: 'class', askedBy: 'coach', askedByName: 'Alex Rivera', state: 'open',
  appliedBy: null, endReason: null, endedBy: null, replacedBy: null, reason: { key: 'weather', label: 'Weather' }, note: null, ifDeclined: null,
  answerBy: '2026-12-20T17:00:00.000Z', coachAnswer: null,
  dates: [{ sessionId: null, dayId: 'evd_1', title: 'Winter Junior Camp', timezone: 'America/Los_Angeles', kind: 'camp', changes: ['time'], state: 'open',
    old: { startsAt: '2026-12-21T17:00:00.000Z', endsAt: '2026-12-21T23:00:00.000Z', place: 'Fremont Tennis Center' },
    new: { startsAt: '2026-12-21T23:00:00.000Z', endsAt: '2026-12-22T05:00:00.000Z', place: 'Fremont Tennis Center' }, bookings: [] }],
  players: [{ playerId: 'p1', name: 'Noah Kim', family: { userId: 'u1', name: 'Dave Kim' }, answer: 'pending', allowed: [] }],
  counts: { accepted: 0, declined: 0, pending: 1, total: 1 }, allowed: ['move_now', 'change', 'retract'],
} as unknown as MoveCard

const panel = (card: MoveCard): string => renderToStaticMarkup(createElement(CoachMovePanel, { card, sessionKind: 'camp', onChanged: () => {}, onChangeRequest: () => {} }))

describe('a camp day whose move is still open', () => {
  it('offers to move now, to change the request and to keep the current time', () => {
    const html = panel(asked)
    for (const label of ['Move now', 'Change request', 'Keep current time']) expect(html).toContain(`>${label}</button>`)
    expect(html).toContain('the camp day stays at its current time')
  })
  it('shows a co-host the request without a button that would be refused', () => {
    const html = panel({ ...asked, allowed: [] } as MoveCard)
    expect(html).toContain('1 to answer')
    expect(html).not.toContain('<button')
  })
  it('stands on both pages of the day, in place of Move', () => {
    for (const file of ['src/app/(app)/events/[id]/page.tsx', 'src/app/(app)/events/[id]/days/[dayId]/page.tsx']) {
      const page = readFileSync(file, 'utf8')
      expect(page).toContain('<MoveAnswerSection key={asked.changeId} card={asked}')
      expect(page).toMatch(/&& !asked && /)
    }
  })
  it('says the real reason when a move is refused, on the website and the iPhone', () => {
    expect(readFileSync('src/components/move-sheet.tsx', 'utf8')).toContain("Check the request before sending.' : error.message)")
    expect(readFileSync('ios-native/Vamoverse/CoachMoveSheet.swift', 'utf8')).toContain('MoveCoachCopy.playersChanged : error.message')
  })
})
