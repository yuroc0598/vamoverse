import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { TodoItem as Item, TodoThread as Thread } from '@/api/types.gen'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const { TodoThreadView, TodoRow, TodoLine, cardZoneOf, todoLineLabel } = await import('@/components/todo/todo-thread')
const { TodoDetail } = await import('@/components/todo/todo-detail')
const { TodoPin } = await import('@/components/todo/todo-pin')
const { performTodoAction, sentMethodsOf, sentPresetOf } = await import('@/components/todo/todo-actions')

const TZ = 'America/Los_Angeles'

const item = (id: string, over: Partial<Item> = {}): Item => ({
  id, kind: 'invite', title: `Title ${id}`, context: `Context ${id}`, detail: `Detail ${id}`, at: new Date('2026-12-01T18:00:00.000Z'), state: 'open', outcome: null, completedAt: null,
  pending: null, manual: false, path: `/b/${id}`,
  actions: [
    { key: 'accept', label: 'Accept', style: 'primary', command: null, input: null, request: null, path: `/b/${id}`, confirm: null },
    { key: 'decline', label: 'Decline', style: 'secondary', command: 'bookings.declineInvite', input: { bookingId: id }, request: { method: 'POST', path: `/v1/bookings/${id}/decline-invite`, body: {} }, path: null, confirm: { text: 'Decline this invite?', confirmLabel: 'Decline' } },
  ], ...over,
} as Item)
const doneItem = (id: string): Item => item(id, { state: 'done', outcome: `Outcome ${id}`, completedAt: new Date('2026-12-02T18:00:00.000Z'), actions: [] })
const thread = (open: Item[], done: Item[]): Thread => ({ count: open.length, pinned: { title: 'To do', count: open.length, preview: open.at(-1)?.title ?? 'No tasks yet', at: null }, open, done, history: { days: 30, limit: 50 } })
const html = (t: Thread) => renderToStaticMarkup(createElement(TodoThreadView, { thread: t, timeZone: TZ, now: new Date('2026-12-24T16:00:00.000Z') }))

describe('the Web To do thread rows', () => {
  it('renders open items in the order given with title, context and time, a static 22pt circle, at most two buttons, and the count', () => {
    const m = html(thread([item('a'), item('b')], []))
    expect(m.indexOf('Title a')).toBeLessThan(m.indexOf('Title b'))
    expect(m).toContain('Context a')
    expect(m).toContain('<time dateTime="2026-12-01T18:00:00.000Z"')
    expect(m).toContain('h-[22px] w-[22px]')
    expect(m).toContain('border-2 border-emerald-pearl-jade-mint')
    expect(m).toContain('aria-label="Completes when its action is finished"')
    expect(m).toContain('<span aria-live="polite">2</span> Open')
    expect((m.match(/data-todo-action=/g) ?? []).length).toBe(4)
    expect(m).toContain('data-todo-action="accept"')
    expect(m).not.toContain('<button type="button" aria-label="Mark done')
  })

  it('reads the type chip from the item kind with a separate timestamp above the title', () => {
    const m = html(thread([item('a', { kind: 'pay' })], []))
    expect(m).toContain('data-todo-kind="pay"')
    expect(m).toContain('>Payment</span>')
    expect(m.indexOf('>Payment</span>')).toBeLessThan(m.indexOf('Title a'))
    expect(m).toContain('<time dateTime="2026-12-01T18:00:00.000Z"')
  })

  it('has no leading avatar or image, subtitle, filter, search, composer or View button', () => {
    const m = html(thread([item('a')], [doneItem('z')]))
    expect(m).not.toMatch(/<img|<svg[^>]*avatar|role="tablist"|aria-pressed|type="search"|<textarea|<input|>View<|Filter/)
  })

  it('shows Done collapsed by default with the count, and the history items inside a hidden list with the outcome and a filled Done circle and no buttons', () => {
    const m = html(thread([item('a')], [doneItem('z'), doneItem('y')]))
    expect(m).toContain('aria-expanded="false"')
    expect(m).toContain('>Done (2)</span>')
    expect(m).toMatch(/<div id="todo-done-list" hidden="">/)
    expect(m).toContain('Outcome z')
    expect(m).toContain('aria-label="Done"')
    const doneSection = m.slice(m.indexOf('id="todo-done-list"'))
    expect(doneSection).not.toContain('data-todo-action')
    expect(doneSection).toContain('data-state="done"')
  })

  it('shows the pending reminder line in place of the context, and the empty states', () => {
    const pendingRow = renderToStaticMarkup(createElement('ol', null, createElement(TodoRow, { item: item('p', { pending: 'Reminder sent to Dave · still waiting' }), timeZone: TZ, now: new Date('2026-12-24T16:00:00.000Z') })))
    expect(pendingRow).toContain('Reminder sent to Dave · still waiting')
    expect(pendingRow).not.toContain('Context p')
    const longRow = renderToStaticMarkup(createElement('ol', null, createElement(TodoRow, { item: item('q', { state: 'done', title: 'Pay for Noah’s Junior Development (10–14)', outcome: 'Paid', completedAt: new Date('2026-12-02T18:00:00.000Z'), actions: [] }), timeZone: TZ, now: new Date('2026-12-24T16:00:00.000Z') })))
    expect(longRow).toContain('flex min-w-0 items-start')
    expect(longRow).toContain('truncate')
    const empty = html(thread([], []))
    expect(empty).toContain('You’re all caught up.')
    expect(empty).not.toContain('No completed items yet.')
    expect(empty).not.toContain('>Done (0)</span>')
  })

  it('links every row to its details screen under Chat and keeps the thread under /messages', () => {
    const m = html(thread([item('inv:1')], []))
    expect(m).toContain('href="/messages/todo/inv%3A1"')
  })
})

