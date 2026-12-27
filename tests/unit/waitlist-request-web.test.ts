import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { HowToPay } from '@/api/types.gen'
import { EP } from '@/components/emerald/styles'
import { sendStateOf } from '@/components/offer-sheet'
import {
  CLASS_WAITLIST_COPY,
  INVITE_COPY,
  JOIN_REQUEST_COPY,
  LESSON_REQUEST_COPY,
  OFFER_COPY,
  LESSON_PICK_COPY,
  admitBodyOf,
  admitTitleOf,
  cancelTermsLine,
  formatHeldUntil,
  firstNameOf,
  formatUntilCompact,
  heldOffersLine,
  inviteTooLateLine,
  joinAcceptNotice,
  joinChangedBox,
  joinDeclineBody,
  joinDeclineTitle,
  joinLetInBody,
  joinLetInConfirm,
  joinLetInTitle,
  joinSentLine,
  joinSpotsLine,
  joinWaitlistedNotice,
  leaveWaitlistLine,
  lessonRequestButton,
  changeNewsRich,
  lessonRequestTitle,
  limitFloorLine,
  offerOpenedLine,
  offeredSpotsLine,
  quoteNewsLines,
  removedOffWaitlistLine,
  savedOfferedLine,
  seriesDatesLine,
  shortDayOf,
  waitlistPlaceLine,
  weekdaySeriesLine,
  offerCardLabel,
} from '@/lib/format'
import type { JoinQuote } from '@/lib/waitlist-types'

const requestLesson = readFileSync('src/components/request-lesson.tsx', 'utf8')
const bookByDate = readFileSync('src/app/(public)/p/[slug]/book-by-date.tsx', 'utf8')
const askToJoin = readFileSync('src/components/ask-to-join.tsx', 'utf8')
const waitPlace = readFileSync('src/components/waitlist-place.tsx', 'utf8')
const inviteSheet = readFileSync('src/components/invite-sheet.tsx', 'utf8')
const offerSheet = readFileSync('src/components/offer-sheet.tsx', 'utf8')
const payPicker = readFileSync('src/components/pay-ways-picker.tsx', 'utf8')
const howToPayBlock = readFileSync('src/components/how-to-pay.tsx', 'utf8')
const classWaitlist = readFileSync('src/components/class-waitlist.tsx', 'utf8')
const offeringForm = readFileSync('src/components/offering-form.tsx', 'utf8')
const actions = readFileSync('src/lib/client/actions.ts', 'utf8')
const calls = readFileSync('src/lib/client/waitlist-calls.ts', 'utf8')

const TZ = 'America/Los_Angeles'

const quote = (over: Partial<JoinQuote> = {}): JoinQuote => ({
  version: 'v_q1',
  sessionId: 'ses_nov30',
  startsAt: '2026-12-01T03:00:00.000Z',
  endsAt: '2026-12-01T04:30:00.000Z',
  place: 'Fremont Tennis Center',
  priceCents: 4500,
  spotsLeft: 1,
  capacity: 8,
  levelNote: 'This group is UTR 6–8. You’re NTRP 3.5, so Alex answers first. Nothing is charged until you’re in.',
  owesIfAcceptedCents: 4500,
  freeCancelUntil: '2026-12-07T03:00:00.000Z',
  lateCancelCents: 4500,
  cancelState: 'free_until',
  cancelWindowHours: 24,
  ...over,
})

