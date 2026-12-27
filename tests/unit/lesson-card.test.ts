import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement } from 'react'
import { LessonCardView } from '@/components/lesson-card'
import { lessonFirstName, lessonOf, performLessonButton } from '@/lib/lesson-card'
import type { LessonCard } from '@/lib/waitlist-types'
import { toItem } from '@/app/(app)/messages/[id]/to-item'
import samples from '../../ios-native/VamoKit/Tests/VamoKitTests/Fixtures/chat.updateCards.json'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), usePathname: () => '/lessons' }))

const TZ = 'America/Los_Angeles'

const example = (over: Record<string, unknown> = {}): LessonCard => ({
  requestId: 'lrq_maya',
  version: 'v_r1',
  requestedAt: '2026-12-24T13:20:00.000Z',
  state: 'open',
  endReason: null,
  answeredBy: null,
  answeredRef: null,
  coach: { providerId: 'pro_sam', name: 'Sam Okafor' },
  askedBy: { userId: 'usr_maya', name: 'Maya Chen' },
  player: { playerId: 'ply_maya', name: 'Maya Chen', level: 'NTRP 3.5', photoUrl: null, forChild: null },
  kind: 'hitting',
  lengthMinutes: 60,
  priceCents: 6000,
  position: null,
  waitingCount: 0,
  invite: null,
  answeredBooking: null,
  allowed: ['pick_time', 'add_to_waitlist', 'decline'],
  ...over,
} as LessonCard)

const view = (card: LessonCard, isCoach: boolean, bare = false) =>
  renderToStaticMarkup(createElement(LessonCardView, { card, isCoach, timeZone: TZ, bare }))

describe('lessonOf', () => {
  it('keeps the times when the client has made dates of them', () => {
    const plain = lessonOf({ ...example(), answeredBooking: { bookingId: 'bkg_one', startsAt: '2026-12-04T01:00:00.000Z', endsAt: '2026-12-04T02:00:00.000Z' } })
    const sent = { ...plain, requestedAt: new Date(plain!.requestedAt), answeredBooking: { bookingId: 'bkg_one', startsAt: new Date('2026-12-04T01:00:00.000Z'), endsAt: new Date('2026-12-04T02:00:00.000Z') } }
    expect(plain!.answeredBooking).not.toBeNull()
    expect(lessonOf(sent)).toEqual(plain)
  })

  it('reads the server shape', () => {
    expect(lessonOf(example()))?.toMatchObject({ requestId: 'lrq_maya', version: 'v_r1', state: 'open', kind: 'hitting' })
  })

  it('keeps every reason the server gives for an end, and nothing else', () => {
    for (const endReason of ['blocked', 'taken_back', 'coach_declined', 'invite_declined', 'invite_expired']) expect(lessonOf({ ...example(), endReason })?.endReason).toBe(endReason)
    for (const endReason of ['declined', 'expired_invite', 'answered', '']) expect(lessonOf({ ...example(), endReason })?.endReason).toBeNull()
  })

  it('fails closed on anything unexpected', () => {
    expect(lessonOf(null)).toBeNull()
    expect(lessonOf({ ...example(), version: '' })).toBeNull()
    expect(lessonOf({ ...example(), state: 'inviting' })).toBeNull()
    expect(lessonOf({ ...example(), kind: 'group' })).toBeNull()
    expect(lessonOf({ ...example(), player: null })).toBeNull()
    expect(lessonOf({ ...example(), coach: null })).toBeNull()
    expect(lessonOf({ ...example(), allowed: 'decline' })).toMatchObject({ allowed: [] })
  })

  it('takes the first name', () => {
    expect(lessonFirstName('Maya Chen')).toBe('Maya')
  })
})

describe('performLessonButton', () => {
  it('posts the key with the seen version', async () => {
    const calls: { key: string; body: unknown }[] = []
    const card = example()
    const out = await performLessonButton('add_to_waitlist', card, async (key, body) => {
      calls.push({ key, body })
      return { ...card, state: 'waitlisted', position: 1, allowed: ['pick_time', 'remove'] }
    })
    expect(calls).toEqual([{ key: 'add_to_waitlist', body: { version: 'v_r1' } }])
    expect(out).toMatchObject({ state: 'waitlisted', position: 1 })
  })

  it('failures throw to the toast path', async () => {
    await expect(performLessonButton('decline', example(), async () => { throw new Error('offline') })).rejects.toThrow('offline')
  })
})

