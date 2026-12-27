import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement } from 'react'
import { JoinCardView } from '@/components/join-card'
import { joinFirstName, joinOf, joinPayerName, performJoinAcceptOverLimit, performJoinButton, type JoinCard } from '@/lib/join-card'
import { ApiError } from '@/lib/api'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }) }))

const TZ = 'America/Los_Angeles'

const example = (over: Record<string, unknown> = {}): JoinCard => ({
  requestId: 'bkg_maya_nov30',
  version: 'v_r1',
  requestedAt: '2026-11-30T23:10:00.000Z',
  state: 'open',
  player: { playerId: 'ply_maya', name: 'Maya Chen', level: 'NTRP 3.5', levelNote: 'below this group’s range', photoUrl: null, payerName: null, payerIsOther: false },
  coachName: 'Alex Rivera',
  askedBy: null,
  levelNeeds: null,
  klass: {
    sessionId: 'ses_nov30', title: 'Adult Advanced Group', startsAt: '2026-12-01T03:00:00.000Z', endsAt: '2026-12-01T04:30:00.000Z',
    place: 'Fremont Tennis Center', priceCents: 4500, spotsLeft: 1, capacity: 8, booked: 7, offeredHeld: 0,
  },
  position: null,
  waitingCount: 0,
  changedNote: null,
  changes: [],
  hasChanges: false,
  acceptAllowed: true,
  overLimitWouldMake: null,
  allowed: ['accept', 'add_to_waitlist', 'decline'],
  endReason: null,
  ...over,
} as JoinCard)

const view = (card: JoinCard, isCoach: boolean, from?: string) =>
  renderToStaticMarkup(createElement(JoinCardView, { card, isCoach, timeZone: TZ, ...(from ? { from } : {}) }))

describe('joinOf', () => {
  it('keeps the times when the client has made dates of them', () => {
    const plain = example()
    const sent = { ...plain, requestedAt: new Date(plain.requestedAt), klass: { ...plain.klass, startsAt: new Date(plain.klass.startsAt), endsAt: new Date(plain.klass.endsAt) } }
    const read = joinOf(sent)
    expect(read).toEqual(plain)
    expect(view({ ...read!, state: 'accepted', allowed: [] }, true)).toContain('Mon, Nov 30')
  })

  it('reads the format v3.2 example', () => {
    expect(joinOf(example()))?.toMatchObject({ requestId: 'bkg_maya_nov30', version: 'v_r1', state: 'open' })
  })

  it('fails closed on anything unexpected', () => {
    expect(joinOf(null)).toBeNull()
    expect(joinOf({ ...example(), version: '' })).toBeNull()
    expect(joinOf({ ...example(), state: 'invited' })).toBeNull()
    expect(joinOf({ ...example(), player: null })).toBeNull()
    expect(joinOf({ ...example(), klass: { title: 'x' } })).toBeNull()
    expect(joinOf({ ...example(), allowed: 'accept' })).toMatchObject({ allowed: [] })
  })
  it('names the payer when the server sends one', () => {
    const kid = joinOf({ ...example(), player: { ...example().player, name: 'Leo Kim', payerName: 'Dave', payerIsOther: true } })
    expect(kid?.player.payerName).toBe('Dave')
    expect(joinPayerName(kid!.player)).toBe('Dave')
    expect(joinPayerName(example().player)).toBe('Maya Chen')
    const family = joinOf({ ...example(), player: { ...example().player, payerName: null } })
    expect(joinPayerName(family!.player)).toBe('Maya Chen')
  })

  it('takes the first name', () => {
    expect(joinFirstName('Maya Chen')).toBe('Maya')
  })
})

