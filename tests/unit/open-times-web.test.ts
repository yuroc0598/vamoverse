import { describe, expect, it } from 'vitest'
import { readFileSync } from 'fs'
import { ApiError } from '@/lib/api'
import type { OpenTimes } from '@/api/types.gen'
import {
  OPEN_TIMES_COPY,
  conflictNextDate,
  hasAnySlots,
  kindTitle,
  liveSlots,
  matchPick,
  nextAvailable,
  openHeading,
  openSlots,
  openStrip,
  openTimeOf,
  resolveOpenRole,
  slotCancelSentence,
  slotHowToPay,
  slotPrepaidSentence,
  slotRow,
  weekdayOf,
} from '@/lib/open-times'

const slot = (startsAt: string, endsAt: string, priceText = '$90') => ({
  slotToken: `token-${startsAt}`,
  startsAt: new Date(startsAt),
  endsAt: new Date(endsAt),
  courtId: null,
  courtName: null,
  priceCents: 9000,
  priceText,
})

const open = (today: string, days: { date: string; slots: ReturnType<typeof slot>[] }[], nextAvailableDate: string | null = null): OpenTimes => ({
  provider: { slug: 'alex', name: 'Alex Rivera', photoUrl: null },
  role: 'private',
  timezone: 'America/Los_Angeles',
  today,
  lengthMinutes: 60,
  priceCents: 9000,
  priceText: '$90',
  canBook: { ok: true, reason: null },
  days,
  nextAvailableDate,
})