describe('grouped lines with a day leaf (271, 303)', () => {
  const change = {
    changeId: 'chg_1', version: 'v_a1', kind: 'class', askedBy: 'coach', askedByName: 'Alex Rivera',
    state: 'open', appliedBy: null, endReason: null, endedBy: null, replacedBy: null,
    reason: { key: 'court_availability', label: 'Court availability' }, note: 'Our court is taken until 4:30 PM',
    ifDeclined: null, answerBy: new Date(Date.now() + 20 * 3600 * 1000).toISOString(), coachAnswer: null,
    dates: [{
      sessionId: 'ses_1', title: 'Group lesson', timezone: TZ, kind: 'group', changes: ['time'],
      old: { startsAt: '2026-12-05T22:00:00.000Z', endsAt: '2026-12-05T23:00:00.000Z', place: 'Fremont Tennis Center' },
      new: { startsAt: '2026-12-05T23:00:00.000Z', endsAt: '2026-12-06T00:00:00.000Z', place: 'Fremont Tennis Center' },
      state: 'open',
      bookings: [{
        bookingId: 'bkg_noah', playerId: 'ply_noah', state: 'booked',
        ifMoves: { freeCancelUntil: '2026-12-04T23:00:00.000Z', chargeAt: null, chargedAtOnce: false },
        back: { totalCents: 5680, lines: [] }, clashes: [],
      }],
    }],
    counts: { accepted: 0, declined: 0, pending: 2, total: 2 },
    players: [
      { playerId: 'ply_noah', name: 'Noah Kim', family: null, answer: 'pending', allowed: ['answer'] },
      { playerId: 'ply_leo', name: 'Leo Kim', family: null, answer: 'pending', allowed: ['answer'] },
    ],
    allowed: ['answer'],
  }
  const otherDay = {
    ...change,
    dates: [{ ...change.dates[0], new: { startsAt: '2026-12-06T23:00:00.000Z', endsAt: '2026-12-07T00:00:00.000Z', place: 'Fremont Tennis Center' } }],
  }
  const changeItem = (id: string, over: Record<string, unknown> = {}) => item(id, {
    title: 'Junior Development',
    group: 'reply',
    dueSoon: true,
    dueAt: new Date(change.answerBy),
    days: [{ date: '2026-12-05', label: 'Sat 5', changed: false }],
    sessionKind: 'group',
    people: [{ playerId: 'ply_noah', name: 'Noah' }, { playerId: 'ply_leo', name: 'Leo' }],
    amount: { text: '$90' },
    moveRequest: change,
    ...over,
  } as Partial<Item> as never)
  const line = (id: Item, now: Date = new Date(), isCoach = false) => renderToStaticMarkup(createElement(TodoLine, { item: id, timeZone: TZ, now, isCoach }))

  it('shows the title with its people, the struck old time with the new one, no amount on a change, and the orange due label', () => {
    const m = line(changeItem('chg', { moveRequest: { ...change, answerBy: '2026-12-05T14:00:00.000Z' } }), new Date('2026-12-04T18:00:00.000Z'))
    expect(m).toContain('Junior Development')
    expect(m).toContain('for Noah and Leo')
    expect(m).toContain('line-through')
    expect(m).toContain('bg-[#FFF0CC]')
    expect(m).not.toContain('$90')
    expect(m).toContain('Answer by ')
    expect(m).toContain('bg-[#FBE9E2]')
    expect(m).toContain('>Alex ')
    expect(m).toContain('<strong>Court availability</strong>')
    expect(m).toContain('Our court is taken until 4:30 PM')
    expect(m).toContain('Free to cancel until')
    expect(line(changeItem('chg'), new Date('2026-12-05T18:00:00.000Z'))).toContain('oo late to cancel for free.')

  })
  it('tints the until chip by the server clock, orange only within 24 hours', () => {
    const at = new Date('2026-12-24T16:00:00.000Z')
    const near = item('inv-near', { kind: 'invite', title: 'Lesson', group: 'reply', dueAt: new Date('2026-12-25T12:00:00.000Z') } as Partial<Item> as never)
    const m = line(near, at)
    expect(m).toContain('Answer by ')
    expect(m).toContain('bg-[#FBE9E2]')
    const far = item('inv-far', { kind: 'invite', title: 'Lesson', group: 'reply', dueAt: new Date('2026-12-29T12:00:00.000Z') } as Partial<Item> as never)
    const g = line(far, at)
    expect(g).toContain('Answer by ')
    expect(g).toContain('bg-[#EEF1F0]')
    expect(g).not.toContain('bg-[#FBE9E2]')
  })
  it('chips the deadline from the kind the server sends, not the item kind', () => {
    const at = new Date('2026-12-24T16:00:00.000Z')
    const payKind = item('dk-pay', { kind: 'invite', title: 'Lesson', group: 'reply', dueAt: new Date('2026-12-25T12:00:00.000Z'), dueKind: 'pay' } as Partial<Item> as never)
    expect(line(payKind, at)).toContain('Pay by ')
    const spot = item('dk-spot', { kind: 'pay', title: 'Bill', group: 'pay', dueAt: new Date('2026-12-25T00:35:00.000Z'), dueKind: 'spot_held' } as Partial<Item> as never)
    const s = line(spot, at)
    expect(s).toContain('Spot held until ')
    expect(s).toContain('bg-[#FBE9E2]')
    const held = item('dk-held', { kind: 'pay', title: 'Offer', group: 'reply', dueAt: new Date('2026-12-29T12:00:00.000Z'), dueKind: 'held' } as Partial<Item> as never)
    const h = line(held, at)
    expect(h).toContain('Held until ')
    expect(h).toContain('bg-[#EEF1F0]')
  })
  it('falls back to the item kind when the server sends no known deadline kind', () => {
    const at = new Date('2026-12-24T16:00:00.000Z')
    const unknown = item('dk-x', { kind: 'pay', title: 'Bill', group: 'pay', dueAt: new Date('2026-12-25T12:00:00.000Z'), dueKind: 'zzz' } as never)
    expect(line(unknown, at)).toContain('Pay by ')
  })
  it('splits the title the server sends, and reads it in one sentence', () => {
    const split = changeItem('chg-split', { title: 'Old title', titleMain: 'Private lesson', titleFor: 'for Leo' })
    const m = line(split)
    expect(m).toContain('>Private lesson</strong> for Leo')
    expect(m).not.toContain('Old title')
    expect(todoLineLabel(split, change as never, TZ)).toContain('Private lesson for Leo')
  })
  it('puts no until chip on a payment to confirm', () => {    const confirm = item('c2', {
      kind: 'claim', title: 'Payment', group: 'confirm', dueAt: new Date('2026-12-25T12:00:00.000Z'),
      payee: { name: 'Dave Kim', photoUrl: null },
    } as Partial<Item> as never)
    const m = line(confirm, new Date('2026-12-24T16:00:00.000Z'))
    expect(m).not.toContain('Pay by ')
    expect(m).not.toContain('Answer by ')
  })
  it('rows a join request with chips and three buttons, no card', () => {
    const join = item('jrq', {
      kind: 'join_request', title: 'Ken Ito asked to join 3.5 Doubles Clinic', group: 'reply',
      days: [{ date: '2026-12-24', label: '24', changed: false }], sessionKind: 'group',
      join: {
        requestId: 'bkg_1', version: 'v1', requestedAt: '2026-12-24T10:00:00.000Z', state: 'open',
        player: { playerId: 'ply_ken', name: 'Ken Ito', level: 'UTR 5.2', levelNote: 'this group is NTRP 3–4', photoUrl: null },
        askedBy: null, coachName: 'Alex Rivera', levelNeeds: '3–4',
        klass: { sessionId: 'ses_1', title: '3.5 Doubles Clinic', startsAt: '2026-12-25T02:30:00.000Z', endsAt: '2026-12-25T04:00:00.000Z', place: 'Fremont Tennis Center', priceCents: 4000, spotsLeft: 6, capacity: 8, booked: 2, offeredHeld: 0 },
        position: null, waitingCount: 0, changedNote: null, acceptAllowed: true, overLimitWouldMake: null, allowed: ['accept', 'add_to_waitlist', 'decline'],
      },
    } as Partial<Item> as never)
    const m = line(join, new Date(), true)
    expect(m).toContain('Ken Ito')
    expect(m).toContain('wants to join')
    expect(m).toContain('3.5 Doubles Clinic · 6:30–8 PM')
    expect(m).toContain('$40')
    expect(m).toContain('UTR 5.2 · needs 3–4')
    expect(m).toContain('6 spots left')
    expect(m).toContain('>Accept<')
    expect(m).toContain('>Add to waitlist<')
    expect(m).toContain('>Decline<')
    expect(m).not.toContain('data-join-card')
    expect(m).not.toContain('Answer by ')
    const fam = line(join)
    expect(fam).toContain('data-join-card')
  })
  it('shows the server rule after the reason on a moved-at-once row', () => {
    const applied = { ...change, state: 'applied', allowed: [] }
    const ok = changeItem('mok', { kind: 'move_ok', rule: 'Leo keeps the spot. If the new time doesn’t work, cancelling is free until it starts.', moveRequest: applied })
    const m = line(ok)
    expect(m).toContain('Court availability')
    expect(m).toContain('Leo keeps the spot. If the new time doesn’t work, cancelling is free until it starts.')
    expect(m.indexOf('Court availability')).toBeLessThan(m.indexOf('Leo keeps the spot.'))
    expect(todoLineLabel(ok, applied as never, TZ)).toContain('Leo keeps the spot.')
  })
  it('rows a changed ask with the news and review plus take back', () => {    const review = item('jrev', {
      kind: 'join_review', title: 'Adult Advanced Group changed', group: 'reply',
      context: 'It now costs $65, not $45. You asked before that, so ask again.',
      detail: 'It now costs $65, not $45. You asked before that, so ask again.',
      days: [{ date: '2026-12-01', label: '1', changed: false }], sessionKind: 'group',
      amount: { text: '$65' },
      people: [{ playerId: 'ply_maya', name: 'Maya Chen' }],
      actions: [
        { key: 'review', label: 'Review', style: 'primary', command: null, input: null, request: null, path: '/b/bkg_1', confirm: null },
      ],
      join: {
        requestId: 'bkg_1', version: 'v2', requestedAt: '2026-11-30T23:10:00.000Z', state: 'open',
        player: { playerId: 'ply_maya', name: 'Maya Chen', level: 'NTRP 3.5', levelNote: null, photoUrl: null },
        askedBy: null, coachName: 'Alex Rivera', levelNeeds: null,
        klass: { sessionId: 'ses_1', title: 'Adult Advanced Group', startsAt: '2026-12-01T03:00:00.000Z', endsAt: '2026-12-01T04:30:00.000Z', place: 'Fremont Tennis Center', priceCents: 6500, spotsLeft: 1, capacity: 8, booked: 7, offeredHeld: 0 },
        position: null, waitingCount: 0, changedNote: 'Alex changed this after you asked. It now costs $65, not $45.', acceptAllowed: true, overLimitWouldMake: null, allowed: ['take_back', 'review'],
      },
    } as Partial<Item> as never)
    const m = line(review, new Date('2026-12-24T16:00:00.000Z'))
    expect(m).toContain('>Adult Advanced Group changed</strong>')
    expect(m).not.toContain('for Maya Chen')
    expect(m).toContain('Alex · 7–8:30 PM')
    expect(m).toContain('It now costs $65, not $45. You asked before that, so ask again.')
    expect(m).toContain('$65')
    expect(m).toContain('href="/b/bkg_1?from=%2Fmessages%2Ftodo"')
    expect(m).toContain('>Review<')
    expect(m).toContain('>Take it back<')
    expect(m).not.toContain('data-join-card')
  })
  it('heads a child join with the asker and chips the wait', () => {
    const join = item('jrq-kid', {
      kind: 'join_request', title: 'Dave Kim asked to join Little Aces', group: 'reply',
      days: [{ date: '2026-12-26', label: '26', changed: false }], sessionKind: 'group',
      join: {
        requestId: 'bkg_2', version: 'v1', requestedAt: '2026-12-24T10:00:00.000Z', state: 'open',
        player: { playerId: 'ply_leo', name: 'Leo Kim', level: 'NTRP 2.5', levelNote: null, photoUrl: null },
        askedBy: { userId: 'usr_dave', name: 'Dave Kim' }, coachName: 'Alex Rivera', levelNeeds: null,
        klass: { sessionId: 'ses_2', title: 'Little Aces', startsAt: '2026-12-26T17:00:00.000Z', endsAt: '2026-12-26T18:00:00.000Z', place: 'Central Park Courts', priceCents: 3500, spotsLeft: 0, capacity: 6, booked: 6, offeredHeld: 0 },
        position: null, waitingCount: 2, changedNote: null, acceptAllowed: false, overLimitWouldMake: 7, allowed: ['add_to_waitlist', 'decline'],
      },
    } as Partial<Item> as never)
    const m = line(join, new Date(), true)
    expect(m).toContain('Dave Kim')
    expect(m).toContain('Leo · Little Aces · 9–10 AM')
    expect(m).toContain('NTRP 2.5')
    expect(m).toContain('>Full<')
    expect(m).toContain('2 waiting')
    expect(m).not.toContain('>Accept<')
  })
  it('uses first names for a move and shows the new place', () => {
    const moved = {
      ...change,
      dates: [{ ...change.dates[0], changes: ['place'], new: { ...change.dates[0].new, place: 'Central Park Courts' } }],
    }
    const m = line(changeItem('chg-place', {
      title: 'Private lesson',
      people: [{ playerId: 'ply_maya', name: 'Maya Chen' }],
      moveRequest: moved,
    }))
    expect(m).toContain('Private lesson')
    expect(m).toContain('for Maya')
    expect(m).not.toContain('Maya Chen')
    expect(m).toContain('Fremont Tennis Center')
    expect(m).toContain('Central Park Courts')
    expect(m).toContain('Sat, Dec 5 · 3–4 PM')
  })
  it('paints the day leaf in the session colour, yellow only when the day changes', () => {
    expect(line(changeItem('a'))).toContain('bg-[#F0EAFA]')
    expect(line(changeItem('a'))).toContain('text-[#6B3FA0]')
    expect(line(changeItem('b', { moveRequest: otherDay }))).toContain('bg-[#FFE9B0]')
    expect(line(changeItem('b', { moveRequest: otherDay }))).toContain('text-[#5A3A00]')
    expect(line(changeItem('c', { moveRequest: null, change: null, days: [{ date: '2026-12-05', label: 'Sat 5', changed: true }] }))).toContain('bg-[#FFE9B0]')
    expect(line(changeItem('d', { moveRequest: null, change: null }))).toContain('bg-[#F0EAFA]')
  })
  it('a bill leafs the camp days in the camp colour, names the payee before the label, and tints I paid', () => {
    const bill = item('bill', {
      kind: 'pay', title: 'Winter Junior Camp', group: 'pay', dueAt: new Date('2026-12-14T22:00:00.000Z'),
      days: [{ date: '2026-12-21', label: '21', changed: false }, { date: '2026-12-23', label: '23', changed: false }], sessionKind: 'camp',
      people: [{ playerId: 'ply_noah', name: 'Noah' }], amount: { text: '$255' }, payee: { name: 'Alex Rivera', photoUrl: null },
      actions: [
        { key: 'pay', label: 'Pay', style: 'primary', command: null, input: null, request: null, path: '/pay/bill', confirm: null },
        { key: 'iPaid', label: 'I paid', style: 'secondary', command: null, input: null, request: { method: 'POST', path: '/v1/bookings/bkg_1/sent', body: {} }, path: null, confirm: null },
      ],
    } as Partial<Item> as never)
    const m = line(bill)
    expect(m).toContain('>Dec<')
    expect(m).toContain('21, 23')
    expect(m).toContain('whitespace-nowrap text-[14px]')
    expect(m).toContain('$255')
    expect(m.indexOf('Alex Rivera')).toBeLessThan(m.indexOf('Was due '))
    expect(m).toContain('bg-[#E8F1EC]')
    expect(m).toContain('text-[#335746]')
  })
  it('consecutive camp days share one leaf as a range', () => {
    const bill = item('camp', {
      kind: 'pay', title: 'Camp', group: 'pay',
      days: [{ date: '2026-12-28', label: '28' }, { date: '2026-12-29', label: '29' }, { date: '2026-12-30', label: '30' }],
      sessionKind: 'camp',
    } as Partial<Item> as never)
    const m = line(bill)
    expect(m).toContain('>Dec<')
    expect(m).toContain('28–30')
  })
  it('reads the leaf numbers from the date when labels carry words', () => {
    const invite = item('camp-inv', {
      kind: 'invite', title: 'Junior Camp', group: 'reply',
      days: [{ date: '2026-12-28', label: 'Mon, Dec 28' }, { date: '2026-12-29', label: 'Tue, Dec 29' }, { date: '2026-12-30', label: 'Wed, Dec 30' }],
      sessionKind: 'camp',
    } as Partial<Item> as never)
    const m = line(invite)
    expect(m).toContain('>Dec<')
    expect(m).toContain('28–30')
    expect(m).not.toContain('Mon, Dec 28 +2')
  })
  it('three scattered days show the first plus the count', () => {
    const bill = item('multi', {
      kind: 'pay', title: 'Camp', group: 'pay',
      days: [{ date: '2026-11-30', label: '30' }, { date: '2026-12-07', label: '7' }, { date: '2026-12-14', label: '14' }, { date: '2026-12-21', label: '21' }],
      sessionKind: 'camp',
    } as Partial<Item> as never)
    const m = line(bill)
    expect(m).toContain('>Nov<')
    expect(m).toContain('30 +3')
  })
  it('a move over several dates shows only the first new date', () => {
    const multi = changeItem('multi', {
      days: [{ date: '2026-11-30', label: '30' }, { date: '2026-12-07', label: '7' }, { date: '2026-12-14', label: '14' }],
    })
    const m = line(multi)
    expect(m).toContain('>Nov<')
    expect(m).toContain('>30<')
    expect(m).not.toContain('30 +2')
  })
  it('names the coach with the username only when flagged, never on a payment to confirm', () => {
    const at = new Date('2026-12-24T16:00:00.000Z')
    const flagged = item('u1', {
      kind: 'pay', title: 'Bill', group: 'pay', dueAt: new Date('2026-12-25T12:00:00.000Z'),
      payee: { name: 'Alex Rivera', photoUrl: null }, coachUsername: 'alexrivera', showUsername: true,
    } as Partial<Item> as never)
    expect(line(flagged, at)).toContain('Alex Rivera · @alexrivera')
    const plain = item('u2', {
      kind: 'pay', title: 'Bill', group: 'pay',
      payee: { name: 'Alex Rivera', photoUrl: null },
    } as Partial<Item> as never)
    const p = line(plain, at)
    expect(p).toContain('Alex Rivera')
    expect(p).not.toContain('@')
    const claim = item('u3', {
      kind: 'claim', title: 'Payment', group: 'confirm',
      payee: { name: 'Dave Kim', photoUrl: null }, coachUsername: 'alexrivera', showUsername: true,
    } as Partial<Item> as never)
    const c = line(claim, at)
    expect(c).toContain('Dave Kim')
    expect(c).not.toContain('@alexrivera')
  })
  it('a payment to confirm names the payer without to', () => {    const confirm = item('c1', {
      kind: 'claim_check', title: 'Payment', group: 'confirm',
      payee: { name: 'Dave Kim', photoUrl: null },
    } as Partial<Item> as never)
    const m = line(confirm)
    expect(m).toContain('Dave Kim')
    expect(m).not.toContain('>to<')
  })
  it('who came shows the faces with checks and one save for all present', () => {
    const who = item('att', {
      kind: 'attendance', title: 'Little Aces', group: 'tasks', pending: '9–10 AM · Central Park Courts',
      days: [{ date: '2026-11-29', label: 'Sun 29' }], sessionKind: 'group',
      attendance: {
        version: 'v_1',
        players: [
          { playerId: 'ply_mia', name: 'Mia Rossi', photoUrl: null, present: false, ifAbsent: { text: '$15 goes back to Rosa’s card.' } },
          { playerId: 'ply_ben', name: 'Ben Fox', photoUrl: null, present: true, ifAbsent: null },
        ],
      },
      actions: [{ key: 'save', label: 'Save', style: 'primary', command: null, input: null, request: { method: 'POST', path: '/v1/todo/att/attendance', body: {} }, path: null, confirm: null }],
    } as Partial<Item> as never)
    const m = line(who)
    expect(m).toContain('Little Aces')
    expect(m).toContain('Who came?')
    expect(m).toContain('aria-pressed="true"')
    expect(m).toContain('text-[#6B3FA0]')
    expect(m).toContain('$15 goes back to Rosa’s card.')
    expect(m).not.toContain('border-[#C62828]')
    expect(m).toContain('bg-[#A7202D]')
    expect(m).toContain('>Save · Mia absent</span>')
  })
  it('reads one sentence with everything the line shows', () => {
    const label = todoLineLabel(changeItem('chg'), { ...change, answerBy: '2026-12-05T14:00:00.000Z' } as never, TZ, new Date('2026-12-04T18:00:00.000Z'))
    expect(label).toContain('Junior Development for Noah and Leo')
    expect(label).toContain('was Sat, Dec 5 · 2–3 PM')
    expect(label).toContain('now Sat, Dec 5 · 3–4 PM')
    expect(label).not.toContain('$90')
    expect(label).toContain('Answer by ')
    expect(label).toContain('Alex Rivera, Court availability, Our court is taken until 4:30 PM')
    expect(label).not.toContain('..')
    expect(label).toContain('Free to cancel until')
    expect(todoLineLabel(changeItem('chg'), change as never, TZ, new Date('2026-12-05T18:00:00.000Z'))).toContain('too late to cancel for free.')

  })
  it('groups reply above pay with the open count, and keeps done collapsed', () => {
    const pay = item('p', { title: 'Pay the bill', kind: 'pay', group: 'pay', days: [{ date: '2026-12-26', label: 'Sat 26' }], sessionKind: 'group', amount: { text: '$35' }, context: 'Alex · $35 due' } as Partial<Item> as never)
    const m = html(thread([pay, changeItem('chg')], [doneItem('z')]))
    expect(m).toContain('>2 open<')
    expect(m).toContain('Needs a reply')
    expect(m).toContain('To pay')
    expect(m.indexOf('Needs a reply')).toBeLessThan(m.indexOf('To pay'))
    expect(m).toContain('href="/b/chg?from=%2Fmessages%2Ftodo"')
    expect(m).toContain('Pay the bill')
    expect(m).toContain('$35')
  })
})