describe('waitlist copy builders', () => {
  it('holds until Tue, Dec 1 at 4:25 AM', () => {
    expect(formatHeldUntil('2026-12-01T12:25:00.000Z', TZ)).toBe('Tue, Dec 1 at 4:25 AM')
    expect(formatHeldUntil('2026-12-02T02:00:00.000Z', TZ)).toBe('Tue, Dec 1 at 6 PM')
  })
  it('compacts the free-until hour', () => {
    expect(formatUntilCompact('2026-12-07T03:00:00.000Z', TZ)).toBe('Sun, Dec 6 at 7 PM')
  })
  it('writes the three cancelling sentences', () => {
    expect(cancelTermsLine('too_late', null, 4500, 24, TZ)).toBe('It starts in less than 24 hours, so cancelling then costs $45.')
    expect(cancelTermsLine('free_until', '2026-12-07T03:00:00.000Z', 4500, 24, TZ)).toBe('Cancelling is free until Sun, Dec 6 at 7 PM. After that it costs $45.')
    expect(cancelTermsLine('no_fee', null, 0, 24, TZ)).toBe('Cancelling is free until it starts.')
  })
  it('names the place in line for self and child', () => {
    expect(waitlistPlaceLine(3, null)).toBe('You’re #3 on the waitlist. If a spot opens, you’ll get a text.')
    expect(waitlistPlaceLine(2, 'Noah')).toBe('Noah is #2 on the waitlist. If a spot opens, you’ll get a text.')
  })
  it('opens the offer with who and until when', () => {
    expect(offerOpenedLine('you', 'Tue, Dec 1 at 4:25 AM')).toBe('A spot opened for you. It’s held until Tue, Dec 1 at 4:25 AM.')
  })
  it('names the lost place when leaving', () => {
    expect(leaveWaitlistLine(3, null)).toBe('You lose your place in line (#3).')
    expect(leaveWaitlistLine(1, 'Noah')).toBe('Noah loses the place in line (#1).')
  })
  it('titles the lesson request and its button', () => {
    expect(lessonRequestTitle(false, 60, 9000)).toBe('Private lesson · 60 min · $90')
    expect(lessonRequestTitle(true, 90, 6000)).toBe('Paid hitting · 90 min · $60')
    expect(lessonRequestTitle(false, null, null, 'Alex')).toBe('Ask Alex for a private lesson')
    expect(lessonRequestTitle(true, 90, null, 'Alex')).toBe('Ask Alex for a hitting lesson')
    expect(lessonRequestButton(false, null)).toBe('Request a lesson')
    expect(lessonRequestButton(false, 'Noah')).toBe('Request a lesson for Noah')
    expect(lessonRequestButton(true, null)).toBe('Request a session')
  })
  it('shows no Request button when the coach has not set up that player', () => {
    expect(requestLesson).toContain('current.player.lengthMinutes !== null && current.player.priceCents !== null')
  })
  it('counts offered spots one and many', () => {
    expect(offeredSpotsLine(1)).toBe('1 offered')
    expect(offeredSpotsLine(2)).toBe('2 offered')
    expect(savedOfferedLine(1)).toBe('Saved. The open spot is offered to the waitlist first.')
    expect(savedOfferedLine(2)).toBe('Saved. The 2 open spots are offered to the waitlist first.')
  })
  it('holds the limit floor at booked plus held', () => {
    expect(limitFloorLine(8, 2, 10)).toBe('8 booked and 2 offered or invited, so the limit can’t go below 10.')
  })
  it('asks admit with the preview numbers', () => {
    expect(firstNameOf('Kate Moss')).toBe('Kate')
    expect(admitTitleOf('Kate Moss')).toBe('Admit Kate?')
    expect(admitBodyOf({ name: 'Kate Moss', group: 'Saturday Match Play', taken: 8, capacity: 8, wouldMake: 9, priceCents: 4000 }))
      .toBe('Saturday Match Play is full (8 of 8). That makes 9 players, and Kate will be asked to pay $40.')
    expect(admitBodyOf({ name: 'Ken Ito', group: 'Adult Advanced Group', taken: 7, capacity: 8, wouldMake: 8, priceCents: 4500 }))
      .toBe('That makes 8 players, and Ken will be asked to pay $45.')
    expect(admitBodyOf({ name: 'Maya Chen', group: 'Saturday Match Play', taken: 7, capacity: 8, wouldMake: 8, priceCents: 4000, heldOfferHolders: ['Kate Moss'] }))
      .toBe('7 of 8 are booked, and Kate’s offer stays open. That makes 8 players, and Maya will be asked to pay $40.')
    expect(admitBodyOf({ name: 'Jon Reyes', group: 'Saturday Match Play', taken: 6, capacity: 8, wouldMake: 7, priceCents: 4000, heldOfferHolders: ['Kate Moss', 'Leo Kim'] }))
      .toBe('6 of 8 are booked, and Kate and Leo’s offers stay open. That makes 7 players, and Jon will be asked to pay $40.')
    expect(heldOffersLine(['Kate Moss'])).toBe('Kate’s offer stays open')
    expect(heldOffersLine(['Kate Moss', 'Leo Kim'])).toBe('Kate and Leo’s offers stay open')
  })
  it('diffs a changed quote price, time, place and terms', () => {
    const lines = quoteNewsLines(quote(), quote({ priceCents: 6500 }), TZ, 'Alex')
    expect(lines).toEqual(['It now costs $65, not $45.'])
    const moved = quoteNewsLines(quote(), quote({ startsAt: '2026-12-01T04:00:00.000Z', endsAt: '2026-12-01T05:30:00.000Z' }), TZ, 'Alex')
    expect(moved).toEqual(['It now starts Mon, Nov 30, 8:00 PM, not Mon, Nov 30, 7:00 PM.'])
    const day = quoteNewsLines(quote(), quote({ startsAt: '2026-12-02T03:00:00.000Z', endsAt: '2026-12-02T04:30:00.000Z' }), TZ, 'Alex')
    expect(day).toEqual(['It now starts Tue, Dec 1, 7:00 PM, not Mon, Nov 30, 7:00 PM.'])
    expect(quoteNewsLines(quote(), quote({ place: 'Central Park Courts' }), TZ, 'Alex')).toEqual(['It is now at Central Park Courts, not Fremont Tennis Center.'])
    expect(quoteNewsLines(quote(), quote({ cancelState: 'too_late', freeCancelUntil: null }), TZ, 'Alex')).toEqual(['It’s too late to cancel for free now.'])
    expect(quoteNewsLines(quote(), quote({ cancelWindowHours: 48 }), TZ, 'Alex')).toEqual(['Alex changed the cancellation terms: free cancelling now ends 48 hours before, not 24.'])
    expect(quoteNewsLines(quote(), quote({ lateCancelCents: 2000 }), TZ, 'Alex')).toEqual(['Alex changed the cancellation terms: the late fee is now $20, not $45.'])
    expect(quoteNewsLines(quote(), quote(), TZ, 'Alex')).toEqual([])
  })
  it('orders what changed as hours, fee, day, time, place, price', () => {
    const lines = quoteNewsLines(
      quote(),
      quote({ cancelWindowHours: 48, lateCancelCents: 2000, startsAt: '2026-12-02T03:00:00.000Z', endsAt: '2026-12-02T04:30:00.000Z', place: 'Central Park Courts', priceCents: 6500 }),
      TZ, 'Alex',
    )
    expect(lines).toEqual([
      'Alex changed the cancellation terms: free cancelling now ends 48 hours before, not 24.',
      'Alex changed the cancellation terms: the late fee is now $20, not $45.',
      'It now costs $65, not $45.',
      'It now starts Tue, Dec 1, 7:00 PM, not Mon, Nov 30, 7:00 PM.',
      'It is now at Central Park Courts, not Fremont Tennis Center.',
    ])
  })
  it('strikes the old price, time and place in change news', () => {
    const rich = changeNewsRich(
      [
        { field: 'price', old: 4500, new: 6500 },
        { field: 'time', old: '2026-12-01T03:00:00.000Z', new: '2026-12-01T04:00:00.000Z' },
        { field: 'place', old: 'Fremont Tennis Center', new: 'Central Park Courts' },
        { field: 'terms', old: 24, new: 12 },
      ],
      TZ,
    )
    expect(rich).toEqual([
      [{ t: 'It now costs $65, not ' }, { t: '$45', strike: true }, { t: '.' }],
      [{ t: 'It now starts Mon, Nov 30, 8:00 PM, not ' }, { t: 'Mon, Nov 30, 7:00 PM', strike: true }, { t: '.' }],
      [{ t: 'It is now at Central Park Courts, not ' }, { t: 'Fremont Tennis Center', strike: true }, { t: '.' }],
      [{ t: 'The cancellation terms changed.' }],
    ])
    expect(changeNewsRich([{ field: 'place', old: null, new: null }], TZ)).toEqual([
      [{ t: 'It is now at no place set, not ' }, { t: 'no place set', strike: true }, { t: '.' }],
    ])
    expect(changeNewsRich([{ field: 'price', old: 'x', new: 6500 }], TZ)).toEqual([])
  })
  it('names who took whom off the waitlist', () => {
    expect(removedOffWaitlistLine('Alex', null)).toBe('Alex took you off the waitlist. Nothing was charged.')
    expect(removedOffWaitlistLine('Alex', 'Noah')).toBe('Alex took Noah off the waitlist. Nothing was charged.')
  })
})

