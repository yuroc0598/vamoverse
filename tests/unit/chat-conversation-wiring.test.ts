import { describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import type * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }) }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

const { Conversation, cantMakeItPathOf, runKeyForAnchor, showsMoveCard } = await import('@/app/(app)/messages/[id]/conversation')
const { moveCard271 } = await import('./move-card-data')
const { PinsProvider } = await import('@/components/chat/pins-context')
const { ThreadSurface } = await import('@/components/chat/thread-surface')
import type { Item } from '@/app/(app)/messages/[id]/to-item'

const item = (over: Record<string, unknown> = {}): Item => ({
  id: 'msg_1', kind: 'text', senderName: 'Priya Shah', senderPhotoUrl: null, body: 'Hello!',
  createdAt: '2026-12-20T10:00:00.000Z', mine: false, fromCoach: false, senderShownAs: null, senderProfile: null,
  mentionSpans: undefined, quote: null, reactions: [], editedAt: null, deleted: false, can: null, ...over,
})
const view = (over: Record<string, unknown> = {}, items: Item[] = []) =>
  renderToStaticMarkup(createElement(PinsProvider, { initial: null, canPin: false } as React.ComponentProps<typeof PinsProvider>,
    createElement(ThreadSurface, { chatBoundary: null, header: null } as React.ComponentProps<typeof ThreadSurface>,
      createElement(Conversation, {
        threadId: 'c_1', chatBoundary: null, initial: items, group: false, cantSend: null, replyPrivately: null,
        peerName: 'Priya Shah', follow: { following: false, followedBy: false, connected: false },
        comingBooking: false, messagesLeft: 2, peerUserId: 'usr_priya', ...over,
      }))))

const strangerItems = [
  item({ reactions: [{ emoji: '❤️', count: 2, mine: false }], can: { quote: true, react: true, edit: false, delete: false, pin: false, report: true } }),
  item({ id: 'msg_2', senderName: 'Maya Chen', body: 'Hi Priya!', mine: true, createdAt: '2026-12-20T10:01:00.000Z',
    quote: { id: 'msg_1', name: 'Priya Shah', oneLine: 'Hello!', deleted: false }, editedAt: '2026-12-20T10:02:00.000Z',
    can: { quote: true, react: true, edit: true, delete: true, pin: false, report: false } }),
]

describe('thread wiring for the 3-message chat (88, contract §7)', () => {
  it('strangers see the banner, the countdown and no plus', () => {
    const m = view({}, strangerItems)
    expect(m).toContain('You’re not connected yet')
    expect(m).toContain('>Follow</button>')
    expect(m).toContain('2 of 3 messages left until you’re connected')
    expect(m).not.toContain('aria-label="More"')
  })

  it('after the third message the field is gone with the reason', () => {
    const m = view({ messagesLeft: 0 }, strangerItems)
    expect(m).toContain('You sent 3 messages. You can write more once you and Priya follow each other.')
    expect(m).not.toContain('id="composer"')
    expect(m).not.toContain('aria-label="More"')
  })

  it('connected chats have no banner and keep the plus', () => {
    const m = view({ follow: { following: true, followedBy: true, connected: true }, messagesLeft: null }, strangerItems)
    expect(m).not.toContain('You’re not connected yet')
    expect(m).not.toContain('messages left until you’re connected')
    expect(m).toContain('aria-label="More"')
  })
})

describe('jumping to a message (83)', () => {
  it('finds a message inside a closed strip of updates and leaves open ones alone', () => {
    const run = (key: string, ids: string[]) => ({ type: 'run', key, day: '2026-12-20', items: ids.map((id) => item({ id })) })
    const entries = [run('r1', ['msg_a', 'msg_b']), { type: 'row', item: item({ id: 'msg_c' }) }]
    expect(runKeyForAnchor(entries as never, 'msg_b', new Set())).toBe('r1')
    expect(runKeyForAnchor(entries as never, 'msg_b', new Set(['r1']))).toBeNull()
    expect(runKeyForAnchor(entries as never, 'msg_c', new Set())).toBeNull()
    expect(runKeyForAnchor(entries as never, 'msg_x', new Set())).toBeNull()
  })

  it('a line of the app carries its id and the green frame when jumped to', () => {
    const m = view({ jump: { anchorId: 'msg_sys' } }, [item({ id: 'msg_sys', kind: 'system', body: 'Dave says they sent $35.' })])
    expect(m).toContain('data-msg="msg_sys"')
    expect(m).toContain('outline outline-2 outline-emerald-pearl-emerald-green')
  })
})