describe('open-times builders (2, 10, 101, 102, 180)', () => {
  it('resolves the role like the iPhone: coaching first, hitting next, none otherwise', () => {
    expect(resolveOpenRole(true, true)).toBe('private')
    expect(resolveOpenRole(true, false)).toBe('private')
    expect(resolveOpenRole(false, true)).toBe('hitting')
    expect(resolveOpenRole(false, false)).toBeNull()
  })

  it('names the kind Paid hitting for hitting, Private lesson otherwise', () => {
    expect(kindTitle('hitting')).toBe('Paid hitting')
    expect(kindTitle('private')).toBe('Private lesson')
    expect(kindTitle(null)).toBe('Private lesson')
  })

  it('builds a 42-day strip from today with Today first', () => {
    const strip = openStrip(open('2026-11-30', []))
    expect(strip).toHaveLength(42)
    expect(strip[0]).toMatchObject({ date: '2026-11-30', weekday: 'Mon', dayNumber: 30, isToday: true, topLabel: 'Today' })
    expect(strip[1]).toMatchObject({ date: '2026-12-01', weekday: 'Tue', dayNumber: 1, isToday: false, topLabel: 'Tue' })
    expect(strip[41].date).toBe('2027-01-10')
  })

  it('reads weekdays off the civil date', () => {
    expect(weekdayOf('2026-12-02')).toBe('Wed')
    expect(weekdayOf('2026-12-27')).toBe('Sun')
    expect(weekdayOf('nope')).toBeNull()
  })

  it('sorts a day’s slots by start', () => {
    const o = open('2026-12-02', [{ date: '2026-12-02', slots: [slot('2026-12-02T23:00:00Z', '2026-12-03T00:00:00Z'), slot('2026-12-02T22:00:00Z', '2026-12-02T23:00:00Z')] }])
    expect(openSlots(o, '2026-12-02').map((s) => s.startsAt.toISOString())).toEqual(['2026-12-02T22:00:00.000Z', '2026-12-02T23:00:00.000Z'])
    expect(openSlots(o, '2026-12-03')).toEqual([])
  })

  it('says whether any day has slots', () => {
    expect(hasAnySlots(open('2026-12-02', [{ date: '2026-12-02', slots: [] }]))).toBe(false)
    expect(hasAnySlots(open('2026-12-02', [{ date: '2026-12-02', slots: [slot('2026-12-02T22:00:00Z', '2026-12-02T23:00:00Z')] }]))).toBe(true)
  })

  it('drops today’s past slots at the next half hour, and leaves other days alone', () => {
    const o = open('2026-12-02', [
      { date: '2026-12-02', slots: [slot('2026-12-02T22:00:00Z', '2026-12-02T23:00:00Z'), slot('2026-12-02T23:00:00Z', '2026-12-03T00:00:00Z')] },
      { date: '2026-12-03', slots: [slot('2026-12-03T16:00:00Z', '2026-12-03T17:00:00Z')] },
    ])
    const now = new Date('2026-12-02T22:10:00Z').getTime()
    expect(liveSlots(o, '2026-12-02', now).map((s) => s.startsAt.toISOString())).toEqual(['2026-12-02T23:00:00.000Z'])
    expect(liveSlots(o, '2026-12-03', now)).toHaveLength(1)
  })

  it('heads today with Today and other days plain', () => {
    expect(openHeading('2026-11-30', '2026-11-30')).toBe('Today · Mon, Nov 30')
    expect(openHeading('2026-12-02', '2026-11-30')).toBe('Wed, Dec 2')
  })

  it('formats the slot time like the iPhone', () => {
    expect(openTimeOf(new Date('2026-12-03T02:00:00Z'), 'America/Los_Angeles')).toBe('6:00 PM')
    expect(openTimeOf(new Date('2026-12-02T23:05:00Z'), 'America/Los_Angeles')).toBe('3:05 PM')
  })

  it('rows a slot as time, length and the server’s price', () => {
    expect(slotRow(slot('2026-12-03T02:00:00Z', '2026-12-03T03:00:00Z'), 'America/Los_Angeles')).toBe('6:00 PM · 60 min · $90')
  })

  it('offers Next available only when the picked day is empty and another day has times', () => {
    const withSlots = open('2026-11-30', [{ date: '2026-12-02', slots: [slot('2026-12-02T23:00:00Z', '2026-12-03T00:00:00Z')] }], '2026-12-02')
    expect(nextAvailable(withSlots, '2026-11-30', Date.now())).toEqual({ date: '2026-12-02', label: 'Next available · Wed, Dec 2' })
    expect(nextAvailable(withSlots, '2026-12-02', Date.now())).toBeNull()
    expect(nextAvailable(open('2026-11-30', []), '2026-11-30', Date.now())).toBeNull()
  })

  it('reads the next date off a time_unavailable conflict and nothing else', () => {
    expect(conflictNextDate(new ApiError('Taken.', 409, 'conflict', { reason: 'time_unavailable', nextAvailableDate: '2026-12-02' }))).toBe('2026-12-02')
    expect(conflictNextDate(new ApiError('Taken.', 409, 'conflict', { reason: 'time_unavailable', nextAvailableDate: null }))).toBeNull()
    expect(conflictNextDate(new ApiError('No.', 409, 'conflict', { reason: 'stale' }))).toBeNull()
    expect(conflictNextDate(new Error('boom'))).toBeNull()
  })
})