describe('request a lesson (291)', () => {
  it('shows the availability empty state with what and the button', () => {
    expect(requestLesson).toContain('LESSON_REQUEST_COPY.noOpenTimes')
    expect(requestLesson).toContain('lessonRequestTitle(hittingProvider')
    expect(requestLesson).toContain('LESSON_REQUEST_COPY.coachPicks')
    expect(requestLesson).toContain('lessonRequestButton(hittingProvider')
    expect(LESSON_REQUEST_COPY.noOpenTimes).toBe('{coach} has no open times right now.')
    expect(LESSON_REQUEST_COPY.coachPicks).toBe('{coach} picks the time and sends you an invite. Asking costs nothing.')
  })
  it('asks with the page version and toasts the sent line', () => {
    expect(requestLesson).toContain('askForLesson(coachProviderId, current.player.playerId, hittingProvider ? \'hitting\' : \'private\', version)')
    expect(requestLesson).toContain('LESSON_REQUEST_COPY.sent')
    expect(requestLesson).toContain('conflictMessage(error)')
    expect(calls).toContain('/v1/lesson-requests')
    expect(calls).toContain('coachProviderId, playerId, kind')
    expect(calls).toContain('/v1/lesson-requests/${requestId}/take-back')
  })
  it('picks who is playing across open players only', () => {
    expect(requestLesson).toContain('name="request-player"')
    expect(requestLesson).toContain('players.filter((p) => !p.card)')
    expect(requestLesson).toContain('LESSON_REQUEST_COPY.whosPlaying')
    expect(requestLesson).toContain('<Avatar name={p.player.name} photoUrl={p.player.photoUrl ?? null} size={28} />')
    expect(requestLesson).toContain("p.junior ? firstNameOf(p.player.name) : 'Me'")
    expect(requestLesson).toContain('min-h-[46px] cursor-pointer items-center gap-3 rounded-xl border')
    expect(requestLesson).toContain('border-[#4F7463]')
    expect(requestLesson).toContain('<Check className="h-4 w-4 shrink-0"')
    expect(LESSON_REQUEST_COPY.whosPlaying).toBe('Who’s playing')
  })
  it('cards every asked state with take it back only when allowed', () => {
    for (const state of ['waitlisted', 'invited', 'answered', 'accepted', 'declined', 'removed', 'withdrawn', 'expired']) {
      expect(requestLesson).toContain(`case '${state}':`)
    }
    expect(requestLesson).toContain('card.allowed.includes(\'take_back\')')
    expect(requestLesson).toContain('takeBackLesson(requestId, cardVersion)')
    expect(requestLesson).toContain('LESSON_REQUEST_COPY.tookBackToast')
    expect(requestLesson).toContain('LESSON_REQUEST_COPY.closedRequest')
  })
  it('renders the shared change-card parts with a full-width take back', () => {
    expect(requestLesson).toContain('bg-[#CDEDDE]')
    expect(requestLesson).toContain('border-[#8FC7AB]')
    expect(requestLesson).toContain('<MoveRow icon={CalendarClock}>')
    expect(requestLesson).toContain('<MoveRow icon={UserPlus}>')
    expect(requestLesson).toContain('<MoveRow icon={CreditCard}>')
    expect(requestLesson).toContain('<MoveAnswerBox tone={answerTone(card)}')
    expect(requestLesson).toContain('<Button className="w-full rounded-full" variant="outline"')
    expect(requestLesson).toContain('KIND_LABELS.hitting : KIND_LABELS.private')
  })
  it('book by date renders the request panel instead of times when empty', () => {
    expect(bookByDate).toContain('lessonRequest?: LessonRequestPanelProps | null')
    expect(bookByDate).toContain('if (groups.length === 0 && lessonRequest)')
    expect(bookByDate).toContain('<RequestLessonPanel {...lessonRequest} />')
  })
})

describe('ask to join (285, 290)', () => {
  it('sends one request per date with the quote version', () => {
    expect(askToJoin).toContain('requestPlayerIds: playerIds, version: current.quote.version')
    expect(askToJoin).toContain('supersedesRequestId')
    expect(askToJoin).toContain('`/v1/bookings`')
    expect(askToJoin).toContain('joinSentLine(coachFirst, playerName, playerIds.length)')
    expect(joinSentLine('Alex', 'Me', 1)).toBe('Sent. Alex answers first. Nothing is charged until you’re in.')
    expect(joinSentLine('Alex', 'Leo', 1)).toBe('Sent. Alex answers first. Nothing is charged until Leo is in.')
    expect(joinSentLine('Alex', 'Me', 2)).toBe('Sent. Alex answers first. Nothing is charged until they’re in.')
    expect(JOIN_REQUEST_COPY.askToJoin).toBe('Ask to join')
  })
  it('blocks asked, booked, waiting, offered and invited dates without a button', () => {
    for (const state of ['asked', 'booked', 'waiting', 'offered', 'invited']) {
      expect(askToJoin).toContain(`case '${state}':`)
    }
    expect(askToJoin).toContain('{!blocked && (')
    expect(askToJoin).toContain('JOIN_REQUEST_COPY.askedWaiting')
    expect(askToJoin).toContain('JOIN_REQUEST_COPY.alreadyBookedDate')
    expect(askToJoin).toContain('JOIN_REQUEST_COPY.onWaitlist')
    expect(askToJoin).toContain('JOIN_REQUEST_COPY.offeredHeld')
    expect(askToJoin).toContain('JOIN_REQUEST_COPY.invitedHeld')
  })
  it('says what a yes means before asking', () => {
    expect(askToJoin).toContain('quote.levelNote')
    expect(askToJoin).not.toContain('JOIN_REQUEST_COPY.yesMeans')
    expect(askToJoin).toContain('JOIN_REQUEST_COPY.toPayOnceIn')
    expect(askToJoin).toContain('JOIN_REQUEST_COPY.spotsLeft')
    expect(askToJoin).toContain('JOIN_REQUEST_COPY.justDate')
    expect(askToJoin).toContain('JOIN_REQUEST_COPY.whichDate')
  })
  it('shows what changed and asks again after a 409', () => {
    expect(askToJoin).toContain('details?.quote as JoinQuote')
    expect(askToJoin).toContain('changeNewsRich(quoteFieldChanges(quote, fresh), timeZone)')
    expect(askToJoin).toContain('quoteTermsNews(quote, fresh, timeZone, coachFirst)')
    expect(askToJoin).toContain('changeNewsRich(askAgain.changed, timeZone)')
    expect(askToJoin).toContain('<s key={j}>{span.t}</s>')
    expect(askToJoin).toContain('JOIN_REQUEST_COPY.whatChanged')
    expect(askToJoin).toContain('JOIN_REQUEST_COPY.changedResend')
    expect(JOIN_REQUEST_COPY.changedResend).toBe('Nothing was sent. Check what changed, then ask.')
  })
  it('chips the day only and heads who is playing', () => {
    expect(askToJoin).toContain('{chipLabel(d)}')
    expect(askToJoin).toContain('formatDateTime(startsAt, timeZone, { hour: undefined, minute: undefined })')
    expect(askToJoin).toContain('formatTime(d.quote.startsAt, timeZone)')
    expect(askToJoin).toContain('<p className="font-medium">{JOIN_REQUEST_COPY.whosPlaying}</p>')
    expect(askToJoin).toContain('justify-between gap-3 rounded-xl border')
    expect(askToJoin).toContain('{playerName}')
    expect(JOIN_REQUEST_COPY.whosPlaying).toBe('Who’s playing')
  })
})