describe('the coach card', () => {
  it('names who asks, the kind and price, with pick, waitlist and decline next to each other', () => {
    const m = view(example(), true)
    expect(m).toContain('Maya asks to hit')
    expect(m).toContain('Maya Chen')
    expect(m).toContain('NTRP 3.5')
    expect(m).toContain('60 min · you pick the time')
    expect(m).toContain('>Pick a time<')
    expect(m).toContain('>Add to waitlist<')
    expect(m).toContain('>Decline<')
    expect(m.indexOf('>Pick a time<')).toBeLessThan(m.indexOf('>Add to waitlist<'))
    expect(m.indexOf('>Add to waitlist<')).toBeLessThan(m.indexOf('>Decline<'))
    expect(m).toContain('href="/offerings/new?for=ply_maya&amp;kind=hitting&amp;request=lrq_maya&amp;from=%2Flessons"')
  })

  it('on the waitlist keeps pick and remove', () => {
    const m = view(example({ state: 'waitlisted', position: 1, allowed: ['pick_time', 'remove'] }), true)
    expect(m).toContain('Maya is #1 on your waitlist and was told. Pick a time when you have one.')
    expect(m).toContain('>Pick a time<')
    expect(m).toContain('>Remove from waitlist<')
    expect(m).not.toContain('>Decline<')
  })

  it('on the waitlist for a child names the parent who was told', () => {
    const m = view(example({ state: 'waitlisted', position: 2, allowed: ['pick_time', 'remove'], askedBy: { userId: 'usr_dave', name: 'Dave Kim' }, player: { playerId: 'ply_noah', name: 'Noah Kim', level: 'UTR 4.5', photoUrl: null, forChild: 'Noah Kim' } }), true)
    expect(m).toContain('Noah is #2 on your waitlist. Dave was told. Pick a time when you have one.')
  })

  it('a taken-back request names the child-free sentence', () => {
    const m = view(example({ state: 'withdrawn', allowed: [] }), true)
    expect(m).toContain('Maya took this request back.')
    expect(m).not.toContain('Nothing was booked.')
  })

  it('a taken-back request for a child names who asked, not the child', () => {
    const m = view(example({ state: 'withdrawn', allowed: [], askedBy: { userId: 'usr_priya', name: 'Priya Nair' }, player: { playerId: 'ply_lily', name: 'Lily Nair', level: '', photoUrl: null, forChild: 'Lily Nair' } }), true)
    expect(m).toContain('Priya took this request back.')
    expect(m).not.toContain('Lily took this request back.')
  })

  it('decline asks first with the waitlist as the way out', () => {
    const source = readFileSync('src/components/lesson-card.tsx', 'utf8')
    expect(source).toContain(`can('add_to_waitlist') ? setDeclining(true) : void run('decline')`)
    expect(source).toContain('role="alertdialog"')
    expect(source).toContain('lesson.declineWaitlist')
  })

  it('bare hides the status sentence but keeps the buttons', () => {
    const m = view(example({ state: 'waitlisted', position: 1, allowed: ['pick_time', 'remove'] }), true, true)
    expect(m).not.toContain('Maya is #1 on your waitlist and was told. Pick a time when you have one.')
    expect(m).toContain('>Pick a time<')
    expect(m).toContain('>Remove from waitlist<')
  })

  it('ends with a state line and no buttons', () => {
    const invited = view(example({ state: 'invited', invite: { bookingId: 'bkg_1', startsAt: '2026-12-26T01:00:00.000Z', endsAt: '2026-12-26T02:00:00.000Z', place: 'Fremont' }, allowed: [] }), true)
    expect(invited).toContain('You sent Maya an invite for')
    expect(invited).not.toContain('data-lesson-actions')
    const declined = view(example({ state: 'declined', allowed: [] }), true)
    expect(declined).toContain('Declined · Maya is told.')
    const removed = view(example({ state: 'removed', allowed: [] }), true)
    expect(removed).toContain('You took Maya off the waitlist.')
  })

  it('keeps a booked card without a price, with the booking time', () => {
    const raw = example({ state: 'booked', priceCents: null, answeredBy: 'booking', answeredRef: 'bkg_one', answeredBooking: { bookingId: 'bkg_one', startsAt: '2026-12-26T01:00:00.000Z', endsAt: '2026-12-26T02:00:00.000Z', timezone: 'America/Los_Angeles' }, allowed: [] })
    const kept = lessonOf(raw)
    expect(kept?.state).toBe('booked')
    expect(kept?.priceCents).toBeNull()
    const m = view(kept!, true)
    expect(m).toContain('Maya is booked for')
    expect(m).toContain('Thu, Dec 25'.replace('Thu, ', ''))
    expect(m).not.toContain('$60')
    expect(m).toContain('href="/b/bkg_one"')
  })
})

