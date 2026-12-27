import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CancelQuote, MoveAnswer, MoveBookingState, MoveCard } from '@/lib/moves-api'

const server = vi.hoisted(() => ({ card: null as unknown, detail: null as unknown, now: '2026-11-30T20:00:00.000Z' }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
  redirect: (to: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { to }) },
  notFound: () => { throw new Error('NEXT_NOT_FOUND') },
}))
vi.mock('@/web/guards', () => ({ requireOnboarded: async () => ({}), orNotFound: async (answer: Promise<unknown>) => await answer }))
vi.mock('@/web/session', () => ({ resolveAuth: async () => null, currentActor: async () => null }))
vi.mock('@/web/ask', () => ({ ask: async (_operation: unknown, wish: { path: Record<string, string> }) => ('changeId' in wish.path ? server.card : server.detail) }))
vi.mock('@/web/config', async (load) => ({ ...(await load<typeof import('@/web/config')>()), businessNow: () => new Date(server.now) }))

const { CantMakeIt } = await import('@/app/(public)/b/[id]/cant-make-it')
const { default: BookingPage } = await import('@/app/(public)/b/[id]/page')
const { default: CantMakeItPage } = await import('@/app/(public)/moves/[changeId]/cant-make-it/page')
const { DayCancelList } = await import('@/app/(app)/r/[id]/camp-day-cancel')

const ZONE = 'America/Los_Angeles'
const NEW = { startsAt: '2026-12-02T00:30:00.000Z', endsAt: '2026-12-02T02:00:00.000Z', place: 'Fremont Tennis Center' }
const OLD = { startsAt: '2026-12-02T00:00:00.000Z', endsAt: '2026-12-02T01:30:00.000Z', place: 'Fremont Tennis Center' }
const NAMES: Record<string, string> = { ply_lily: 'Lily Shah', ply_leo: 'Leo Kim', ply_mia: 'Mia Kim', ply_maya: 'Maya Chen' }
const back = { totalCents: 3500, lines: [{ way: 'coach_sends' as const, method: 'venmo' as const, priceCents: 3500, cardFeeCents: 0, lessons: 0 }] }

type Child = [id: string, answer: MoveAnswer | 'cant', state?: MoveBookingState]
function moved(children: Child[], over: Partial<MoveCard> = {}, newer = false): MoveCard {
  return {
    changeId: 'chg_1', version: 'v_1', kind: 'class', askedBy: 'coach', askedByName: 'Alex Rivera', state: 'applied', appliedBy: 'move_now', endReason: null, endedBy: null, replacedBy: null,
    reason: { key: 'court_availability', label: 'Court availability' }, note: null, ifDeclined: null, answerBy: '2026-12-01T23:00:00.000Z', coachAnswer: null,
    dates: [{
      sessionId: 'ses_1', title: 'Junior Development (10–14)', timezone: ZONE, kind: 'group', changes: ['time'], state: 'moved', old: OLD, new: NEW,
      bookings: children.map(([playerId, , state = 'booked']) => ({ bookingId: `bkg_${playerId.slice(4)}`, playerId, state, ifMoves: { freeCancelUntil: NEW.startsAt, chargeAt: null, chargedAtOnce: false }, back, clashes: [] })),
    }],
    players: children.map(([playerId, answer, state = 'booked']) => ({
      playerId, name: NAMES[playerId]!, family: null, answer: answer as MoveAnswer, allowed: answer === 'told' && state === 'booked' && !newer ? ['ok', 'cant_make_it'] : [],
    })),
    counts: { accepted: 5, declined: 0, pending: 1, total: 6 }, allowed: [], ...over,
  }
}