describe('waitlist place and offer (8, 100, 277)', () => {
  it('gates take, give up and leave on allowed', () => {
    expect(waitPlace).toContain("place.allowed.includes('take')")
    expect(waitPlace).toContain("live.allowed.includes('give_up')")
    expect(waitPlace).toContain("live.allowed.includes('leave')")
    expect(waitPlace).toContain('export function WaitPlaceBox')
    expect(waitPlace).toContain('export function WaitPlaceTake')
    expect(waitPlace).toContain('export function WaitPlaceLeave')
    expect(calls).toContain('/take-offer')
    expect(calls).toContain('/decline-offer')
    expect(calls).toContain('/leave-waitlist')
    expect(calls).toContain('/take-back')
  })
  it('shows the place and the held offer in the yellow box', () => {
    expect(waitPlace).toContain('waitlistPlaceLine(place.position, kidName)')
    expect(waitPlace).toContain('offerOpenedLine(who, heldUntil)')
    expect(waitPlace).toContain('OFFER_COPY.takeSpotPrice')
    expect(waitPlace).toContain('formatHeldUntil(place.offerExpiresAt, timeZone)')
    expect(waitPlace).toContain('cn(EP.notice,')
    expect(EP.notice).toContain('bg-[#FFF5DF]')
    expect(EP.notice).toContain('text-[#674709]')
    expect(waitPlace).toContain('TriangleAlert')
  })
  it('says "I’ve sent it" only once it knows where the money goes', () => {
    const how = { venmo: { handle: 'alex-rivera-tennis' }, zelle: { contact: 'alex@example.com' } } as unknown as HowToPay
    const state = (over: Partial<Parameters<typeof sendStateOf>[0]> = {}) => sendStateOf({ creditPays: false, method: 'venmo', howToPay: how, load: 'done', ...over })
    expect([state(), state({ method: 'zelle' })]).toEqual(['ready', 'ready'])
    expect([state({ howToPay: null, load: 'busy' }), state({ howToPay: null, load: 'failed' }), state({ howToPay: null })]).toEqual(['loading', 'missing', 'missing'])
    expect(state({ method: 'zelle', howToPay: { venmo: how.venmo, zelle: null } as unknown as HowToPay })).toBe('missing')
    expect(state({ howToPay: { venmo: null, zelle: how.zelle } as unknown as HowToPay })).toBe('missing')
    expect([state({ creditPays: true, howToPay: null }), state({ method: 'card', howToPay: null }), state({ method: 'cash', howToPay: null }), state({ method: null, howToPay: null })]).toEqual(Array(4).fill('not_sending'))
    expect(OFFER_COPY.noDestination.replace('{way}', 'Venmo')).toBe('We couldn’t load where to send the money by Venmo. Try again, or pay another way.')
  })
  it('asks the booking for the destination whatever is prepaid, with the link’s token, and the class for its terms', () => {
    const effect = offerSheet.slice(offerSheet.indexOf('  useEffect(() => {'), offerSheet.indexOf('  const heldUntil ='))
    expect(effect.match(/return \(\) => \{ live = false \}/g)).toHaveLength(1)
    expect(effect.indexOf('return () =>')).toBeGreaterThan(effect.indexOf('send(getJoinQuote'))
    expect(effect).toContain("send(getBooking, { path: { bookingId: place.bookingId }, headers: { 'X-Link-Token': token ?? null } })")
    expect(offerSheet).toContain('sentence={creditPays || !chosen ? null : sentences?.[chosen.method] ?? sentence ?? null}')
    expect(offerSheet).toContain('disabled={blocked} onClick={confirm}')
  })
  it('takes from a sheet with take-it-by, ways, fee and confirm', () => {
    expect(offerSheet).toContain('OFFER_COPY.takeBy')
    expect(OFFER_COPY.takeBy.replace('{when}', 'Tue, Dec 1 at 4:25 AM')).toBe('Take it by Tue, Dec 1 at 4:25 AM')
    expect(offerSheet).toContain('PayWaysPicker')
    expect(offerSheet).toContain('place.payOptions ?? payOptions ?? []')
    expect(offerSheet).toContain('feeCents: o.processingFeeCents')
    expect(offerSheet).toContain("ways.some((o) => o.method === 'card') ? 'card' : ways[0]?.method")
    expect(offerSheet).toContain('offerCardLabel(chosen.totalCents, chosen.cardTiming, place.cancelState)')
    expect(offerCardLabel(4151, 'at_booking', 'free_until')).toBe('Pay $41.51')
    expect(offerCardLabel(4151, 'day_before', 'free_until')).toBe('Book · $41.51')
    expect(offerCardLabel(4151, 'day_before', 'too_late')).toBe('Pay $41.51')
    expect(offerCardLabel(4151, 'after_session', 'too_late')).toBe('Book · $41.51')
    expect(offerSheet).toContain('OFFER_COPY.payAtCourt')
    expect(offerSheet).toContain('OFFER_COPY.sentIt')
    expect(OFFER_COPY.payTotal.replace('{total}', '$41.51')).toBe('Pay $41.51')
    expect(OFFER_COPY.sentIt).toBe('I’ve sent it')
    expect(offerSheet).toContain('setHowToPay(detail.howToPay ?? null)')
    expect(offerSheet).toContain('<SendMoneyBlock howToPay={howToPay}')
    expect(offerSheet).toContain('amountText={howToPay.amountText}')
    expect(offerSheet).toContain('place.prepaidLeft')
    expect(offerSheet).toContain('detail.prepaidLessonsLeft')
  })
  it('asks before giving up or leaving, in red', () => {
    expect(waitPlace).toContain('OFFER_COPY.noLeaveWaitlist')
    expect(waitPlace).toContain('OFFER_COPY.giveUpTitle')
    expect(waitPlace).toContain('OFFER_COPY.giveUpBody')
    expect(waitPlace).toContain('OFFER_COPY.leaveTitle')
    expect(waitPlace).toContain('leaveWaitlistLine(live.position, kidName)')
    expect(waitPlace).toContain('role="alertdialog"')
    expect(waitPlace).toContain('OFFER_COPY.back')
    expect(waitPlace).toContain('h-12 w-full bg-white text-alert')
    expect(OFFER_COPY.noLeaveWaitlist).toBe('No, leave the waitlist')
  })
  it('reopens the question with fresh news on a raced place', () => {
    expect(waitPlace).toContain('details?.place as WaitPlace')
    expect(waitPlace).toContain('placeNewsLines(live, fresh, kidName, timeZone)')
    expect(waitPlace).toContain('OFFER_COPY.raceNothing')
    expect(waitPlace).toContain('OFFER_COPY.raceOpened')
    expect(waitPlace).toContain('OFFER_COPY.raceEnded')
    expect(waitPlace).toContain('OFFER_COPY.raceUntil')
    expect(OFFER_COPY.expired).toBe('This offer expired. Nothing was booked or charged.')
    expect(OFFER_COPY.leftWaitlistSelf).toBe('You left the waitlist. Nothing was booked or charged.')
    expect(OFFER_COPY.tookBack).toBe('You took this request back. Nothing was charged.')
    expect(OFFER_COPY.requestClosed).toBe('This request is closed. Nothing was charged.')
    expect(OFFER_COPY.declinedBy.replace('{coach}', 'Alex')).toBe('Alex declined. Nothing was charged.')
    expect(OFFER_COPY.askedAgain).toBe('You asked again after it changed.')
    expect(OFFER_COPY.viewRequest).toBe('View request')
  })
  it('renders ended places without buttons', () => {
    expect(waitPlace).toContain('place.state !== \'ended\'')
    expect(waitPlace).toContain('OFFER_COPY.closedStarted')
    expect(waitPlace).toContain('removedOffWaitlistLine(coachFirst, kidName)')
  })
  it('routes take-offer answers to checkout or refresh', () => {
    expect(offerSheet).toContain('takeOffer(place.bookingId, place.version, creditPays ? null : (chosen?.method ?? null), token,')
    expect(offerSheet).toContain('{ useCredit: true }')
    expect(offerSheet).toContain('{ sent: true }')
    expect(offerSheet).toContain("answer.next === 'checkout'")
    expect(offerSheet).toContain('window.location.assign(answer.checkoutUrl)')
    expect(offerSheet).toContain("details?.reason === 'offer_expired'")
    expect(offerSheet).toContain('OFFER_COPY.expired')
  })
  it('opens the sheet from Take the spot', () => {
    expect(waitPlace).toContain('<OfferTakeSheet place={place}')
    expect(waitPlace).toContain('setSheetOpen(true)')
  })
})

