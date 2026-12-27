import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { EVENT_CARD_COLORS, EVENT_KIND_ICONS, EventColorCard, EventPeopleCard, clashOf, lengthText } from '@/components/event-cards'
import { startText } from '@/lib/move-format'

vi.mock('next/link', () => ({
  default: ({ children, href }: { children: ReactNode; href: string }) => createElement('a', { href }, children),
}))

describe('shared event cards', () => {
  it('paints each kind from the note', () => {
    expect(EVENT_CARD_COLORS.private).toEqual({ bg: '#E7F0FB', dark: '#1F5FA8' })
    expect(EVENT_CARD_COLORS.group).toEqual({ bg: '#F0EAFA', dark: '#6B3FA0' })
    expect(EVENT_CARD_COLORS.hitting).toEqual({ bg: '#FBF1DA', dark: '#8A5A00' })
    expect(EVENT_CARD_COLORS.camp).toEqual({ bg: '#DFF3F2', dark: '#0B6E73' })
    expect(EVENT_CARD_COLORS.tournament).toEqual({ bg: '#F7E8F6', dark: '#93348F' })
    expect(Object.keys(EVENT_KIND_ICONS).sort()).toEqual(['camp', 'group', 'hitting', 'private', 'semi_private', 'tournament'])
  })
  it('writes the length as min or whole hours', () => {
    expect(lengthText('2026-12-05T22:00:00.000Z', '2026-12-05T23:00:00.000Z')).toBe('60 min')
    expect(lengthText('2026-12-05T22:00:00.000Z', '2026-12-05T23:30:00.000Z')).toBe('90 min')
    expect(lengthText('2026-12-23T17:00:00.000Z', '2026-12-23T23:00:00.000Z')).toBe('6 hr')
    expect(startText('2026-12-05T16:30:00.000Z', 'America/Los_Angeles')).toBe('8:30 AM')
  })
  it('lays the cards out from the note', () => {
    const cards = readFileSync('src/components/event-cards.tsx', 'utf8')
    expect(cards).toContain('rotate(32deg)')
    expect(cards).toContain('opacity: 0.085')
    expect(cards).toContain('rounded-[20px]')
    expect(cards).toContain('rounded-[15px]')
    expect(cards).toContain('max-w-[58%]')
    expect(cards).toContain('#E6F5EB')
    expect(cards).toContain("place.trim() !== '' || placeLines.length > 0")
    expect(cards).toContain('1px dashed #AA7722')
    expect(cards).toContain('startOnly ? startText(startsAt, timeZone)')
    expect(cards).toContain('{!startOnly && <span')
    const page = readFileSync('src/app/(public)/b/[id]/booking-details.tsx', 'utf8')
    expect(page).toContain('max-w-[730px]')
    expect(page).toContain('<EventColorCard')
    expect(page).toContain('<EventPeopleCard')
    expect(page).toContain('Cancelled. Everyone involved was told.')
    expect(page).toContain('<MoveReasonIcon')
    expect(page).toContain('booking.cancelNote')
  })
})

describe('card refinements', () => {
  it('keeps the time dark, thin court lines, and a top map arrow', () => {
    const cards = readFileSync('src/components/event-cards.tsx', 'utf8')
    expect(cards).toContain("strokeWidth=\"2\"")
    expect(cards).toContain("color: '#1F2937'")
    expect(cards).toContain('items-start justify-between')
    expect(cards).toContain('ArrowUpRight')
    expect(cards).toContain('ChevronRight')
    expect(cards).toContain('#E6F5EB')
    expect(cards).toContain("place.trim() !== '' || placeLines.length > 0")
  })
  it('hides the checking banner once paid and allows a backless pane', () => {
    const page = readFileSync('src/app/(public)/b/[id]/booking-details.tsx', 'utf8')
    expect(page).toContain('paidAlready')
    expect(page).toContain('{back && <BackLink')
    expect(page).toContain("back: { href: string; label: string } | null")
    expect(page).toContain("claimLabel ? { text: claimLabel, tone: 'unpaid' }")
    expect(page).toContain("booking.status === 'invited' ||")
    expect(page).toContain("detail.booking.status === 'offered'")
    expect(page).toContain("detail.booking.status === 'waitlisted'")
    expect(page).toContain('hasWaitPlace={waitPlace !== null}')
    expect(page).toContain('{detail.refundDirect && !cancelled && <p')
    expect(page).toContain('{detail.refundSent && !cancelled && <p')
    expect(page).toContain('moveCancelMiddle(moveRequest.dates[0])')
    expect(page).toContain('!cancelled && (moveRequest')
    expect(page).toContain('directSendsLine(')
    expect(page).toContain('sentCents: detail.refundSent?.amountCents')
    expect(page).toContain('booking.packagePurchaseId !== null')
    expect(page).toContain('RETURN_COPY.cancelled')
    expect(page).toContain('!payEntryShown')
    expect(page).not.toContain('HOLD_COPY.notHeld')
    expect(page).toContain('kidNames.length < 2')
  })
})