const FREE = { freeUntil: NEW.startsAt, freeBecause: 'coach_moved' as const }
const RULE = { freeUntil: '2026-12-01T00:30:00.000Z', freeBecause: 'rule' as const }
const money = (terms: typeof FREE | typeof RULE) => ({
  ...terms, paidCents: 3500, lateFeeCents: 0, cardFeeKeptCents: 0, prepaidUsed: false, windowHours: 24, feePercent: 50, started: false, remainingBillCents: null, reportedCents: null, chargeAt: null,
  chargedCents: 3500, receivedCents: 3500, comesBackCents: 3500, backByWay: [{ way: 'coach_sends', cents: 3500 }], owedCents: 3500, back,
})
const quote = (...children: [id: string, terms?: typeof FREE | typeof RULE, self?: boolean][]): CancelQuote => ({
  version: 'q_1', players: children.map(([playerId, terms = RULE, isSelf = false]) => ({ playerId, name: NAMES[playerId]!, bookingId: `bkg_${playerId.slice(4)}`, isSelf, money: money(terms) })), together: children.length > 1 ? money(children[0]![1] ?? RULE) : null,
})

const text = (html: string) => html.replace(/<[^>]+>/g, '|').replace(/&#x27;|’/g, '\'').replace(/&amp;/g, '&').replace(/\|[|\s]*/g, '|').replace(/^\||\|$/g, '')
const links = (html: string) => [...html.matchAll(/<a [^>]*href="([^"]*)"[^>]*>(.*?)<\/a>/g)].map(([, href, inside]) => `${text(inside!)} ${href!.replace(/&amp;/g, '&')}`)
const TERMS = { cancelRule: 'Free to cancel until Mon 4:30 PM.', cancelSummary: null, cancelLabel: 'Cancel', cancelConfirm: null, cancelAll: null }
const booking = (card: MoveCard | null, asked: CancelQuote, asking = false) => renderToStaticMarkup(createElement(CantMakeIt, {
  bookingId: asked.players[0]!.bookingId, token: null, cancel: TERMS, quote: asked, sessionTitle: 'Junior Development (10–14)', sessionKind: 'group', currentPlace: NEW.place,
  startsAt: NEW.startsAt, endsAt: NEW.endsAt, timeZone: ZONE, coachName: 'Alex Rivera', openRequest: card, nowDay: '2026-11-30', asking,
}))
const freePage = (id: string) => `Cancel /moves/chg_1/cant-make-it?from=%2Fb%2Fbkg_${id}`

async function opened(card: MoveCard, query: { from?: string; player?: string; t?: string } = {}): Promise<{ to: string } | { html: string }> {
  server.card = card
  try {
    return { html: renderToStaticMarkup(await CantMakeItPage({ params: Promise.resolve({ changeId: card.changeId }), searchParams: Promise.resolve(query) })) }
  } catch (error) {
    if (error instanceof Error && error.message === 'NEXT_REDIRECT') return { to: (error as Error & { to: string }).to }
    throw error
  }
}
const said = async (card: MoveCard, query?: Parameters<typeof opened>[1]) => {
  const result = await opened(card, query)
  return 'html' in result ? text(result.html) : `on to ${result.to}`
}

beforeEach(() => { server.now = '2026-11-30T20:00:00.000Z' })

describe('Cancel on the booking after Move now', () => {
  it('asks the ordinary question for one child who accepted', () => {
    const card = moved([['ply_lily', 'yes']])
    expect(links(booking(card, quote(['ply_lily'])))).toEqual([])
    expect(booking(card, quote(['ply_lily']))).toMatch(/<button[^>]*>Cancel<\/button>/)
    const question = text(booking(card, quote(['ply_lily']), true))
    expect(question).toContain('Cancel Lily\'s spot in Junior Development (10–14)?|Junior Development (10–14) · Tue, Dec 1 · 4:30–6 PM')
    expect(question).toContain('Free to cancel until')
    expect(question).toMatch(/\|Cancel spot\|Back$/)
  })
  it('goes to the free page for a child who has not answered, before and after OK', () => {
    expect(links(booking(moved([['ply_lily', 'told']]), quote(['ply_lily', FREE])))).toEqual([freePage('lily')])
    expect(links(booking(moved([['ply_lily', 'seen']]), quote(['ply_lily', FREE])))).toEqual([freePage('lily')])
  })
  it('asks the ordinary question for both children when only one of them accepted, each with their own terms', () => {
    const card = moved([['ply_leo', 'yes'], ['ply_mia', 'told']])
    const both = quote(['ply_leo', RULE], ['ply_mia', FREE])
    expect(links(booking(card, both))).toEqual([])
    expect(text(booking(card, both, true))).toBe('Can\'t make it?|Loading…|Who isn\'t coming?|Junior Development (10–14) · Tue, Dec 1 · 4:30–6 PM|Leo|Mia|Back')
  })
  it('asks for Leo alone when he accepted and Mia came off with a no', () => {
    const card = moved([['ply_leo', 'yes'], ['ply_mia', 'no', 'off']])
    expect(links(booking(card, quote(['ply_leo'])))).toEqual([])
    const question = text(booking(card, quote(['ply_leo']), true))
    expect(question).toContain('Cancel Leo\'s spot')
    expect(question).not.toContain('Mia')
    expect(question).not.toContain('until it starts')
  })
  it('goes to the free page for two children when neither has answered, and when one is off already', () => {
    expect(links(booking(moved([['ply_leo', 'told'], ['ply_mia', 'seen']]), quote(['ply_leo', FREE], ['ply_mia', FREE])))).toEqual([freePage('leo')])
    expect(links(booking(moved([['ply_leo', 'told'], ['ply_mia', 'cant', 'off']]), quote(['ply_leo', FREE])))).toEqual([freePage('leo')])
    expect(links(booking(moved([['ply_leo', 'yes'], ['ply_mia', 'told', 'cancelled']]), quote(['ply_leo'])))).toEqual([])
  })
  it('asks the ordinary question for a child the other parent booked', () => {
    expect(links(booking(moved([['ply_leo', 'told']]), quote(['ply_leo', FREE], ['ply_mia', FREE])))).toEqual([])
  })
  it('is the same for an adult', () => {
    expect(links(booking(moved([['ply_maya', 'told']]), quote(['ply_maya', FREE, true])))).toEqual([freePage('maya')])
    expect(links(booking(moved([['ply_maya', 'yes']]), quote(['ply_maya', RULE, true])))).toEqual([])
    expect(text(booking(moved([['ply_maya', 'yes']]), quote(['ply_maya', RULE, true]), true))).toMatch(/Cancel your spot in Junior Development/)
  })
  it('stays the ordinary question while a request is open, when everybody accepted, and without a move', () => {
    for (const card of [null, moved([['ply_lily', 'pending']], { state: 'open', appliedBy: null }), moved([['ply_lily', 'yes']], { appliedBy: 'answers' }), moved([['ply_lily', 'seen']], { askedBy: 'player', appliedBy: 'answers' })]) {
      expect(links(booking(card, quote(['ply_lily'])))).toEqual([])
      expect(booking(card, quote(['ply_lily']))).toMatch(/<button[^>]*>Cancel<\/button>/)
    }
  })
})

describe('the page itself', () => {
  const FREE_LINE = 'Alex moved this, so cancelling is free until it starts. $35 is sent back by Venmo.'
  it('stays as it was for whoever has not answered, before and after OK', async () => {
    for (const answer of ['told', 'seen'] as const) {
      const page = await said(moved([['ply_lily', answer]]), { from: '/b/bkg_lily' })
      expect(page).toContain('Cancel Lily\'s spot in Junior Development (10–14)?')
      expect(page).toContain(FREE_LINE)
      expect(page).toContain('|Cancel spot|Back')
    }
    expect(await said(moved([['ply_leo', 'told'], ['ply_mia', 'told']]), { from: '/b/bkg_leo' })).toBe('Close|Who isn\'t coming?|Leo|Mia|Both|Back')
    expect(await said(moved([['ply_leo', 'told'], ['ply_mia', 'told']]), { player: 'ply_mia' })).toContain('Cancel Mia\'s spot')
  })
  it('leads whoever accepted on to the ordinary question', async () => {
    expect(await said(moved([['ply_lily', 'yes']]), { from: '/b/bkg_lily' })).toBe('on to /b/bkg_lily?ask=cancel#cancel')
    expect(await said(moved([['ply_maya', 'yes']]))).toBe('on to /b/bkg_maya?ask=cancel&from=%2Fmoves%2Fchg_1%2Fanswers#cancel')
    expect(await said(moved([['ply_leo', 'yes'], ['ply_mia', 'no', 'off']]), { from: '/messages/todo' })).toBe('on to /b/bkg_leo?ask=cancel&from=%2Fmessages%2Ftodo#cancel')
    expect(await said(moved([['ply_lily', 'yes']], { appliedBy: 'answers' }), { t: 'tok' })).toBe('on to /b/bkg_lily?ask=cancel&t=tok&from=%2Fmoves%2Fchg_1%2Fanswers#cancel')
  })
  it('never asks about the other child when a link names one who accepted or is off already', async () => {
    const card = moved([['ply_leo', 'yes'], ['ply_mia', 'told']])
    expect(await said(card, { player: 'ply_leo', from: '/messages/todo' })).toBe('on to /b/bkg_leo?ask=cancel&from=%2Fmessages%2Ftodo#cancel')
    expect(await said(card, { player: 'ply_mia', from: '/messages/todo' })).toContain('Cancel Mia\'s spot')
    expect(await said(moved([['ply_leo', 'cant', 'off'], ['ply_mia', 'told']]), { player: 'ply_leo', from: '/messages/todo' })).toBe('on to /b/bkg_leo?from=%2Fmessages%2Ftodo')
  })
  it('lists only the child who is still booked', async () => {
    const page = await said(moved([['ply_leo', 'told'], ['ply_mia', 'told', 'cancelled']]))
    expect(page).toContain('Cancel Leo\'s spot')
    expect(page).not.toContain('Mia')
  })
  it('leads to the booking, which says what happened, once nobody is booked any more', async () => {
    expect(await said(moved([['ply_lily', 'cant', 'off']]), { from: '/messages/todo' })).toBe('on to /b/bkg_lily?from=%2Fmessages%2Ftodo')
    expect(await said(moved([['ply_lily', 'told', 'cancelled']]), { from: '/b/bkg_lily' })).toBe('on to /b/bkg_lily')
  })
  it('leads on when the coach moved it again, and when it has started', async () => {
    expect(await said(moved([['ply_lily', 'told']], {}, true), { from: '/messages/todo' })).toBe('on to /b/bkg_lily?ask=cancel&from=%2Fmessages%2Ftodo#cancel')
    server.now = '2026-12-02T00:45:00.000Z'
    expect(await said(moved([['ply_lily', 'seen']]), { from: '/messages/todo' })).toBe('on to /b/bkg_lily?ask=cancel&from=%2Fmessages%2Ftodo#cancel')
  })
  const campDay = (children: Child[]): MoveCard => {
    const card = moved(children)
    const bookings = card.dates[0]!.bookings.map((one) => ({ ...one, bookingId: null, registrationId: `reg_${one.playerId.slice(4)}`, state: 'cancelled' as const }))
    return { ...card, dates: [{ ...card.dates[0]!, sessionId: null, dayId: 'evd_1', kind: 'camp', title: 'Winter Junior Camp', bookings }] }
  }
  it('keeps the free page for a camp day without an answer, whatever the card says about a sign-up for the whole camp', async () => {
    expect(await said(campDay([['ply_leo', 'told'], ['ply_mia', 'seen']]), { from: '/messages/todo' })).toBe('Close|Who isn\'t coming?|Leo|Mia|Both|Back')
    expect(await said(campDay([['ply_leo', 'told']]), { from: '/messages/todo' })).toContain('Cancel Leo\'s spot in Winter Junior Camp?|Alex moved this')
  })
  it('leads whoever accepted a camp day to the question for that day', async () => {
    expect(await said(campDay([['ply_leo', 'yes']]), { from: '/messages/todo' })).toBe('on to /r/reg_leo?ask=cancel&day=evd_1&from=%2Fmessages%2Ftodo#cancel')
  })
  it('says so and offers a way back when this family has nothing in the move', async () => {
    const result = await opened(moved([]), { from: '/calendar' })
    expect('html' in result && text(result.html)).toBe('Close|This request already ended.|Back')
    expect('html' in result && links(result.html)).toEqual(['Close /calendar', 'Back /calendar'])
  })
})

describe('the address that asks at once', () => {
  const detail = (card: MoveCard, asked: CancelQuote) => ({
    access: 'owner', balanceDueCents: 0, calendarUrl: null, canPayBalance: false, cancelAll: null, cancelConfirm: null, cancelLabel: 'Cancel', cancelQuote: asked, cancelTerms: { rule: 'Free to cancel until Mon 4:30 PM.', summary: null }, cancelled: null,
    change: { state: 'accepted' }, changeMethod: null, claimState: null, coachPhoto: null, confirmAll: null, confirmationTitle: null, focus: null, headline: { title: 'Booked', body: null, tone: 'good' }, hold: null, howToPay: null, invite: null,
    joinCard: null, moveAsk: null, moveRequest: card, order: null, orderStatus: null, paidCents: 0, paidFeeCents: 0, payByCard: null, payFor: null, paymentReview: null, paymentStopped: null, pendingPayment: false, plannedCharge: null, playerName: 'Lily Shah',
    prepaidLessonsLeft: 0, priceText: null, refundDirect: null, refundSent: null, refundedCents: 0, rescheduledBy: null, rescheduledFrom: null, seriesWaiting: null, shareText: null, suggestedMethod: null, summaryText: null, tags: null, waitPlace: null,
    booking: { id: 'bkg_lily', status: 'confirmed', paymentStatus: 'paid_external', payMethod: 'venmo', priceCents: 3500, playerId: 'ply_lily', playerName: 'Lily Shah', offerExpiresAt: null, packagePurchaseId: null, cancelReasonKey: null, cancelNote: null },
    session: { id: 'ses_1', kind: 'group', status: 'scheduled', title: 'Junior Development (10–14)', startsAt: new Date(NEW.startsAt), endsAt: new Date(NEW.endsAt), timezone: ZONE, providerName: 'Alex Rivera', providerSlug: 'alex', providerId: 'prv_1', providerUserId: 'usr_1',
      locationName: NEW.place, locationAddress: null, locationNote: null, courtStatus: 'unknown', courtConfirmation: null, description: null, note: null, levelSystem: null, levelMin: null, levelMax: null, offeringId: 'off_1' },
  })
  async function page(query: Record<string, string>) {
    server.detail = detail(moved([['ply_lily', 'yes']]), quote(['ply_lily']))
    const element = await BookingPage({ params: Promise.resolve({ id: 'bkg_lily' }), searchParams: Promise.resolve(query) }) as ReactElement<object>
    return text(renderToStaticMarkup(await (element.type as (props: object) => Promise<ReactElement>)(element.props)))
  }
  it('opens the ordinary question on the booking', async () => {
    expect(await page({ ask: 'cancel' })).toContain('Cancel Lily\'s spot in Junior Development (10–14)?')
    expect(booking(moved([['ply_lily', 'yes']]), quote(['ply_lily']), true)).toContain('id="cancel"')
    const plain = await page({})
    expect(plain).not.toContain('Cancel Lily\'s spot')
    expect(plain).toContain('Can\'t make it?')
  })
  it('opens the question for the day on a sign-up, only while that day can be cancelled', () => {
    const day = { id: 'evd_1', startsAt: '2026-12-28T17:00:00.000Z', endsAt: '2026-12-28T20:00:00.000Z', status: 'scheduled', canCancel: true }
    const list = (over: object, status = 'confirmed', asking = 'evd_1') => text(renderToStaticMarkup(createElement(DayCancelList, { days: [{ ...day, ...over }], eventTitle: 'Junior Camp', timeZone: ZONE, coachFirst: 'Alex', token: null, status, asking })))
    expect(list({})).toContain('Loading cancellation…')
    expect(renderToStaticMarkup(createElement(DayCancelList, { days: [day], eventTitle: 'Junior Camp', timeZone: ZONE, coachFirst: 'Alex', token: null, status: 'confirmed', asking: 'evd_1' }))).toContain('id="cancel"')
    for (const closed of [list({}, 'confirmed', ''), list({}, 'confirmed', 'evd_2'), list({ canCancel: false }), list({ status: 'cancelled' }), list({}, 'cancelled')]) expect(closed).not.toContain('Loading cancellation…')
  })
})