describe('coach class waitlist (90, 137, 277)', () => {
  it('heads the players list with counts and the bar', () => {
    expect(classWaitlist).toContain('PlayersListHead')
    expect(classWaitlist).toContain('CLASS_WAITLIST_COPY.bookedLine')
    expect(classWaitlist).toContain('CLASS_WAITLIST_COPY.overLimitLine')
    expect(classWaitlist).toContain('taken > capacity')
    expect(classWaitlist).toContain('CLASS_WAITLIST_COPY.full')
    expect(classWaitlist).toContain('CLASS_WAITLIST_COPY.waitingLine')
    expect(classWaitlist).toContain('CLASS_WAITLIST_COPY.offeredToWaitlistMany')
    expect(classWaitlist).toContain('CLASS_WAITLIST_COPY.spotsLeftMany')
    expect(classWaitlist).toContain('role="img"')
    expect(CLASS_WAITLIST_COPY.waitingLine).toBe('{n} on waitlist')
    expect(CLASS_WAITLIST_COPY.overLimitLine.replace('{taken}', '9').replace('{capacity}', '8')).toBe('9 booked · limit 8')
  })
  it('rows look like booked rows with a status and three dots', () => {
    expect(classWaitlist).toContain('ClassWaitlistRow')
    expect(classWaitlist).toContain('MoreHorizontal')
    expect(classWaitlist).toContain('CLASS_WAITLIST_COPY.spotOffered')
    expect(classWaitlist).toContain('CLASS_WAITLIST_COPY.waitlistBadge')
    expect(classWaitlist).not.toContain('<Badge')
    expect(classWaitlist).not.toContain("ui/badge'")
  })
  it('menus the status with admit and red remove in a sheet', () => {
    expect(classWaitlist).toContain('<Sheet title={player.name}')
    expect(classWaitlist).toContain('CLASS_WAITLIST_COPY.offeredHeld')
    expect(classWaitlist).toContain('CLASS_WAITLIST_COPY.waitPos')
    expect(classWaitlist).toContain('CLASS_WAITLIST_COPY.admitName')
    expect(classWaitlist).toContain('CLASS_WAITLIST_COPY.removeWaitlist')
    expect(CLASS_WAITLIST_COPY.admitName).toBe('Admit {name}')
  })
  it('admits with the preview ask and retries a full class once', () => {
    expect(classWaitlist).toContain('player.admitPreview')
    expect(classWaitlist).toContain('heldOfferHolders?: string[] | null')
    expect(classWaitlist).toContain('wouldMake: preview.wouldMake, priceCents: preview.priceCents, heldOfferHolders')
    expect(classWaitlist).toContain('admitTitleOf(player.name)')
    expect(classWaitlist).toContain('firstNameOf(player.name)')
    expect(classWaitlist).toContain('setMenuOpen(false)')
    expect(classWaitlist).toContain('border-green-600 text-green-800')
    expect(classWaitlist).toContain('admitFromWaitlist(player.bookingId, player.version, allowOverLimit)')
    expect(classWaitlist).toContain('await run(full)')
    expect(classWaitlist).toContain('await run(true)')
    expect(classWaitlist).toContain("details?.reason === 'class_full'")
    expect(calls).toContain('/admit')
  })
  it('removes from the waitlist after asking, with no reason', () => {
    expect(classWaitlist).toContain('CLASS_WAITLIST_COPY.removeWaitingTitle')
    expect(classWaitlist).toContain('firstNameOf(player.name)')
    expect(classWaitlist).toContain('formatDateTime(startsAt, timeZone, { hour: undefined, minute: undefined })')
    expect(classWaitlist).toContain('CLASS_WAITLIST_COPY.toldLine')
    expect(classWaitlist).toContain('removeFromWaitlist(player.bookingId')
    expect(classWaitlist).toContain('answer.message ?? CLASS_WAITLIST_COPY.toldLine')
    expect(classWaitlist).toContain(', CLASS_WAITLIST_COPY.remove, title)')
    expect(CLASS_WAITLIST_COPY.remove).toBe('Remove')
    expect(calls).toContain('/remove-from-waitlist')
  })
})