describe('open-times section source (2, 10, 101, 102, 180, 291)', () => {
  const section = readFileSync('src/components/open-times.tsx', 'utf8')
  const props = readFileSync('src/lib/open-times-props.ts', 'utf8')

  it('shows the mint Availability header with the coach photo and name', () => {
    expect(section).toContain('OpenTimesHeader')
    expect(section).toContain('OPEN_TIMES_COPY.availability')
    expect(section).toContain('router.back()')
    expect(section).toContain('rounded-full bg-white')
    expect(section).toContain('bg-ep-hero px-4 pb-3 pt-4')
    expect(section).not.toContain('-mx-4')
    expect(section).toContain('<Avatar name={open.provider.name} photoUrl={open.provider.photoUrl}')
    expect(section).not.toContain('rounded-2xl border bg-white')
  })

  it('draws the day strip per the approved sizes and colours', () => {
    expect(section).toContain('openStrip(open)')
    expect(section).toContain('h-[52px] w-[46px]')
    expect(section).toContain('rounded-[9px]')
    expect(section).toContain('bg-[#4F7463]')
    expect(section).toContain('border-[#E4E8E6]')
  })

  it('rows each free time with an arrow and quotes on tap, handing the quote to the booking sheet', () => {
    expect(section).toContain('liveSlots(open, selected, now)')
    expect(section).toContain('slotRow(slot, open.timezone)')
    expect(section).toContain('min-h-[51px]')
    expect(section).toContain('send(quoteOpenTime, { body: { slotToken: slot.slotToken } })')
    expect(section).toContain('if (onSlotQuoted) onSlotQuoted(slot, quote)')
    expect(section).toContain('else setSheet({ slot, quote })')
    expect(section).toContain('<SlotBookingSheet')
  })

  it('says the day is empty with a Next available button that selects that day', () => {
    expect(section).toContain('OPEN_TIMES_COPY.emptyDay')
    expect(section).toContain('nextAvailable(open, selected, now)')
    expect(section).toContain('{next.label}')
    expect(section).toContain('pickDay(next.date)')
  })

  it('says a taken time in the server’s words, refreshes, and moves to the next date', () => {
    expect(section).toContain('conflictNextDate(error)')
    expect(section).toContain('role="alert"')
    expect(section).toContain('send(listOpenTimes, { path: { slug }')
    expect(section).toContain('setSelected(next)')
  })

  it('signed out keeps the page, stashes the pick, and restores it after signing in', () => {
    expect(section).toContain('OPEN_TIMES_PICK_KEY')
    expect(section).toContain('router.push(signInHref)')
    expect(section).toContain('JSON.stringify({ slug, date: selected, startsAt: slot.startsAt })')
    expect(section).toContain('openSlots(initial, stash.date).find((slot) => slotMs(slot.startsAt) === slotMs(stash.startsAt))?.slotToken')
  })

  it('takes a pre-picked time from Find off date, slot token or start time', () => {
    const o = open('2026-11-30', [
      { date: '2026-11-30', slots: [] },
      { date: '2026-12-01', slots: [slot('2026-12-02T02:00:00.000Z', '2026-12-02T03:00:00.000Z')] },
    ])
    const token = 'token-2026-12-02T02:00:00.000Z'
    expect(matchPick(o, {})).toEqual({ selected: '2026-11-30', picked: null, linkMissed: false })
    expect(matchPick(o, { date: '2026-12-01', startsAt: '2026-12-02T02:00:00.000Z' })).toEqual({ selected: '2026-12-01', picked: token, linkMissed: false })
    expect(matchPick(o, { date: '2026-12-01', slot: token })).toEqual({ selected: '2026-12-01', picked: token, linkMissed: false })
    expect(matchPick(o, { date: '2027-05-05', startsAt: '2026-12-02T02:00:00.000Z' })).toEqual({ selected: '2026-11-30', picked: token, linkMissed: false })
    expect(matchPick(o, { date: '2026-12-01', startsAt: '2030-01-01T00:00:00.000Z' })).toEqual({ selected: '2026-12-01', picked: null, linkMissed: true })
  })

  it('with no open times at all shows Request a lesson', () => {
    expect(section).toContain('hasAnySlots(open)')
    expect(section).toContain('<OpenTimesHeader open={open} subtitle={inviteSubtitle} onBack={() => router.back()} />')
    expect(section).toContain('<RequestLessonPanel {...lessonRequest} />')
  })

  it('the server helper reads the list, then availability and cards only when nothing is free', () => {
    expect(props).toContain('query: { ...query, forPlayerId }')
    expect(props).toContain('.catch(() => ask(listOpenTimes, { path: { slug }, query }))')
    expect(props).toContain('resolveOpenRole(offersCoaching, offersHitting)')
    expect(props).toContain('forPlayerId')
    expect(props).toContain('matchPick(open, { date, slot, startsAt })')
    expect(props).toContain('initialNotice: pick.linkMissed ? OPEN_TIMES_COPY.linkTaken')
    expect(section).toContain('useState<string | null>(initialNotice ?? null)')
    expect(props).toContain('initialSelected: pick.selected, initialPicked: pick.picked')
    expect(props).toContain('ask(getLessonAvailability, { query: { slug } })')
    expect(props).toContain('ask(listPlayers, {})')
    expect(props).toContain('Number(b.junior) - Number(a.junior)')
    expect(props).toContain('ask(getLessonRequest, { path: { requestId: player.requestId } })')
    expect(props).toContain('levelLineOf(card)')
  })

  it('copy matches the approved words', () => {
    expect(OPEN_TIMES_COPY.availability).toBe('Availability')
    expect(OPEN_TIMES_COPY.emptyDay).toBe('No open times this day.')
    expect(OPEN_TIMES_COPY.nextAvailable.replace('{when}', 'Wed, Dec 2')).toBe('Next available · Wed, Dec 2')
    expect(OPEN_TIMES_COPY.linkTaken.replace('{coach}', 'Alex')).toBe('Alex isn’t free then any more. Pick another time.')
  })
})