describe('move cards: only the request is a card', () => {
  it('shows the card for the request, text for the answer and the end', () => {
    expect(showsMoveCard({ kind: 'change_request' })).toBe(true)
    expect(showsMoveCard({ kind: 'change_answer' })).toBe(false)
    expect(showsMoveCard({ kind: 'change_ended' })).toBe(false)
    expect(showsMoveCard({ kind: 'lesson_moved' })).toBe(false)
  })

  it('an answer renders as a text line with its link, not a second card', () => {
    const change = { changeId: 'chg_1', version: 'v1', kind: 'one_on_one', askedBy: 'player', askedByName: 'Dave', state: 'open', appliedBy: null, endReason: null, endedBy: null, replacedBy: null, reason: null, note: null, ifDeclined: null, answerBy: '', coachAnswer: null, dates: [], players: [], counts: { accepted: 0, declined: 0, pending: 0, total: 0 }, allowed: [] }
    const m = view({}, [item({ id: 'msg_ans', kind: 'system', body: 'You declined the new time.', update: { kind: 'change_answer', title: '', bookingId: null, registrationId: null, change }, updateAction: { label: 'View booking', path: '/b/b1' } })])
    expect(m).toContain('You declined the new time.')
    expect(m).toContain('View booking')
    expect(m).not.toContain('chat.move.')
  })

  it('a two-child request links to the answers page from chat', () => {
    const change = moveCard271()
    const m = view({}, [item({ id: 'msg_req', kind: 'system', update: { kind: 'change_request', title: '', bookingId: null, registrationId: null, change } })])
    expect(m).toContain('Answer for each child')
    expect(m).toContain('/moves/chg_1/answers')
  })

  it('a class that was moved at once can be confirmed or left from the chat, and leaving comes back to it', () => {
    const moved = (allowed: ('ok' | 'cant_make_it')[]) => {
      const change = moveCard271()
      return { ...change, state: 'applied' as const, appliedBy: 'move_now' as const, allowed: [], players: change.players.map((p) => ({ ...p, answer: allowed.length ? 'told' as const : 'seen' as const, allowed })) }
    }
    const shown = (allowed: ('ok' | 'cant_make_it')[]) =>
      view({}, [item({ id: 'msg_move', kind: 'system', update: { kind: 'change_request', title: '', bookingId: null, registrationId: null, change: moved(allowed) } })])
    const open = shown(['ok', 'cant_make_it'])
    expect(open).toContain('Can’t make it')
    expect(open).toMatch(/href="\/moves\/chg_1\/cant-make-it\?from=%2Fmessages%2Fc_1[^"]*"/)
    expect(shown([])).not.toContain('cant-make-it')
    const one = moved(['ok', 'cant_make_it'])
    expect(cantMakeItPathOf({ ...one, players: one.players.slice(0, 1) }, '/messages/c_1')).toBe('/moves/chg_1/cant-make-it?player=ply_noah&from=%2Fmessages%2Fc_1')
  })

  it('a class request without a server link still shows View class from the session', () => {
    const change = moveCard271()
    const m = view({ coachView: true, group: true }, [item({ id: 'msg_req', kind: 'system', update: { kind: 'change_request', title: '', bookingId: null, registrationId: null, change } })])
    expect(m).toContain('>View class<')
    expect(m).toContain('/sessions/ses_1')
  })
})

describe('thread wiring for message actions (304, contract §§4-5)', () => {
  it('the host reads whose parent somebody is above the message (308)', () => {
    const m = view({ group: true }, [item({ parentOf: [{ playerId: 'pl_max', name: 'Max' }], parentLine: 'Max’s parent' })])
    expect(m).toContain('Max’s parent')
  })
  it('quotes, badges, edited tags and the dots open from server flags', () => {
    const m = view({}, strangerItems)
    expect(m.match(/aria-label="Message actions"/g)).toHaveLength(2)
    expect(m).toContain('group-hover:opacity-100')
    expect(m).toContain('Priya Shah')
    expect(m).toContain('Hello!')
    expect(m).toContain('>2<')
    expect(m).toContain('>Edited</span>')
  })

  it('without flags there is no menu in a direct chat', () => {
    const m = view({}, [item()])
    expect(m).not.toContain('aria-label="Message actions"')
  })
})