describe('pick a time (291, 292)', () => {
  it('prefills player, length and price from the request', () => {
    expect(offeringForm).toContain('initialDurationMinutes?: number')
    expect(offeringForm).toContain('initialPriceCents?: number | null')
    expect(offeringForm).toContain('lessonRequest?: LessonRequestPrefill | null')
    expect(offeringForm).toContain('lessonRequest ? lessonRequest.playerId')
    expect(offeringForm).toContain('initialDurationMinutes ?? 60')
    expect(offeringForm).toContain('initialPriceCents ?? defaultPrice(initialKind, settings)')
  })
  it('fixes the player field and sends the invite at the end', () => {
    expect(offeringForm).toContain('TextField label="For" value={lessonRequest.playerName} readOnly')
    expect(offeringForm).toContain('LESSON_PICK_COPY.sendInvite')
    expect(offeringForm).toContain('{offering || !lessonRequest ? (')
    expect(offeringForm).not.toContain('LESSON_PICK_COPY.willSee')
    expect(offeringForm).toContain('LESSON_PICK_COPY.inviteSent')
    expect(offeringForm).toContain('LESSON_PICK_COPY.inviteSentKid')
    expect(offeringForm).toContain('lessonRequestId: lessonRequest.requestId')
    expect(LESSON_PICK_COPY.sendInvite).toBe('Send invite')
    expect(LESSON_PICK_COPY.midnight).toBe('This would end after midnight. Pick an earlier time.')
    expect(LESSON_PICK_COPY.passed).toBe('Pick a time that hasn’t passed.')
  })
  it('asks on a clash and names midnight and passed times', () => {
    expect(actions).toContain('clash: { picks: [\'add\', \'cancel\']')
    expect(actions).toContain('Add anyway')
    expect(offeringForm).toContain('ends_after_midnight: LESSON_PICK_COPY.midnight')
    expect(offeringForm).toContain('time_passed: LESSON_PICK_COPY.passed')
  })
  it('locks kind and repeat to one lesson for a request', () => {
    expect(offeringForm).toContain('{!offering && !lessonRequest && kinds.length > 1 && !(asked && kinds.includes(asked)) && (')
    expect(offeringForm).toContain('{form.repeat !== \'slots\' && !lessonRequest && (')
  })
})