describe('a To do card keeps one zone (157)', () => {
  const NY = 'America/New_York'
  const NOW = new Date('2026-12-04T18:00:00.000Z')
  const change = {
    changeId: 'chg_1', version: 'v_a1', kind: 'class', askedBy: 'coach', askedByName: 'Alex Rivera',
    state: 'open', appliedBy: null, endReason: null, endedBy: null, replacedBy: null,
    reason: null, note: null, ifDeclined: null, answerBy: '2026-12-05T03:00:00.000Z', coachAnswer: null,
    dates: [{
      sessionId: 'ses_1', title: 'Group lesson', timezone: TZ, kind: 'group', changes: ['time'],
      old: { startsAt: '2026-12-05T22:00:00.000Z', endsAt: '2026-12-05T23:00:00.000Z', place: 'Fremont Tennis Center' },
      new: { startsAt: '2026-12-05T23:00:00.000Z', endsAt: '2026-12-06T00:00:00.000Z', place: 'Fremont Tennis Center' },
      state: 'open',
      bookings: [{ bookingId: 'bkg_noah', playerId: 'ply_noah', state: 'booked', ifMoves: { freeCancelUntil: '2026-12-04T23:00:00.000Z', chargeAt: null, chargedAtOnce: false }, back: { totalCents: 0, lines: [] }, clashes: [] }],
    }],
    counts: { accepted: 0, declined: 0, pending: 1, total: 1 },
    players: [{ playerId: 'ply_noah', name: 'Noah Kim', family: null, answer: 'pending', allowed: ['answer'] }],
    allowed: ['answer'],
  } as never
  const moveItem = item('m', { title: 'Junior Development', kind: 'move_request', group: 'reply', dueSoon: true, days: [{ date: '2026-12-05', label: 'Sat 5', changed: false }], sessionKind: 'group', people: [{ playerId: 'ply_noah', name: 'Noah' }], moveRequest: change } as Partial<Item> as never)
  const lineIn = (id: Item, timeZone: string, now: Date = NOW) => renderToStaticMarkup(createElement(TodoLine, { item: id, timeZone, now }))

  it('resolves the card zone from the move, the invite, then the item', () => {
    expect(cardZoneOf(moveItem, change, NY)).toBe(TZ)
    expect(cardZoneOf(item('i', { invite: { timezone: TZ } } as Partial<Item> as never), null, NY)).toBe(TZ)
    expect(cardZoneOf(item('b', { timezone: TZ } as Partial<Item> as never), null, NY)).toBe(TZ)
    expect(cardZoneOf(item('c', { timeZone: TZ } as Partial<Item> as never), null, NY)).toBe(TZ)
    expect(cardZoneOf(item('x'), null, NY)).toBe(NY)
    expect(cardZoneOf(item('p', { invite: { timezone: 'Asia/Tokyo' } } as Partial<Item> as never), change, NY)).toBe(TZ)
  })

  it('answers a move in the lesson’s zone on a New York phone', () => {
    const out = lineIn(moveItem, NY)
    expect(out).toContain('Answer by today, 7 PM')
    expect(out).toContain('Free to cancel until today 3 PM.')
    expect(out).not.toContain('10 PM')
  })

  it('answers an invite in the lesson’s zone', () => {
    const out = lineIn(item('i', { kind: 'invite', invite: { timezone: TZ }, dueAt: new Date('2026-12-05T03:00:00.000Z'), dueKind: 'answer' } as Partial<Item> as never), NY)
    expect(out).toContain('Answer by today, 7 PM')
  })

  it('pays a bill in the lesson’s zone', () => {
    const out = lineIn(item('b', { kind: 'pay', dueAt: new Date('2026-12-06T06:00:00.000Z'), dueKind: 'pay', timeZone: TZ } as Partial<Item> as never), NY)
    expect(out).toContain('Pay by Sat, Dec 5')
    expect(out).not.toContain('Sun, Dec 6')
  })

  it('holds a spot in the lesson’s zone', () => {
    const out = lineIn(item('h', { kind: 'offer', dueAt: new Date('2026-12-06T03:00:00.000Z'), dueKind: 'spot_held', timeZone: TZ } as Partial<Item> as never), NY)
    expect(out).toContain('Spot held until 7 PM')
    expect(out).not.toContain('10 PM')
  })

  it('answers a request in the lesson’s zone', () => {
    const out = lineIn(item('r', { kind: 'waiting', dueAt: new Date('2026-12-05T03:00:00.000Z'), dueKind: 'answer', timeZone: TZ } as Partial<Item> as never), NY)
    expect(out).toContain('Answer by today, 7 PM')
  })

  it('stays as it is when viewer and lesson share a zone', () => {
    expect(lineIn(moveItem, TZ)).toContain('Answer by today, 7 PM')
    expect(lineIn(moveItem, TZ)).toContain('Free to cancel until today 3 PM.')
  })

  it('calls the lesson’s day today in Tokyo', () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date('2026-12-05T15:30:00.000Z'))
      const days = [{ date: '2026-12-05', label: 'Sat 5', changed: false }]
      const les = item('t', { kind: 'pay', days, timeZone: TZ } as Partial<Item> as never)
      expect(lineIn(les, 'Asia/Tokyo')).toContain('>Today</span>')
      expect(lineIn(item('u', { kind: 'pay', days }), 'Asia/Tokyo')).toContain('>Sat</span>')
    } finally {
      vi.useRealTimers()
    }
  })

  it('names a deadline across the spring forward in the lesson’s zone', () => {
    const at = new Date('2027-03-13T18:00:00.000Z')
    const out = lineIn(item('d', { kind: 'invite', invite: { timezone: TZ }, dueAt: new Date('2027-03-14T10:30:00.000Z'), dueKind: 'answer' } as Partial<Item> as never), NY, at)
    expect(out).toContain('Answer by tomorrow, 3:30 AM')
    expect(out).not.toContain('6:30 AM')
  })

  it('tells the screen reader the same deadline as the card', () => {
    const label = todoLineLabel(moveItem, change, TZ, NOW)
    expect(label).toContain('Answer by today, 7 PM')
    expect(label).toContain('Free to cancel until today 3 PM.')
    expect(lineIn(moveItem, NY)).toContain('Answer by today, 7 PM')
  })

  it('pays and holds bills in the lesson’s zone, New York and Tokyo', () => {
    const bill = item('b2', { kind: 'pay', dueAt: new Date('2026-12-14T20:00:00.000Z'), dueKind: 'pay', timeZone: TZ } as Partial<Item> as never)
    expect(lineIn(bill, NY)).toContain('Pay by Mon, Dec 14')
    expect(lineIn(bill, 'Asia/Tokyo')).toContain('Pay by Mon, Dec 14')
    expect(lineIn(bill, TZ)).toContain('Pay by Mon, Dec 14')
    const held = item('h2', { kind: 'offer', dueAt: new Date('2026-12-15T02:31:00.000Z'), dueKind: 'spot_held', timeZone: TZ } as Partial<Item> as never)
    expect(lineIn(held, NY)).toContain('Spot held until 6:31 PM')
    expect(lineIn(held, 'Asia/Tokyo')).toContain('Spot held until 6:31 PM')
    expect(lineIn(held, TZ)).toContain('Spot held until 6:31 PM')
  })

  it('names an overdue bill was due', () => {
    const late = new Date('2026-12-16T18:00:00.000Z')
    const out = lineIn(item('w', { kind: 'pay', dueAt: new Date('2026-12-14T20:00:00.000Z'), dueKind: 'pay', timeZone: TZ } as Partial<Item> as never), NY, late)
    expect(out).toContain('Was due Mon, Dec 14')
  })

  it('keeps the held tag on one line, New York and Fremont', () => {
    const held = item('h3', { kind: 'offer', dueAt: new Date('2026-12-15T00:55:00.000Z'), dueKind: 'spot_held', timeZone: TZ } as Partial<Item> as never)
    expect(lineIn(held, NY)).toContain('Spot held until 4:55 PM</span>')
    expect(lineIn(held, TZ)).toContain('Spot held until 4:55 PM</span>')
  })
})