describe('performJoinButton', () => {
  it('posts the key with the seen version', async () => {
    const calls: { key: string; body: unknown }[] = []
    const card = example()
    const out = await performJoinButton('add_to_waitlist', card, async (key, body) => {
      calls.push({ key, body })
      return { ...card, state: 'waitlisted', position: 1, allowed: [] }
    })
    expect(calls).toEqual([{ key: 'add_to_waitlist', body: { version: 'v_r1' } }])
    expect(out).toMatchObject({ status: 'updated' })
  })

  it('a full class answers overLimit, and the retry allows over the limit', async () => {
    const card = example()
    const full = new ApiError('This class is full.', 409, 'conflict', { reason: 'class_full' })
    const out = await performJoinButton('accept', card, async () => { throw full })
    expect(out).toEqual({ status: 'overLimit' })
    const calls: unknown[] = []
    const next = await performJoinAcceptOverLimit(card, async (key, body) => {
      calls.push([key, body])
      return { ...card, state: 'accepted', allowed: [] }
    })
    expect(calls).toEqual([['accept', { version: 'v_r1', allowOverLimit: true }]])
    expect(next.state).toBe('accepted')
  })

  it('other failures throw to the toast path', async () => {
    await expect(performJoinButton('decline', example(), async () => { throw new Error('offline') })).rejects.toThrow('offline')
  })
})

describe('the coach card', () => {
  it('names the class, level, place, price and spots with decline below', () => {
    const m = view(example(), true)
    expect(m).toContain('Maya asks to join')
    expect(m).toContain('Adult Advanced Group')
    expect(m).toContain('Mon, Nov 30 · 7–8:30 PM')
    expect(m).toContain('NTRP 3.5 · below this group’s range')
    expect(m).toContain('Fremont Tennis Center')
    expect(m).toContain('$45')
    expect(m).toContain('1 of 8 spots left.')
    expect(m).not.toContain('Maya Chen')
    expect(m).not.toContain('DATE · TIME')
    expect(m).not.toContain('LOCATION')
    expect(m).not.toContain('PRICE')
    expect(m).toContain('>Accept<')
    expect(m).toContain('>Add to waitlist<')
    expect(m).toContain('>Decline<')
    expect(m.indexOf('>Accept<')).toBeLessThan(m.indexOf('>Add to waitlist<'))
    expect(m.indexOf('>Add to waitlist<')).toBeLessThan(m.indexOf('>Decline<'))
    expect(m).toContain('w-full')
  })

  it('hides Accept when the server disallows it, and shows only the rest', () => {
    const m = view(example({ acceptAllowed: false, allowed: ['add_to_waitlist', 'decline'] }), true)
    expect(m).not.toContain('>Accept<')
    expect(m).toContain('>Add to waitlist<')
    expect(m).toContain('>Decline<')
  })

  it('shows the changed note with no buttons of its own', () => {
    const m = view(example({ changedNote: 'It now costs $65, not $45.', acceptAllowed: false, allowed: ['add_to_waitlist', 'decline'] }), true)
    expect(m).toContain('It now costs $65, not $45.')
  })

  it('ends with a state line and no buttons', () => {
    const accepted = view(example({ state: 'accepted', allowed: [] }), true)
    expect(accepted).toContain('Accepted · Maya is in and is asked to pay $45.')
    expect(accepted).not.toContain('data-join-actions')
    const waitlisted = view(example({ state: 'waitlisted', position: 1, allowed: [] }), true)
    expect(waitlisted).toContain('Maya is #1 on the waitlist and was told')
    expect(waitlisted).not.toContain('Fremont Tennis Center')
    expect(waitlisted).not.toContain('$45')
    expect(waitlisted).not.toContain('1 of 8 spots left.')
    expect(waitlisted).not.toContain('On the waitlist')
    const declined = view(example({ state: 'declined', allowed: [] }), true)
    expect(declined).toContain('Declined · Maya is told.')
  })
})