describe('coach join rows (277, 285, 290, 197)', () => {
  const row = readFileSync('src/components/join-request-row.tsx', 'utf8')

  it('counts spots left and full like the card', () => {
    expect(joinSpotsLine(1, 7, 8)).toBe('1 of 8 spots left.')
    expect(joinSpotsLine(0, 8, 8)).toBe('Full · 8 of 8 booked.')
    expect(joinSpotsLine(0, 7, 8)).toBe('Full · 7 of 8 booked.')
  })

  it('boxes what changed since the player asked', () => {
    expect(joinChangedBox('Ken', 'It now costs $65, not $45.')).toBe(
      'Changed after Ken asked. It now costs $65, not $45. You can accept once Ken asks again.',
    )
  })

  it('lets in over the limit with the held spots named', () => {
    expect(joinLetInTitle('Ken Ito')).toBe('Let Ken in anyway?')
    expect(joinLetInConfirm('Ken Ito')).toBe('Let Ken in')
    expect(joinLetInBody({ group: 'Saturday Match Play', taken: 8, capacity: 8, wouldMake: 9, name: 'Ken Ito', payer: 'Ken Ito', priceCents: 4000, heldOpen: 0 })).toBe(
      'Saturday Match Play is full (8 of 8). That makes 9 players, and Ken will be asked to pay $40.',
    )
    expect(joinLetInBody({ group: 'Saturday Match Play', taken: 7, capacity: 8, wouldMake: 8, name: 'Ken Ito', payer: 'Ken Ito', priceCents: 4000, heldOpen: 1 })).toBe(
      'Saturday Match Play is full (7 of 8). One spot is offered to the waitlist. That makes 8 players, and Ken will be asked to pay $40.',
    )
    expect(joinLetInBody({ group: 'Saturday Match Play', taken: 6, capacity: 8, wouldMake: 7, name: 'Noah Kim', payer: 'Dave Kim', priceCents: 3500, heldOpen: 2 })).toBe(
      'Saturday Match Play is full (6 of 8). 2 spots are offered to the waitlist. That makes 7 players, and Dave will be asked to pay $35.',
    )
  })

  it('tells who is in, who waits and who is told, adult and child', () => {
    expect(joinAcceptNotice('Ken Ito', 'Ken Ito', 4500)).toBe('Ken is in and will be asked to pay $45.')
    expect(joinAcceptNotice('Noah Kim', 'Dave Kim', 3500)).toBe('Noah is in. Dave will be asked to pay $35.')
    expect(joinAcceptNotice('Ken Ito', 'Ken Ito', 0)).toBe('Ken is in.')
    expect(joinAcceptNotice('Noah Kim', 'Dave Kim', 0)).toBe('Noah is in.')
    expect(joinWaitlistedNotice('Ken Ito', 'Ken Ito', 1)).toBe('Ken is #1 on the waitlist and was told. Ken gets the next spot that opens.')
    expect(joinWaitlistedNotice('Noah Kim', 'Dave Kim', 1)).toBe('Noah is #1 on the waitlist. Dave was told. Noah gets the next spot that opens.')
    expect(joinDeclineTitle('Ken Ito')).toBe('Decline Ken’s request?')
    expect(joinDeclineBody('Ken Ito', 'Ken Ito')).toBe('Ken is told. Nothing is booked or charged.')
    expect(joinDeclineTitle('Noah Kim')).toBe('Decline Noah’s request?')
    expect(joinDeclineBody('Noah Kim', 'Dave Kim')).toBe('Dave is told. Nothing is booked or charged.')
  })

  it('rows an asking player with level, price, spots, box and the three answers', () => {
    expect(row).toContain('send(getCoachJoinRequest, { path: { requestId: bookingId } })')
    expect(row).toContain('COACH_JOIN_COPY.askingToJoin')
    expect(row).toContain('joinSpotsLine(card.klass.spotsLeft, card.klass.booked, card.klass.capacity)')
    expect(row).toContain('joinChangedBox(first, card.changedNote)')
    expect(row).toContain('acceptJoinRequest(card.requestId, card.version')
    expect(row).toContain('waitlistJoinRequest(card.requestId, card.version)')
    expect(row).toContain('declineJoinRequest(card.requestId, card.version)')
    expect(row).toContain("choose(")
    expect(row).toContain('joinLetInTitle(name)')
    expect(row).toContain('joinDeclineTitle(name)')
    expect(row).not.toContain('Approve')
  })
})

describe('invite accept sheet (16, 17, 147)', () => {
  it('titles the lesson, lines the when and answer-by, and amounts without the fee', () => {
    expect(inviteSheet).toContain('inviteSheetTitle(invite)')
    expect(inviteSheet).toContain('INVITE_COPY.lessonWith')
    expect(inviteSheet).toContain('INVITE_COPY.hittingWith')
    expect(inviteSheet).toContain('moveAnswerByLine(')
    expect(inviteSheet).toContain('formatMoney(invite.priceCents)')
    expect(INVITE_COPY.lessonWith.replace('{coach}', 'Alex')).toBe('Private lesson with Alex')
    expect(INVITE_COPY.hittingWith.replace('{coach}', 'Sam')).toBe('Paid hitting with Sam')
  })

  it('loads ways, credits and handles from the booking, first picked', () => {
    expect(inviteSheet).toContain('send(getBooking, { path: { bookingId } })')
    expect(inviteSheet).toContain('detail.invite?.payOptions')
    expect(inviteSheet).toContain('detail.prepaidLessonsLeft')
    expect(inviteSheet).toContain('setHowToPay(detail.howToPay ?? null)')
    expect(inviteSheet).toContain('<SendMoneyBlock howToPay={howToPay}')
    expect(inviteSheet).toContain('PayWaysPicker')
    expect(inviteSheet).toContain('INVITE_COPY.prepaidLeft')
    expect(inviteSheet).toContain("o.method === 'card') ? 'card' : options[0]?.method")
    expect(inviteSheet).toContain('const playerId = forPlayerId ?? signed')
    expect(inviteSheet).toContain("send(getJoinQuote, { path: { sessionId: detail.session.id }, query: { playerId } })")
    expect(INVITE_COPY.prepaidLeft.replace('{n}', '6')).toBe('Use a prepaid lesson (6 left)')
  })

  it('names the child with the no-login line, never for oneself', () => {
    expect(inviteSheet).toContain('INVITE_COPY.noLogin')
    expect(inviteSheet).toContain('invite.forPlayer.playerId !== selfId')
    expect(INVITE_COPY.noLogin.replace('{kid}', 'Leo')).toBe('Leo has no login. Only you can change or cancel this booking.')
  })

  it('books only at the last tap, checkout or paid landing, ended invites close', () => {
    expect(inviteSheet).toContain('acceptInviteWish(bookingId, creditPays ? null : (chosen?.method ?? null), token,')
    expect(inviteSheet).toContain('{ useCredit: true }')
    expect(inviteSheet).toContain('{ sent: true }')
    expect(inviteSheet).toContain("answer?.checkoutUrl")
    expect(inviteSheet).toContain('window.location.assign(answer.checkoutUrl)')
    expect(inviteSheet).toContain('`/b/${bookingId}?paid=1`')
    expect(inviteSheet).toContain('INVITE_COPY.bookTotal')
    expect(inviteSheet).toContain('INVITE_COPY.sentIt')
    expect(inviteSheet).toContain('INVITE_COPY.payAtCourt')
    expect(inviteSheet).toContain('INVITE_COPY.inviteEnded')
    expect(calls).toContain('/accept-invite')
    expect(calls).toContain('...trueFlags(opts)')
    expect(calls).toContain('opts?.sent ? { sent: true } : {}')
    expect(INVITE_COPY.bookTotal.replace('{total}', '$93')).toBe('Book · $93')
    expect(INVITE_COPY.inviteEnded).toBe('The invite ended. Nothing was booked or charged.')
  })
})