describe('the details screen', () => {
  it('shows title, the full sentence and the buttons for an open item, the pending line, and for a done item only the result', () => {
    const open = renderToStaticMarkup(createElement(TodoDetail, { item: item('a', { pending: 'Reminder sent to Dave · still waiting' }) }))
    expect(open).toContain('Title a')
    expect(open).toContain('Detail a')
    expect(open).toContain('Reminder sent to Dave · still waiting')
    expect(open).toContain('data-todo-action="accept"')
    const done = renderToStaticMarkup(createElement(TodoDetail, { item: doneItem('z') }))
    expect(done).toContain('Done · Outcome z')
    expect(done).not.toContain('data-todo-action')
  })
})

describe('the pinned To do entry in Chat', () => {
  it('links to the thread and shows only the title and accessible count, even for a single task', () => {
    const m = renderToStaticMarkup(createElement(TodoPin, { pinned: { title: 'To do', count: 3, preview: 'Done · Confirmed $35 from Sarah', at: new Date('2026-12-01T18:00:00.000Z') }}))
    expect(m).toContain('href="/messages/todo"')
    expect(m).toContain('aria-label="3 open to-dos"')
    expect(m).not.toContain('Done · Confirmed $35 from Sarah')
    expect(m).not.toContain('Pinned')
    expect(m).not.toContain('<time')
    expect(m).not.toContain('10:00')
    const one = renderToStaticMarkup(createElement(TodoPin, { pinned: { title: 'To do', count: 1, preview: 'Sam is waiting for a spot', at: null }}))
    expect(one).toContain('>1</span>')
    expect(one).toContain('>To do</b>')
    expect(one).not.toContain('Sam is waiting for a spot')
    expect(m).toContain('>To do</b>')
    expect(m).not.toContain('<img')
  })

  it('shows the title without a preview at zero and caps the count at 99+', () => {
    const zero = renderToStaticMarkup(createElement(TodoPin, { pinned: { title: 'To do', count: 0, preview: 'No tasks yet', at: null }}))
    expect(zero).not.toContain('open to-dos')
    expect(zero).not.toContain('No tasks yet')
    expect(zero).toContain('>To do</b>')
    expect(zero).not.toContain('<time')
    const big = renderToStaticMarkup(createElement(TodoPin, { pinned: { title: 'To do', count: 120, preview: 'x', at: null }}))
    expect(big).toContain('>99+<')
  })
})

