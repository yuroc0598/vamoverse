import { describe, expect, it } from 'vitest'
import { compactRange, historyKindLabel, lessonKindChip, markPaidBill, paymentWhen, shortDate, showAddToGroup, upcomingDayHref } from '@/app/(app)/people/[playerId]/rows'

describe('person page lines', () => {
  it('compacts a lesson range to one meridiem and drops :00', () => {
    expect(compactRange('Fri, Dec 25 · 6:30 PM – 8:00 PM')).toBe('Fri, Dec 25 · 6:30–8 PM')
    expect(compactRange('Sat, Dec 26 · 9:00 AM – 10:00 AM')).toBe('Sat, Dec 26 · 9–10 AM')
    expect(compactRange('Mon, Dec 28 · 11:30 AM – 12:30 PM')).toBe('Mon, Dec 28 · 11:30 AM–12:30 PM')
  })

  it('leaves anything that is not a lesson range alone', () => {
    expect(compactRange('Jan 23–24')).toBe('Jan 23–24')
    expect(compactRange('Dec 21 and Dec 23')).toBe('Dec 21 and Dec 23')
    expect(compactRange('Fri, Dec 25')).toBe('Fri, Dec 25')
  })

  it('shows Add to a group for juniors and connected adults, never after a block', () => {
    expect(showAddToGroup({ junior: true, connected: false, blocked: 'none' })).toBe(true)
    expect(showAddToGroup({ junior: true, connected: false, blocked: 'byMe' })).toBe(false)
    expect(showAddToGroup({ junior: false, connected: true, blocked: 'none' })).toBe(true)
    expect(showAddToGroup({ junior: false, connected: false, blocked: 'none' })).toBe(false)
    expect(showAddToGroup({ junior: false, connected: true, blocked: 'byMe' })).toBe(false)
    expect(showAddToGroup({ junior: false, connected: true, blocked: 'byThem' })).toBe(false)
  })

  it('maps lesson kinds to calendar chips, groups together', () => {
    expect(lessonKindChip('private')).toBe('lesson')
    expect(lessonKindChip('group')).toBe('group_lesson')
    expect(lessonKindChip('semi_private')).toBe('group_lesson')
    expect(lessonKindChip('hitting')).toBe('hitting')
  })

  it('names the history kind, groups together', () => {
    expect(historyKindLabel('private')).toBe('Private lesson')
    expect(historyKindLabel('group')).toBe('Group lesson')
    expect(historyKindLabel('semi_private')).toBe('Group lesson')
    expect(historyKindLabel('hitting')).toBe('Paid hitting')
  })

  it('shortens a history day and keeps the time only on shared days', () => {
    expect(shortDate('Tue, Dec 22')).toBe('Dec 22')
    expect(shortDate('Dec 22')).toBe('Dec 22')
    expect(paymentWhen('Tue, Dec 22 · 4:00 PM – 5:00 PM')).toBe('Tue, Dec 22')
    expect(paymentWhen('Fri, Dec 4 · Not paid')).toBe('Fri, Dec 4')
    expect(markPaidBill({ title: 'Private lesson', day: 'Fri, Dec 4', childFirst: 'Noah', registration: false })).toBe('Noah’s private lesson · Fri, Dec 4')
    expect(markPaidBill({ title: 'Leo’s private lesson', day: 'Thu, Dec 3', childFirst: 'Leo', registration: false })).toBe('Leo’s private lesson · Thu, Dec 3')
    expect(markPaidBill({ title: "Leo's private lesson", day: 'Thu, Dec 3', childFirst: 'Leo', registration: false })).toBe("Leo's private lesson · Thu, Dec 3")
    expect(markPaidBill({ title: 'Private lesson', day: 'Fri, Dec 4', childFirst: null, registration: false })).toBe('Private lesson · Fri, Dec 4')
    expect(markPaidBill({ title: 'Winter Junior Camp · Noah and Leo', day: 'Dec 21', childFirst: 'Noah', registration: true })).toBe('Winter Junior Camp · Noah and Leo')
  })
  it('chips camp and tournament days and links them to the event day', () => {
    expect(lessonKindChip('camp')).toBe('camp')
    expect(lessonKindChip('tournament')).toBe('tournament')
    expect(lessonKindChip('group')).toBe('group_lesson')
    expect(upcomingDayHref({ kind: 'tournament', sessionId: 'evd_1', statusLabel: '', title: 'Holiday Junior Open', whenText: 'Sat, Dec 12' } as never)).toBe('/sessions/evd_1')
    expect(upcomingDayHref({ kind: 'tournament', sessionId: 'evd_1', eventId: 'evt_9', statusLabel: '', title: 'Holiday Junior Open', whenText: 'Sat, Dec 12' } as never)).toBe('/events/evt_9/days/evd_1')
    expect(upcomingDayHref({ kind: 'camp', sessionId: 'evd_2', eventId: 'evt_8', statusLabel: '', title: 'Winter Junior Camp', whenText: 'Mon, Dec 21' } as never)).toBe('/events/evt_8/days/evd_2')
  })
})