describe('invite series sheet (192)', () => {
  it('titles plural lessons, weekday pattern, date list and per-lesson amount', () => {
    expect(inviteSheet).toContain('INVITE_COPY.lessonsWith')
    expect(inviteSheet).toContain('weekdaySeriesLine(invite.startsAt, invite.endsAt, invite.timezone)')
    expect(inviteSheet).toContain('seriesDatesLine(days.map((d) => d.date), invite.timezone)')
    expect(inviteSheet).toContain('INVITE_COPY.perLesson')
    expect(INVITE_COPY.lessonsWith.replace('{coach}', 'Alex')).toBe('Private lessons with Alex')
    expect(weekdaySeriesLine('2026-12-03T16:00:00-08:00', '2026-12-03T17:00:00-08:00', 'America/Los_Angeles')).toBe('Thursdays 4–5 PM')
    expect(seriesDatesLine(['2026-12-03T16:00:00-08:00', '2026-12-10T16:00:00-08:00', '2026-12-17T16:00:00-08:00', '2026-12-24T16:00:00-08:00'], 'America/Los_Angeles')).toBe('4 dates: Dec 3, Dec 10, Dec 17 and Dec 24')
    expect(shortDayOf('2026-12-17T16:00:00-08:00', 'America/Los_Angeles')).toBe('Dec 17')
    expect(INVITE_COPY.perLesson.replace('{amount}', '$35')).toBe('$35 a lesson')
    expect(INVITE_COPY.declinedDate.replace('{date}', 'Dec 17')).toBe('Dec 17 is declined.')
  })

  it('quotes every method for All-N, reads ids and each from the quote players', () => {
    expect(inviteSheet).toContain('quoteOrder')
    expect(inviteSheet).toContain('repeat: { untilDate }')
    expect(inviteSheet).toContain('method: o.method')
    expect(inviteSheet).toContain('totalText')
    expect(inviteSheet).toContain('p.playerId === playerId')
    expect(inviteSheet).toContain('qd.bookingId')
    expect(inviteSheet).toContain('INVITE_COPY.eachLesson')
    expect(inviteSheet).toContain('INVITE_COPY.allLessons')
    expect(inviteSheet).toContain('INVITE_COPY.feeEach')
    expect(INVITE_COPY.allLessons.replace('{n}', '4')).toBe('All 4 lessons')
    expect(INVITE_COPY.feeEach.replace('{amount}', '$1.36')).toBe('$1.36 each')
  })

  it('confirms all in one call, some one by one with declines, never sent in series', () => {
    expect(inviteSheet).toContain('{ allInSeries: true }')
    expect(inviteSheet).toContain('acceptInviteWish(id, chosen?.method ?? null, token)')
    expect(inviteSheet).toContain('declineInviteWish(dateIds[')
    expect(inviteSheet).toContain('INVITE_COPY.confirmAll')
    expect(inviteSheet).toContain('INVITE_COPY.confirmN')
    expect(inviteSheet).toContain('INVITE_COPY.someOfThem')
    expect(inviteSheet).toContain('INVITE_COPY.nextAddCard')
    expect(calls).toContain('opts?.allInSeries ? { all_in_series: true } : {}')
    expect(calls).toContain('/decline-invite')
    expect(INVITE_COPY.confirmAll.replace('{n}', '4')).toBe('Confirm all 4 lessons')
    expect(INVITE_COPY.someOfThem).toBe('Only some of them?')
    expect(INVITE_COPY.nextAddCard).toBe('Next: add your card')
  })

  it('hides provider blocks in series and slots a custom box in the picker', () => {
    expect(inviteSheet).toContain("{!isSeries && !creditPays && howToPay && (chosen?.method === 'venmo' || chosen?.method === 'zelle')")
    expect(inviteSheet).toContain('box={isSeries ? seriesBox : undefined}')
    expect(inviteSheet).toContain('detail.cancelTerms')
    expect(inviteSheet).toContain('detail.invite?.saveCard')
    expect(payPicker).toContain('box?: React.ReactNode')
    expect(payPicker).toContain('box !== undefined ? box : (')
  })
})

describe('shared send-money block', () => {
  it('renders the venmo and zelle instructions from one HowToPay', () => {
    expect(howToPayBlock).toContain('export function SendMoneyBlock({ howToPay: h, method, amountText, coachFirst }')
    expect(howToPayBlock).toContain("method === 'venmo' && h.venmo?.handle")
    expect(howToPayBlock).toContain('venmoExplainer({ amountText, coachFirst })')
    expect(howToPayBlock).toContain('openVenmo(venmo.appUrl, venmo.webUrl)')
    expect(howToPayBlock).toContain("method === 'zelle' && h.zelle?.contact")
    expect(howToPayBlock).toContain('zelleExplainer({ amountText, contact: h.zelle.contact })')
    expect(howToPayBlock).toContain('zelleCopyLabel(h.zelle.contact)')
  })
})

describe('invite too late to cancel (192)', () => {
  it('says the first lesson is too close, one and series', () => {
    expect(inviteTooLateLine(24, false)).toBe("It's less than 24 hours away, so it can't be cancelled for free.")
    expect(inviteTooLateLine(24, true)).toBe("The first lesson is less than 24 hours away, so it can't be cancelled for free. The others are free to cancel until 24 hours before.")
    expect(inviteTooLateLine(168, false)).toBe("It's less than 7 days away, so it can't be cancelled for free.")
    expect(inviteTooLateLine(12, false)).toBe("It's less than 12 hours away, so it can't be cancelled for free.")
  })
  it('checks the quote state before the free date on the invite page', () => {
    const details = readFileSync('src/app/(public)/b/[id]/booking-details.tsx', 'utf8')
    expect(details).toContain("inviteQuote.cancelState === 'too_late'")
    expect(details).toContain('inviteTooLateLine(inviteQuote.cancelWindowHours, detail.confirmAll != null)')
  })
})

describe('class waitlist counted once', () => {
  it('keeps the count in the list head, not the section header', async () => {
    const { askingText } = await import('@/lib/format')
    expect(askingText(0)).toBeNull()
    expect(askingText(2)).toBe('2 asking to join')
    const body = readFileSync('src/app/(app)/sessions/[id]/session-body.tsx', 'utf8')
    expect(body).not.toContain('session.queueText')
    expect(body).toContain('askingText(session.requestedCount)')
    const head = readFileSync('src/components/class-waitlist.tsx', 'utf8')
    expect(head).toContain("waitingLine.replace('{n}', String(waiting))")
  })
})