describe('button row (§5)', () => {
  it('orders the row per state with the §5 styles', () => {
    const actions = readFileSync('src/app/(public)/b/[id]/booking-actions.tsx', 'utf8')
    expect(actions).toContain('ThreadButton')
    expect(actions).toContain('grid-cols-2')
    expect(actions).toContain("status === 'invited'")
    expect(actions).toContain('IPaidScrollButton')
    expect(actions).toContain("status === 'confirmed' && past")
    expect(actions).not.toContain('Can’t make it</Button>')
    expect(actions).toContain('moveWaiting')
    expect(actions).toContain("{status === 'offered' && message}")
    expect(actions).toContain("const needsPayment = status === 'held' || status === 'invited'")
    expect(actions).toContain("status === 'requested' && !hasWaitPlace")
    expect(actions).toContain('payRow && !reported && !chargeLater && hasPayTarget && payAmount')
    expect(actions).toContain('payRow && !reported && !chargeLater && hasPayTarget && <IPaidScrollButton')
    expect(actions).toContain('TODO_LIST_COPY.declineInvite')
    expect(actions).toContain('InviteDeclineQuestion')
    expect(actions).toContain('inviteWhen(sessionStartsAt, sessionEndsAt, sessionTimezone)')
    expect(actions).toContain("(status === 'offered' || status === 'declined' || status === 'withdrawn') && !hasJoinPanel && showViewClass && (")
    expect(actions).toContain('View class</Link>')
    expect(actions).toContain("(status === 'declined' || status === 'withdrawn') && !hasJoinPanel && message}")
    expect(actions).toContain("status === 'requested' && !hasWaitPlace && !hasJoinPanel")
    const sess = readFileSync('src/app/(app)/sessions/[id]/session-body.tsx', 'utf8')
    expect(sess).toContain('<EventColorCard kind={session.kind}')
    expect(sess).toContain('<EventPeopleCard rows={whiteRows} priceText={whitePrice} pill={pill} />')
    expect(sess).toContain("OFFERING_FACT_COPY.perPlayer.replace('{price}', formatMoney(session.priceCents))")
    expect(sess).toContain('cancelled this {goneNoun}.')
    expect(sess).toContain('Record it in Money when you send it.')
    expect(readFileSync('src/app/(public)/b/[id]/booking-details.tsx', 'utf8')).toContain("booking.paymentStatus === 'failed' && h.tone === 'bad'")
    expect(actions).toContain('{payByCard && !failed && !chargeLater && <PayByCardButton')
    expect(readFileSync('src/app/(public)/b/[id]/booking-details.tsx', 'utf8')).toContain("waitPlace?.state === 'ended' && waitPlace.endReason === 'expired'")
    expect(readFileSync('src/app/(public)/b/[id]/booking-details.tsx', 'utf8')).toContain('hasPayTarget={!notBookedYet && (detail.payByCard != null || detail.howToPay != null)}')
    expect(actions).toContain('Pay {formatMoney(payAmount)}')
    const buttons = readFileSync('src/app/(public)/b/[id]/booking-buttons.tsx', 'utf8')
    expect(buttons).toContain('#406B59')
    expect(buttons).toContain('#F1F6F3')
    expect(buttons).toContain('#4F7463')
    expect(buttons).toContain('h-[46px]')
  })
  it('hides the menu when past and anchors the pay block', () => {
    const page = readFileSync('src/app/(public)/b/[id]/booking-details.tsx', 'utf8')
    expect(page).toContain('id="pay"')
    expect(page).toContain('past={past}')
    expect(page).toContain('No notes recorded.')
    expect(page).toContain('Completed.')
    expect(page).toContain("!cancelled && !moveAsk && acceptedFirst && detail.change.state === 'accepted'")
    const box = readFileSync('src/app/(public)/b/[id]/move-request.tsx', 'utf8')
    expect(box).toContain('answeredLine(card)')
    expect(box).toContain('#F3F8F5')
    expect(box).toContain('#C9DBD1')
    expect(box).toContain('#1D2124')
    expect(box).toContain('p-[14px_16px]')
    expect(box).toContain('ownRequestKeptLine(coachFirst, oldAt)')
    const menu = readFileSync('src/app/(public)/b/[id]/cant-make-it.tsx', 'utf8')
    expect(menu).not.toContain('{ask}')
    expect(menu).toContain('openRequest && cancelsOnTheMove ? (')
    expect(menu).toContain('/cant-make-it?from=')
    expect(page).toContain('ownAcceptedLine(')
    expect(page).toContain('coachMovedFromLine(')
    expect(page).toContain('MoveReasonLine reason={moveRequest.reason}')
    expect(page).toContain('youPlayerId={isSelf ? booking.playerId : null}')
  })
})