describe('the family card', () => {  it('waits for the coach with take back and review', () => {
    const m = view(example({ allowed: ['take_back', 'review'] }), false)
    expect(m).toContain('You asked to join')
    expect(m).toContain('>Take it back<')
    expect(m).toContain('>Review<')
    expect(m).toContain('href="/s/ses_nov30?sheet=1"')
    expect(m).not.toContain('>Accept<')
  })

  it('names the day once with the time range', () => {
    const m = view(example(), false)
    expect(m).toContain('Mon, Nov 30 · 7–8:30 PM')
    expect(m).not.toContain('7:00 PM · 7–8:30 PM')
  })

  it('after take-back the head reads took back, the coach mirrors the chat line', () => {
    const m = view(example({ state: 'withdrawn', allowed: [] }), false)
    expect(m).toContain('You took the request back')
    expect(m).not.toContain('Asked · waiting for Alex')
    expect(m).not.toContain('You took the request back. Nothing was charged.')
    const c = view(example({ state: 'withdrawn', allowed: [] }), true)
    expect(c).toContain('Maya took the request back. Nothing was booked.')
  })

  it('asks again from the session page after a change', () => {
    const m = view(example({ changedNote: 'It now costs $65, not $45.', allowed: ['ask_again', 'review'] }), false)
    expect(m).toContain('It now costs $65, not $45.')
    expect(m).toContain('href="/s/ses_nov30?sheet=1"')
    expect(m).toContain('>Ask again<')
  })

  it('declines with the coach’s first name only', () => {
    const m = view(example({ state: 'declined', allowed: [] }), false)
    expect(m).toContain('Alex declined.')
    expect(m).not.toContain('Alex Rivera declined')
  })

  it('carries the chat and the message back on review links', () => {
    const m = view(example({ allowed: ['take_back', 'review'] }), false, '/messages/cnv_1#msg-m1')
    expect(m).toContain('href="/s/ses_nov30?sheet=1&amp;from=%2Fmessages%2Fcnv_1%23msg-m1"')
  })
})

describe('a changed ask (290)', () => {
  const changed = (over: Record<string, unknown> = {}) => example({
    changedNote: 'Alex changed this after you asked. It now costs $65, not $45. Nothing is booked. Look at it and ask again.',
    hasChanges: true,
    klass: { ...example().klass, priceCents: 6500 },
    changes: [{ field: 'price', old: 4500, new: 6500 }],
    ...over,
  })
  it('reads the changed values and drops unknown fields', () => {
    expect(joinOf({ ...example(), changed: [{ field: 'price', old: 4500, new: 6500 }, { field: 'nope', old: 1 }] }))?.toMatchObject({ changes: [{ field: 'price', old: 4500, new: 6500 }] })
    expect(joinOf(example()))?.toMatchObject({ changes: [] })
  })
  it('crosses the old price above the new one and hides Accept', () => {
    const m = view(changed({ allowed: ['accept', 'add_to_waitlist', 'decline'] }), true)
    expect(m).toContain('Was </span>$45')
    expect(m).toContain('New: </span>$65')
    expect(m).toContain('line-through decoration-[#A3262B] decoration-[1.5px]')
    expect(m).toContain('bg-[#FFF0CC]')
    expect(m).toContain('font-semibold leading-snug text-[#1D2124]">Alex changed this')
    expect(m).not.toContain('>Accept<')
    expect(m).toContain('>Add to waitlist<')
    expect(m).toContain('>Decline<')
  })
  it('keeps the day and crosses only the old start for a same-day move', () => {
    const m = view(example({ changes: [{ field: 'time', old: '2026-12-01T02:00:00.000Z', new: '2026-12-01T03:00:00.000Z' }] }), false)
    expect(m).toContain('Mon, Nov 30 · ')
    expect(m).toContain('Was </span>6 PM')
    expect(m).toContain('New: </span>7–8:30 PM')
  })
  it('crosses the whole old day for another-day move', () => {
    const m = view(example({ changes: [{ field: 'time', old: '2026-11-30T02:00:00.000Z', new: '2026-12-01T03:00:00.000Z' }] }), false)
    expect(m).toContain('Was </span>Sun, Nov 29 · 6 PM')
    expect(m).toContain('New: </span>Mon, Nov 30 · 7–8:30 PM')
  })
  it('crosses the old place above the new one', () => {
    const m = view(example({ klass: { ...example().klass, place: 'Central Park Courts' }, changes: [{ field: 'place', old: 'Fremont Tennis Center', new: 'Central Park Courts' }] }), false)
    expect(m).toContain('Was </span>Fremont Tennis Center')
    expect(m).toContain('New: </span>Central Park Courts')
  })
  it('hides Accept on the note alone, with rows unchanged', () => {
    const m = view(example({ changedNote: 'Changed after Maya asked.', hasChanges: true, allowed: ['accept', 'decline'] }), true)
    expect(m).not.toContain('>Accept<')
    expect(m).toContain('>Decline<')
    expect(m).toContain('Mon, Nov 30 · 7–8:30 PM')
    expect(m).not.toContain('Was </span>')
  })
  it('counts unknown changed fields as changed for Accept-hiding', () => {
    const card = joinOf({ ...example(), changed: [{ field: 'terms', old: 'a', new: 'b' }] })!
    expect(card.changes).toEqual([])
    expect(card.hasChanges).toBe(true)
    const m = view({ ...card, allowed: ['accept', 'decline'] }, true)
    expect(m).not.toContain('>Accept<')
    expect(m).toContain('>Decline<')
    expect(m).not.toContain('Was </span>')
  })
})