describe('the family card', () => {
  it('shares the booking card words with take back only', () => {
    const m = view(example({ allowed: ['take_back'] }), false)
    expect(m).toContain('You asked to hit')
    expect(m).toContain('Waiting for Sam')
    expect(m).toContain('Nothing is booked or charged.')
    expect(m).toContain('>Take it back<')
    expect(m).not.toContain('>Pick a time<')
  })

  it('rows who picks the time while open, the price only once', () => {
    const family = view(example({ allowed: ['take_back'] }), false)
    expect(family).toContain('60 min · Sam picks the time')
    expect(family.match(/\$60/g)?.length).toBe(1)
    const coach = view(example(), true)
    expect(coach).toContain('60 min · you pick the time')
    expect(coach.match(/\$60/g)?.length).toBe(1)
  })

  it('waitlisted shares the position line', () => {
    const m = view(example({ state: 'waitlisted', position: 2, allowed: ['take_back'] }), false)
    expect(m).toContain('You’re #2 on Sam’s waitlist')
  })

  it('never shows Waiting for beside an answer', () => {
    const invited = view(example({ state: 'invited', invite: { bookingId: 'bkg_1', startsAt: '2026-12-16T00:00:00.000Z', endsAt: '2026-12-16T01:00:00.000Z', place: 'Fremont' }, allowed: [] }), false)
    expect(invited).toContain('Sam sent you an invite for')
    expect(invited).not.toContain('Waiting for')
    const declined = view(example({ state: 'declined', allowed: [] }), false)
    expect(declined).toContain('Sam declined')
    expect(declined).not.toContain('Waiting for')
    const back = view(example({ state: 'withdrawn', allowed: [] }), false)
    expect(back).not.toContain('Waiting for')
    const openBare = renderToStaticMarkup(createElement(LessonCardView, { card: example({ allowed: ['take_back'] }), isCoach: false, timeZone: TZ, bare: true }))
    expect(openBare).toContain('>Take it back<')
    expect(openBare).not.toContain('Waiting for')
  })
})

describe('the two mounts', () => {
  it('chat renders the card from update.lessonRequest', () => {
    const source = readFileSync('src/app/(app)/messages/[id]/conversation.tsx', 'utf8')
    expect(source).toContain('lessonOf(u.lessonRequest)')
    expect(source).toContain('<LessonCardView card={lessonRequest} isCoach={coachView} timeZone={zone} bare={coachView && lessonRequest.state === \'open\'} fromPath={fromChatFor(m.id)} onChanged={() => router.refresh()} />')
  })

  it('the server’s own answer reaches the chat’s card, on both sides (291)', () => {
    for (const side of ['coach', 'family'] as const) {
      const item = toItem({ id: 'msg_1', kind: 'system', senderName: '', senderPhotoUrl: null, body: 'Maya asked for a private lesson.', createdAt: '2026-12-01T18:00:00Z', mine: false, fromCoach: false, senderShownAs: null, senderProfile: null, update: samples.lessonRequest[side] as never })
      expect(lessonOf(item.update?.lessonRequest)?.requestId, side).toBe('lrq_1')
    }
  })

  it('to do renders the same card from item.lessonRequest with the viewer side', () => {
    const source = readFileSync('src/components/todo/todo-thread.tsx', 'utf8')
    expect(source).toContain('const lessonRequest = lessonOf(extras.lessonRequest)')
    expect(source).toContain('<LessonCardView card={lessonRequest} isCoach={isCoach} timeZone={timeZone} />')
    expect(readFileSync('src/components/todo/todo-detail.tsx', 'utf8')).toContain('const lessonRequest = lessonOf(extras.lessonRequest)')
  })

  it('lays pick and waitlist side by side with decline and remove each on their own row', () => {
    const open = view(example(), true)
    expect(open).toContain('flex gap-2 flex-wrap')
    expect(open).toContain('flex-1 whitespace-nowrap')
    expect(open).toMatch(/basis-full[^>]*>Decline</)
    const waitlisted = view(example({ state: 'waitlisted', allowed: ['pick_time', 'remove'] }), true)
    expect(waitlisted).toMatch(/basis-full[^>]*>Remove from waitlist</)
  })
})