describe('removed card (open bill)', () => {
  it('treats a due booking without a planned charge as an open bill', () => {
    const details = readFileSync('src/app/(public)/b/[id]/booking-details.tsx', 'utf8')
    expect(details).toContain("const chargeLater = booking.status === 'confirmed' && plannedCharge != null")
    expect(details).not.toContain("booking.cardTiming === 'day_before'")
  })
})

describe('stopped payment (case 10)', () => {
  it('shows What changed above the held-spot notice', () => {
    const details = readFileSync('src/app/(public)/b/[id]/booking-details.tsx', 'utf8')
    expect(details).toContain('const stopped = detailStopped(detail)')
    expect(details).toContain('{back && <BackLink href={back.href} label={back.label} />}\n      {stopped && <StoppedBox stopped={stopped} />}')
    expect(details).not.toContain("cardFirst={booking.paymentStatus === 'failed'} stopped={stopped}")
  })
  it('shows What changed on top of the camp page, once', () => {
    const camp = readFileSync('src/app/(app)/r/[id]/page.tsx', 'utf8')
    expect(camp).toContain('{stopped && <StoppedBox stopped={stopped} />}')
    expect(camp.indexOf('{stopped && <StoppedBox stopped={stopped} />}')).toBeLessThan(camp.indexOf('{paid && r.status'))
    expect(camp.match(/<StoppedBox stopped=\{stopped\} \/>/g)).toHaveLength(1)
    expect(camp).not.toContain('playersText={d.order?.playersText ?? null} stopped={stopped}')
  })
  it('hides Confirming while stopped, shows it while waiting', () => {
    const details = readFileSync('src/app/(public)/b/[id]/booking-details.tsx', 'utf8')
    expect(details).toContain("{paid && !stopped && booking.status !== 'confirmed' && h.tone === 'wait' && (")
  })
})