describe('coach book page addresses (2, 102, 180, 287, 291)', () => {
  const routes = readFileSync('src/lib/app-routes.ts', 'utf8')
  const page = readFileSync('src/app/(public)/p/[slug]/book/page.tsx', 'utf8')

  it('registers the book address for the iPhone with its three optional parts', () => {
    expect(routes).toContain(`native('/p/:slug/book', 'provider', { public: true, query: ['date', 'startsAt', 'for'] })`)
  })

  it('serves every address the server and the pages use for a coach’s times', () => {
    for (const address of [
      '/p/alex-rivera/book',
      '/p/alex-rivera/book?date=2026-12-01',
      '/p/alex-rivera/book?date=2026-12-01&startsAt=2026-12-01T18:00:00.000Z',
      '/p/alex-rivera/book?for=ply_noah',
      '/p/alex-rivera/book?date=2026-12-01&startsAt=2026-12-01T18:00:00.000Z&for=ply_noah',
    ]) {
      const [path, query] = address.split('?')
      expect(path).toMatch(/^\/p\/[^/]+\/book$/)
      for (const key of (query ?? '').split('&').filter(Boolean).map((pair) => pair.split('=')[0])) {
        expect(['date', 'startsAt', 'for']).toContain(key)
      }
    }
    expect(page).toContain('searchParams: Promise<{ date?: string; startsAt?: string; for?: string }>')
    expect(page).toContain('openTimesSectionProps(slug, {')
    expect(page).toContain('date: date ?? null')
    expect(page).toContain('startsAt: startsAt ?? null')
    expect(page).toContain('forPlayerId: forPlayerId ?? null')
    expect(page).toContain('data-ep-page')
  })
})

describe('slot sheet sentence (102, 180, 287)', () => {
  const quote = { terms: { sentences: {
    card: 'It’s less than 24 hours away, so it can’t be cancelled for free. Your card is charged now.',
    venmo: 'Free to cancel until 24 hours before. Cancel by then and Alex pays you back.',
    prepaid: 'It’s less than 24 hours away, so it can’t be cancelled for free. It uses one prepaid lesson now. If you cancel, it isn’t given back.',
  } } }

  it('takes the server sentence verbatim, stays silent without one', () => {
    expect(slotCancelSentence(quote, 'card', null)).toBe('It’s less than 24 hours away, so it can’t be cancelled for free. Your card is charged now.')
    expect(slotCancelSentence(quote, 'venmo', null)).toBe('Free to cancel until 24 hours before. Cancel by then and Alex pays you back.')
    expect(slotCancelSentence(quote, 'cash', null)).toBeNull()
    expect(slotCancelSentence({}, 'card', null)).toBeNull()
    expect(slotCancelSentence(quote, null, null)).toBeNull()
  })

  it('adds the no-login line for a child, reads the prepaid sentence', () => {
    expect(slotCancelSentence(quote, 'card', 'Noah')).toBe('It’s less than 24 hours away, so it can’t be cancelled for free. Your card is charged now. Noah has no login. Only you can change or cancel this booking.')
    expect(slotPrepaidSentence(quote, null)).toBe('It’s less than 24 hours away, so it can’t be cancelled for free. It uses one prepaid lesson now. If you cancel, it isn’t given back.')
    expect(slotPrepaidSentence({}, null)).toBeNull()
  })
})

