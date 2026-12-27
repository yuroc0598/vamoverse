import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'
import { perChildLine } from '@/lib/move-format'
import { bridged, daysByChild, freeByMove, wholeWords } from '@/app/(app)/r/[id]/camp-day-cancel'
import type { SignupCancelQuote } from '@/api/types.gen'

const TZ = 'America/Los_Angeles'
const NOW = '2026-12-19T17:00:00.000Z'
const DEC21 = { id: 'd21', startsAt: '2026-12-21T17:00:00.000Z', status: 'scheduled' }
const DEC23 = { id: 'd23', startsAt: '2026-12-23T17:00:00.000Z', status: 'scheduled' }
const noah = { name: 'Noah Kim', days: [DEC21, DEC23] }
const leo = { name: 'Leo Kim', days: [DEC23] }

describe('the days in the question are the days of the child who leaves', () => {
  it('Noah has both days, Leo has already left Dec 21', () => {
    expect(wholeWords(noah.days, 'Winter Junior Camp', TZ, NOW)).toEqual({ what: 'Winter Junior Camp · Dec 21 and Dec 23', count: 'Both days', label: 'Dec 21 and Dec 23' })
    expect(wholeWords(leo.days, 'Winter Junior Camp', TZ, NOW)).toEqual({ what: 'Winter Junior Camp · Wed, Dec 23', count: '1 day', label: 'Wed, Dec 23' })
  })
  it('a day the coach called off doesn’t count, a day that has begun is over', () => {
    expect(wholeWords([{ ...DEC21, status: 'cancelled' }, DEC23], 'Camp', TZ, NOW).count).toBe('1 day')
    expect(wholeWords([DEC21, DEC23], 'Camp', TZ, '2026-12-21T18:00:00.000Z')).toEqual({ what: 'Camp · Wed, Dec 23', count: "The day that's left", label: 'Wed, Dec 23' })
  })
  it('says for each child what really comes back, and how', () => {
    const child = (way: string, cents: number) => ({ freeBecause: 'rule' as const, freeUntil: '2026-12-14T17:00:00.000Z', back: { totalCents: cents, lines: [{ way, method: null, priceCents: cents, cardFeeCents: 0, lessons: 0 }] } }) as never
    expect(perChildLine('Leo', child('card', 7734), TZ, 'long')).toBe('Leo: free until Mon, Dec 14 at 9 AM · $77.34 back.')
    expect(perChildLine('Leo', child('if_arrived', 7500), TZ, 'long')).toBe('Leo: free until Mon, Dec 14 at 9 AM · $75 comes back, if it arrived.')
    expect(perChildLine('Leo', child('off_bill', 7500), TZ, 'long')).toBe('Leo: free until Mon, Dec 14 at 9 AM · $75 comes off your bill.')
    expect(readFileSync('src/app/(app)/r/[id]/camp-day-cancel.tsx', 'utf8')).not.toContain('wholeChildLine')
  })
  it('says "because Alex moved it" only for the child it is free for', () => {
    const camp = [{ ...DEC21, movedByCoach: true }, { ...DEC23, movedByCoach: false }]
    const said = (movedByCoach: boolean) => ({ days: [{ ...DEC21, movedByCoach }, { ...DEC23, movedByCoach: false }] })
    expect([freeByMove(said(false), 'd21', camp), freeByMove(said(true), 'd21', camp), freeByMove(said(true), 'd23', camp)]).toEqual([false, true, false])
    expect([freeByMove({}, 'd21', camp), freeByMove({}, 'd23', camp)]).toEqual([true, false])
  })
  it('names both children’s days when they differ, and only then', () => {
    expect(daysByChild([leo, noah], TZ)).toEqual(['Leo: Wed, Dec 23', 'Noah: Dec 21 and Dec 23'])
    expect(daysByChild([noah, { ...leo, days: noah.days }], TZ)).toBeNull()
    expect(daysByChild([noah], TZ)).toBeNull()
  })
  it('keeps the days of each child from the server’s answer, and the name in the title after one is picked', () => {
    const quote = { version: 'v', together: null, players: [{ playerId: 'n', name: 'Noah', registrationId: 'r', isSelf: false, feeLines: [], days: [DEC21, DEC23], money: { back: { totalCents: 0, lines: [] } } }] } as unknown as SignupCancelQuote
    expect(bridged(quote).players[0].days?.map((d) => d.id)).toEqual(['d21', 'd23'])
    const flow = readFileSync('src/app/(app)/r/[id]/camp-day-cancel.tsx', 'utf8')
    expect(flow).toContain('const family = full?.players.length ?? quote.players.length')
  })
  it('shows the server’s words on the sign-up’s page and on the camp’s page when the children’s days differ', () => {
    expect(readFileSync('src/app/(app)/r/[id]/page.tsx', 'utf8')).toContain('{d.ownLine ?? `${d.groupPlayers} · ${d.groupLine}`}')
    expect(readFileSync('src/app/(public)/e/[id]/page.tsx', 'utf8')).toContain('{r.daysText ?? signUpDaysLabel(')
    expect(readFileSync('ios-native/Vamoverse/EventSignup.swift', 'utf8')).toContain('Text(d.ownLine ?? ')
    expect(readFileSync('ios-native/Vamoverse/EventScreens.swift', 'utf8')).toContain('\\(r.daysText ?? CampWholeCancel.regDaysLabel(')
  })
  it('a lesson in the history takes the fresh answer, and names the student once', () => {
    const lesson = readFileSync('ios-native/Vamoverse/LessonDetailScreen.swift', 'utf8')
    expect(lesson).toContain('.onChange(of: initial) { _, fresh in past = fresh }')
    expect(lesson).toContain('if !players.contains(where: { $0.playerId == past.participant.playerId }) {')
    const day = readFileSync('ios-native/Vamoverse/EventDetailsScreen.swift', 'utf8')
    expect(day.match(/error\.reason == "amount_changed" \|\| error\.reason == "report_open" \{ Task \{ await reload\(\) \} \}/g)).toHaveLength(2)
  })
})