describe('cancelled camp day rows', () => {
  const TZ = 'America/Los_Angeles'
  const day = (id: string, start: string, status = 'scheduled') => ({ id, startsAt: start, status })
  it('lists the days that are on, bill rule', async () => {
    const { dayList, signUpDaysLabel } = await import('@/lib/format')
    expect(dayList(['2026-12-28T17:00:00.000Z'], TZ)).toBe('Dec 28')
    expect(dayList(['2026-12-28T17:00:00.000Z', '2026-12-30T17:00:00.000Z'], TZ)).toBe('Dec 28 and Dec 30')
    expect(dayList(['2026-12-21T17:00:00.000Z', '2026-12-22T17:00:00.000Z', '2026-12-23T17:00:00.000Z'], TZ)).toBe('Dec 21–23')
    expect(dayList(['2026-12-21T17:00:00.000Z', '2026-12-23T17:00:00.000Z', '2026-12-24T17:00:00.000Z'], TZ)).toBe('Dec 21, Dec 23 and Dec 24')
    const days = [day('d1', '2026-12-28T17:00:00.000Z'), day('d2', '2026-12-29T17:00:00.000Z', 'cancelled'), day('d3', '2026-12-30T17:00:00.000Z')]
    expect(signUpDaysLabel(['d1', 'd3'], days, 'All three days', TZ)).toBe('Dec 28 and Dec 30')
    expect(signUpDaysLabel(['d1', 'd2', 'd3'], [day('d1', '2026-12-28T17:00:00.000Z'), day('d2', '2026-12-29T17:00:00.000Z'), day('d3', '2026-12-30T17:00:00.000Z')], 'All three days', TZ)).toBe('All three days')
    expect(signUpDaysLabel([], days, 'All three days', TZ)).toBe('All three days')
    const moved = [day('d1', '2026-12-28T17:00:00.000Z'), { ...day('d3', '2026-12-30T17:00:00.000Z'), movedFrom: { startsAt: '2026-12-29T17:00:00.000Z' } }]
    expect(signUpDaysLabel(['d1', 'd3'], moved, 'All three days', TZ)).toBe('Dec 28 and Dec 30')
  })
})
describe('clash sentence under the place', () => {
  const CLASH = 'Clashes with your Winter Camp, 11 AM–12:30 PM'
  const card = (over: Record<string, unknown> = {}) => renderToStaticMarkup(createElement(EventColorCard as never, {
    kind: 'private', startsAt: '2026-12-05T19:00:00.000Z', endsAt: '2026-12-05T20:00:00.000Z', timeZone: 'America/Los_Angeles',
    title: 'Solo Hour', place: 'Fremont Tennis Center', ...over,
  }))

  it('shows a lesson’s clash under its place, in red', () => {
    const out = card({ clash: CLASH })
    expect(out).toContain(CLASH)
    expect(out).toContain('text-emerald-pearl-alert-red')
    expect(out.indexOf('Fremont Tennis Center')).toBeLessThan(out.indexOf(CLASH))
    const body = readFileSync('src/app/(app)/sessions/[id]/session-body.tsx', 'utf8')
    expect(body).toContain('clash={clashOf(session)}')
  })

  it('shows a camp day’s clash from its session page', () => {
    const out = card({ kind: 'camp', clash: 'Clashes with your Solo Hour, 11 AM–12 PM' })
    expect(out).toContain('Clashes with your Solo Hour, 11 AM–12 PM')
    const day = readFileSync('src/app/(app)/events/[id]/days/[dayId]/page.tsx', 'utf8')
    expect(day).toContain('ask(getCoachSession, { path: { sessionId: dayId } })')
    expect(day).toContain('{clash && <p className="text-sm font-semibold text-emerald-pearl-alert-red">{clash}</p>}')
  })

  it('shows nothing without the field', () => {
    expect(card()).not.toContain('text-emerald-pearl-alert-red')
    expect(clashOf(null)).toBeNull()
    expect(clashOf({})).toBeNull()
    expect(clashOf({ clash: null })).toBeNull()
    expect(clashOf({ clash: '' })).toBeNull()
    expect(clashOf({ clash: CLASH })).toBe(CLASH)

  })
})

describe('three children in one class', () => {
  it('are all named, with a comma', () => {
    const people = (...names: string[]) => renderToStaticMarkup(createElement(EventPeopleCard, { rows: [{ label: 'Players', names: names.map((name) => ({ name, photoUrl: null })) }], priceText: null }))
    expect(people('Noah', 'Leo', 'Mia')).toContain('>Noah, Leo and Mia<')
    expect(people('Noah', 'Leo')).toContain('>Noah and Leo<')
    expect(people('Noah')).toContain('>Noah<')
  })
})