describe('running an item’s own action', () => {
  const deps = () => ({ push: vi.fn(), open: vi.fn(), invoke: vi.fn().mockResolvedValue({ message: 'Declined.' }), success: vi.fn(), failure: vi.fn() })

  it('opens a path action without sending anything', async () => {
    const d = deps()
    expect(await performTodoAction(item('a').actions[0], d)).toBe('navigated')
    expect(d.push).toHaveBeenCalledWith('/b/a')
    expect(d.invoke).not.toHaveBeenCalled()
  })

  it('sends exactly the request of the action and shows the server message', async () => {
    const d = deps()
    expect(await performTodoAction(item('a').actions[1], d)).toBe('done')
    expect(d.invoke).toHaveBeenCalledTimes(1)
    expect(d.invoke).toHaveBeenCalledWith({ method: 'POST', path: '/v1/bookings/a/decline-invite', body: {} })
    expect(d.success).toHaveBeenCalledWith('Declined.')
  })

  it('hands a changed request to the line instead of failing', async () => {
    const { ApiError } = await import('@/lib/api')
    const current = { changeId: 'chg_1', version: 'v_x', dates: [], players: [] }
    const d = deps()
    d.invoke.mockRejectedValueOnce(new ApiError('Changed', 409, 'conflict', { reason: 'players_changed', card: current }))
    const conflict = vi.fn()
    expect(await performTodoAction(item('a').actions[1], { ...d, conflict })).toBe('conflict')
    expect(conflict).toHaveBeenCalledWith('players_changed', current)
    expect(d.failure).not.toHaveBeenCalled()
    expect(d.success).not.toHaveBeenCalled()
  })

  it('after a conflict the line reads itself again, so the next tap carries the new version', () => {
    const actions = readFileSync('src/components/todo/todo-actions.tsx', 'utf8')
    expect(actions).toContain("} else if (outcome === 'conflict') {\n        setAsking(null)\n        router.refresh()\n      }")
  })

  it('opens the payment page on a checkout answer, without a notice', async () => {
    const d = deps()
    d.invoke.mockResolvedValueOnce({ checkoutUrl: 'https://pay.example/c/1' })
    expect(await performTodoAction(item('a').actions[1], d)).toBe('navigated')
    expect(d.open).toHaveBeenCalledWith('https://pay.example/c/1')
    expect(d.success).not.toHaveBeenCalled()
  })

  it('opens the payment page for every pay endpoint, and a second try works', async () => {
    const d = deps()
    const pay = (path: string) => ({ key: 'pay', label: 'Pay', style: 'primary', command: null, input: null, request: { method: 'POST', path, body: {} }, path: null, confirm: null })
    for (const path of ['/v1/bookings/b1/checkout', '/v1/orders/o1/pay-by-card', '/v1/bookings/b1/pay-balance', '/v1/events/e1/checkout', '/v1/events/e1/pay-balance']) {
      d.invoke.mockResolvedValueOnce({ checkoutUrl: `https://pay.example${path}` })
      expect(await performTodoAction(pay(path) as never, d)).toBe('navigated')
    }
    expect(d.open).toHaveBeenCalledTimes(5)
    expect(d.success).not.toHaveBeenCalled()
    d.invoke.mockResolvedValueOnce({ checkoutUrl: 'https://pay.example/c/2' })
    expect(await performTodoAction(pay('/v1/bookings/b1/checkout') as never, d)).toBe('navigated')
    expect(d.open).toHaveBeenCalledTimes(6)
  })

  it('falls back to Done when the result has no message, reports a failure without claiming success, and skips an action with nothing to run', async () => {
    const d = deps()
    d.invoke.mockResolvedValueOnce({ ok: true })
    expect(await performTodoAction(item('a').actions[1], d)).toBe('done')
    expect(d.success).toHaveBeenLastCalledWith('Done')
    d.invoke.mockRejectedValueOnce(new Error('That spot is gone.'))
    expect(await performTodoAction(item('a').actions[1], d)).toBe('failed')
    expect(d.failure).toHaveBeenCalledWith('That spot is gone.')
    expect(d.success).toHaveBeenCalledTimes(1)
    expect(await performTodoAction({ key: 'x', label: 'x', style: 'secondary', command: null, input: null, request: null, path: null, confirm: null }, d)).toBe('skipped')
  })

  it('presets the known way and offers the server ways, falling back to both', () => {
    const paid = (over: Record<string, unknown>) => ({ key: 'iPaid', label: 'I paid', style: 'secondary', command: 'bookings.markSent', input: null, request: null, path: null, confirm: null, ...over }) as never
    expect(sentPresetOf(paid({ input: { bookingId: 'b1', method: 'zelle' } }))).toBe('zelle')
    expect(sentMethodsOf(paid({ input: { bookingId: 'b1', method: 'zelle' } }))).toEqual([{ value: 'zelle', label: 'Zelle' }])
    expect(sentPresetOf(paid({ defaultMethod: 'venmo' }))).toBe('venmo')
    expect(sentMethodsOf(paid({ methods: ['venmo', 'cash'] }))).toEqual([{ value: 'venmo', label: 'Venmo' }, { value: 'cash', label: 'Cash at court' }])
    expect(sentMethodsOf(paid({}))).toEqual([{ value: 'venmo', label: 'Venmo' }, { value: 'zelle', label: 'Zelle' }])
  })
})