describe('the two mounts', () => {
  it('chat renders the card from update.join', () => {
    const source = readFileSync('src/app/(app)/messages/[id]/conversation.tsx', 'utf8')
    expect(source).toContain('const join = joinOf(u.join)')
    expect(source).toContain('<JoinCardView card={join} isCoach={coachView} timeZone={zone} from={`/messages/${threadId}#msg-${m.id}`} onChanged={() => router.refresh()} />')
  })

  it('to do renders the same card from item.join with the viewer side', () => {
    const source = readFileSync('src/components/todo/todo-thread.tsx', 'utf8')
    expect(source).toContain('const join = joinOf(extras.join)')
    expect(source).toContain('<JoinCardView card={join} isCoach={isCoach} timeZone={timeZone} />')
    expect(readFileSync('src/app/(app)/messages/todo/page.tsx', 'utf8')).toContain('isCoach={actor.providerId != null}')
    expect(readFileSync('src/components/todo/todo-detail.tsx', 'utf8')).toContain('const join = joinOf(extras.join)')
  })
})

describe('a request replaced by an invite (285)', () => {
  it('names the invite on both sides, and the asker plus child for a child', () => {
    const asked = { userId: 'usr_maya', name: 'Maya Chen' }
    expect(view(example({ state: 'superseded', allowed: [], endReason: 'invite_sent', askedBy: asked }), true)).toContain('You sent Maya an invite for this class.')
    expect(view(example({ state: 'superseded', allowed: [], endReason: 'invite_sent', askedBy: asked }), false)).toContain('Alex sent you an invite for this class.')
    const kid = view(example({
      state: 'superseded', allowed: [], endReason: 'invite_sent',
      askedBy: { userId: 'usr_priya', name: 'Priya Nair' },
      player: { playerId: 'ply_lily', name: 'Lily Nair', level: null, levelNote: null, photoUrl: null, payerName: 'Priya Nair', payerIsOther: true },
    }), true)
    expect(kid).toContain('You sent Priya an invite for Lily for this class.')
  })

  it('a change still reads replaced on both sides', () => {
    expect(view(example({ state: 'superseded', allowed: [], endReason: 'changed' }), true)).toContain('This request was replaced.')
    expect(view(example({ state: 'superseded', allowed: [], endReason: 'changed' }), false)).toContain('This request was replaced.')
  })
})