describe('thread wiring for a block (152)', () => {
  it('shows the blocked line and Unblock instead of the field', () => {
    const m = view({ blocked: { me: true, reported: false, peerFirst: 'Dave', peerFull: 'Dave Kim', lessons: 'lessons' } }, strangerItems)
    expect(m).toContain('You blocked Dave. Booked lessons stay on the calendar.')
    expect(m).toContain('data-log="chat.unblock"')
    expect(m).not.toContain('id="composer"')
  })

  it('shows the reported line with no button after a report', () => {
    const m = view({ blocked: { me: true, reported: true, peerFirst: 'Dave', peerFull: 'Dave Kim', lessons: 'lessons' } }, strangerItems)
    expect(m).toContain('You reported Dave Kim. You can’t message, book or invite each other.')
    expect(m).not.toContain('data-log="chat.unblock"')
    expect(m).not.toContain('id="composer"')
  })

  it('shows the other-side line with no button when blocked by them', () => {
    const m = view({ blocked: { me: false, reported: false, peerFirst: 'Alex', peerFull: 'Alex Rivera', lessons: 'sessions' } }, strangerItems)
    expect(m).toContain('You can’t write to Alex. Booked sessions stay on the calendar.')
    expect(m).not.toContain('data-log="chat.unblock"')
  })

  it('dots a folded run when the chat needs an answer and one inside can be answered', () => {
    const upd = (id: string, at: string, action: { label: string; path: string | null } | null): Item => item({
      id, kind: 'system', senderName: '', body: '', createdAt: at,
      update: { kind: 'booking_confirmed', title: 'Booking confirmed', bookingId: null, registrationId: null },
      updateAction: action,
    })
    const run = [upd('u1', '2026-12-02T10:00:00.000Z', null), upd('u2', '2026-12-02T11:00:00.000Z', { label: 'Got it', path: null })]
    const dotted = view({ needsAction: true }, run)
    expect(dotted).toContain('2 updates')
    expect(dotted).toContain('aria-label="Needs your answer"')
    expect(view({ needsAction: true }, [upd('u1', '2026-12-02T10:00:00.000Z', null), upd('u2', '2026-12-02T11:00:00.000Z', null)])).not.toContain('aria-label="Needs your answer"')
    expect(view({ needsAction: false }, run)).not.toContain('aria-label="Needs your answer"')
    const answered = [upd('u1', '2026-12-02T10:00:00.000Z', null), upd('u2', '2026-12-02T11:00:00.000Z', { label: 'Got it', path: '/b/bkg_1' })]
    expect(view({ needsAction: true }, answered)).not.toContain('aria-label="Needs your answer"')
    const cant = [upd('u1', '2026-12-02T10:00:00.000Z', null), item({
      id: 'u2', kind: 'system', senderName: '', body: '', createdAt: '2026-12-02T11:00:00.000Z',
      update: { kind: 'booking_invite', title: 'Alex invited you', bookingId: null, registrationId: null },
      updateAction: { label: 'OK', path: null }, updateSecondAction: { label: 'Can’t make it', path: null },
    })]
    expect(view({ needsAction: true }, cant)).toContain('aria-label="Needs your answer"')
  })

  it('shows the asker’s initials beside a join card when the sender name is empty', () => {
    const raw = {
      requestId: 'bkg_ken', version: 'v_r1', requestedAt: '2026-11-30T23:10:00.000Z', state: 'open',
      player: { playerId: 'ply_ken', name: 'Ken Ito' }, askedBy: { userId: 'usr_ken', name: 'Ken Ito' },
      klass: { sessionId: 'ses_1', title: 'Saturday Match Play', startsAt: '2026-12-05T19:00:00.000Z', endsAt: '2026-12-05T20:30:00.000Z', priceCents: 4500, spotsLeft: 1, capacity: 8, booked: 7 },
      allowed: ['accept', 'decline'],
    }
    const joinMsg = (id: string, at: string): Item => item({
      id, kind: 'system', senderName: '', senderPhotoUrl: null, body: 'Ken asks to join', createdAt: at,
      update: { kind: 'join_request', title: 'Ken asks to join', bookingId: null, registrationId: null, join: raw },
    })
    const m = view({ coachView: true }, [joinMsg('j1', '2026-12-02T10:00:00.000Z'), joinMsg('j2', '2026-12-02T11:00:00.000Z')])
    expect(m).toContain('Ken asks to join')
    expect(m).toContain('>KI<')
  })
})