describe('slot sheet source (102, 180, 287)', () => {
  const sheet = readFileSync('src/components/slot-booking.tsx', 'utf8')

  it('walks who then pay with the class sheet’s parts and books the slot', () => {
    expect(sheet).toContain('PayWaysPicker')
    expect(sheet).toContain('StickyActions')
    expect(sheet).toContain('send(bookOpenTime, { body: {')
    expect(sheet).toContain('slotToken: liveSlot.slotToken')
    expect(sheet).not.toContain('slotToken: slot.slotToken')
    expect(sheet).toContain('slotCancelSentence(shown,')
    expect(sheet).toContain('slotPrepaidSentence(shown,')
    expect(sheet).not.toContain('slotPaySentence')
    expect(sheet).not.toContain('slotQuoteTermsOf')
    expect(sheet).toContain('result.checkoutUrl')
    expect(sheet).toContain("router.push(`${result.manageUrl}${result.manageUrl.includes('?') ? '&' : '?'}paid=1`)")
    expect(sheet).not.toContain('toast.success(result.message)')
    expect(sheet).toContain('onTaken(error)')
  })

  it('lists children oldest-first with me last, prepaid or card picked first', () => {
    expect(sheet).toContain('orderedFamily')
    expect(sheet).toContain("Number(a.id === selfId) - Number(b.id === selfId)")
    expect(sheet).toContain('current ?? oldest ?? self')
    expect(sheet).toContain('useState(false)')
    expect(sheet).toContain('useState<PayMethod | null>(quote.payOptions[0]?.method ?? null)')
    expect(sheet).not.toContain('suggestedMethod')
    expect(sheet).toContain('[orderBy] = useState(method)')
  })
})

describe('invite subtitle (126)', () => {
  const section = readFileSync('src/components/open-times.tsx', 'utf8')

  it('swaps the header line and covers zero slots without the request panel', () => {
    expect(section).toContain('inviteSubtitle?: string | null')
    expect(section).toContain('{subtitle ?? open.provider.name}')
    expect(section).toContain('if (inviteSubtitle) {')
    expect(section).toContain('LESSON_REQUEST_COPY.noOpenTimes')
    expect(section).toContain('if (onSlotQuoted) onSlotQuoted(slot, quote)')
  })
})

describe('sheet actions sit at the sheet edge (cut 10)', () => {
  const sticky = readFileSync('src/components/sticky-actions.tsx', 'utf8')
  const sheet = readFileSync('src/components/sheet.tsx', 'utf8')

  it('pins the button to the sheet bottom inside sheets, above the tab bar on pages', () => {
    expect(sheet).toContain('<SheetBody.Provider value={{ inSheet: true, coversBar }}>')
    expect(sticky).toContain('useContext(SheetBody)')
    expect(sticky).toContain('sticky bottom-[var(--tab-bar-height,calc(62px+env(safe-area-inset-bottom)))]')
    expect(sticky).toContain('bottom-[calc(3.75rem+env(safe-area-inset-bottom))]')
  })

})

describe('slot send-money block', () => {
  const sheet = readFileSync('src/components/slot-booking.tsx', 'utf8')

  it('reads howToPay from the quote and renders the shared block for venmo and zelle', () => {
    const how = { amountText: '$90', payeeName: 'Alex Rivera' }
    expect(slotHowToPay({ howToPay: how } as never)).toBe(how)
    expect(slotHowToPay({} as never)).toBeNull()
    expect(sheet).toContain('slotHowToPay(shown)')
    expect(sheet).toContain('<SendMoneyBlock howToPay={howToPay}')
    expect(sheet).toContain("method === 'venmo' || method === 'zelle'")
    expect(sheet).toContain('amountText={howToPay.amountText}')
  })
})
