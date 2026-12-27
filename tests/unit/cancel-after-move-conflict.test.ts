import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { MoveAnswer, MoveBookingState, MoveCard } from '@/lib/moves-api'

const hooks = vi.hoisted(() => ({ store: [] as unknown[], at: 0 }))
const ui = vi.hoisted(() => ({ send: vi.fn(), push: vi.fn(), refresh: vi.fn(), success: vi.fn(), error: vi.fn() }))
vi.mock('react', async (load) => ({
  ...(await load<typeof import('react')>()),
  useState: (initial: unknown) => {
    const i = hooks.at++
    if (!(i in hooks.store)) hooks.store[i] = typeof initial === 'function' ? (initial as () => unknown)() : initial
    return [hooks.store[i], (value: unknown) => { hooks.store[i] = value }]
  },
}))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: ui.push, refresh: ui.refresh }) }))
vi.mock('sonner', () => ({ toast: { success: ui.success, error: ui.error } }))
vi.mock('@/lib/client/actions', () => ({ send: ui.send, useAction: () => ({ run: async () => undefined, pending: false }) }))

const { CantMakeItForm } = await import('@/app/(public)/moves/[changeId]/cant-make-it/cant-make-it-form')
const { ApiError } = await import('@/lib/api')

type Child = [id: string, answer: MoveAnswer | 'cant', state?: MoveBookingState]
const NAMES: Record<string, string> = { ply_noah: 'Noah Kim', ply_leo: 'Leo Kim' }
function moved(version: string, children: Child[], newer = false): MoveCard {
  const at = { startsAt: '2026-12-02T00:30:00.000Z', endsAt: '2026-12-02T02:00:00.000Z', place: 'Fremont Tennis Center' }
  return {
    changeId: 'chg_1', version, kind: 'class', askedBy: 'coach', askedByName: 'Alex Rivera', state: 'applied', appliedBy: 'move_now', endReason: null, endedBy: null, replacedBy: null, reason: null, note: null, ifDeclined: null, answerBy: at.startsAt, coachAnswer: null,
    dates: [{ sessionId: 'ses_1', title: 'Junior Development', timezone: 'America/Los_Angeles', kind: 'group', changes: ['time'], state: 'moved', old: at, new: at,
      bookings: children.map(([playerId, , state = 'booked']) => ({ bookingId: `bkg_${playerId.slice(4)}`, playerId, state, ifMoves: { freeCancelUntil: at.startsAt, chargeAt: null, chargedAtOnce: false }, back: { totalCents: 3500, lines: [{ way: 'coach_sends', method: 'venmo', priceCents: 3500, cardFeeCents: 0, lessons: 0 }] }, clashes: [] })) }],
    players: children.map(([playerId, answer, state = 'booked']) => ({ playerId, name: NAMES[playerId]!, family: null, answer: answer as MoveAnswer, allowed: answer === 'told' && state === 'booked' && !newer ? ['ok', 'cant_make_it'] : [] })),
    counts: { accepted: 0, declined: 0, pending: 0, total: children.length }, allowed: [],
  }
}

type Props = Parameters<typeof CantMakeItForm>[0]
type Tapped = { children?: ReactNode; onClick?: () => unknown; href?: string; disabled?: boolean }
function page(initial: MoveCard, over: Partial<Props> = {}) {
  const props: Props = { initial, token: null, playerId: null, returnTo: '/messages/todo', ...over }
  const own = () => { hooks.at = 0; hooks.store.length = Math.min(hooks.store.length, 7); return CantMakeItForm(props) }
  const taps = () => {
    const found: { label: string; props: Tapped }[] = []
    const walk = (node: ReactNode): void => {
      if (Array.isArray(node)) return node.forEach(walk)
      if (!isValidElement(node)) return
      const at = node as ReactElement<Tapped>
      if (at.props.onClick || at.props.href) found.push({ label: String(at.props.children), props: at.props })
      walk(at.props.children)
    }
    walk(own())
    return found
  }
  return {
    shows: () => renderToStaticMarkup(createElement('main', null, own())).replace(/<[^>]+>/g, '|').replace(/&#x27;|’/g, '\'').replace(/\|[|\s]*/g, '|').replace(/^\||\|$/g, ''),
    links: () => taps().filter((one) => one.props.href).map((one) => `${one.label} ${one.props.href}`),
    buttons: () => taps().filter((one) => one.props.onClick).map((one) => `${one.label}${one.props.disabled ? ' (off)' : ''}`),
    tap: async (label: string) => { await taps().find((one) => one.label === label)!.props.onClick!() },
  }
}
const refused = (card: MoveCard | null, reason = 'request_ended') => new ApiError('This request already ended.', 409, 'conflict', { reason, ...(card ? { card } : {}) })
const CHANGED = 'What changed|This booking changed in the meantime. Nothing was cancelled.'

beforeEach(() => {
  hooks.store.length = 0
  for (const one of Object.values(ui)) one.mockReset()
})

describe('somebody was faster while the page was open', () => {
  it('says what changed and never offers to cancel twice once the other parent cancelled', async () => {
    const form = page(moved('v_1', [['ply_noah', 'told']]))
    expect(form.buttons()).toContain('Cancel spot')
    for (const now of [['ply_noah', 'told', 'cancelled'], ['ply_noah', 'cant', 'off']] as Child[]) {
      hooks.store.length = 0
      ui.send.mockReset().mockRejectedValueOnce(refused(moved('v_2', [now])))
      await form.tap('Cancel spot')
      expect(form.shows()).toBe(`${CHANGED}|Back`)
      expect(form.links()).toEqual(['Back /messages/todo'])
      expect(form.buttons()).toEqual([])
      expect(ui.send).toHaveBeenCalledTimes(1)
    }
    expect(ui.push).not.toHaveBeenCalled()
    expect(ui.success).not.toHaveBeenCalled()
  })
  it('leads on to the ordinary question when the coach moved it again', async () => {
    const form = page(moved('v_1', [['ply_noah', 'told']]))
    ui.send.mockRejectedValueOnce(refused(moved('v_1', [['ply_noah', 'told']], true)))
    await form.tap('Cancel spot')
    expect(form.shows()).toBe(`${CHANGED}|Cancel|Back`)
    expect(form.links()).toEqual(['Cancel /b/bkg_noah?ask=cancel&from=%2Fmessages%2Ftodo#cancel', 'Back /messages/todo'])
    expect(form.buttons()).toEqual([])
  })
  it('keeps the other child, by the question for him or by the list', async () => {
    const both = page(moved('v_1', [['ply_noah', 'told'], ['ply_leo', 'told']]))
    await both.tap('Both')
    ui.send.mockRejectedValueOnce(refused(moved('v_2', [['ply_noah', 'cant', 'off'], ['ply_leo', 'told']]), 'players_changed'))
    await both.tap('Cancel spots')
    expect(both.shows()).toContain(`Cancel Leo's spot in Junior Development?|`)
    expect(both.shows()).toContain(CHANGED)
    ui.send.mockResolvedValueOnce({})
    await both.tap('Cancel spot')
    expect(ui.send.mock.calls.map(([, wish]) => (wish as { body: { version: string; playerIds: string[] } }).body).map((body) => [body.version, body.playerIds])).toEqual([['v_1', ['ply_noah', 'ply_leo']], ['v_2', ['ply_leo']]])

    hooks.store.length = 0
    const one = page(moved('v_1', [['ply_noah', 'told'], ['ply_leo', 'told']]), { playerId: 'ply_noah' })
    ui.send.mockRejectedValueOnce(refused(moved('v_2', [['ply_noah', 'cant', 'off'], ['ply_leo', 'told']]), 'players_changed'))
    await one.tap('Cancel spot')
    expect(one.shows()).toBe(`Who isn't coming?|${CHANGED}|Leo|Back`)
  })
  it('keeps the question when nobody came off, and sends the fresh version', async () => {
    const form = page(moved('v_1', [['ply_noah', 'told']]))
    ui.send.mockRejectedValueOnce(refused(moved('v_2', [['ply_noah', 'seen']]), 'version_changed')).mockResolvedValueOnce({})
    await form.tap('Cancel spot')
    expect(form.shows()).toContain('Cancel Noah\'s spot in Junior Development?')
    expect(form.shows()).toContain(CHANGED)
    await form.tap('Cancel spot')
    expect((ui.send.mock.calls[1]![1] as { body: { version: string } }).body.version).toBe('v_2')
  })
})

describe('when it went through', () => {
  it('goes back once and stays closed for a second tap', async () => {
    const form = page(moved('v_1', [['ply_noah', 'told']]))
    ui.send.mockResolvedValueOnce(moved('v_2', [['ply_noah', 'cant', 'off']]))
    await form.tap('Cancel spot')
    expect(ui.success).toHaveBeenCalledWith('Cancelled. Alex is told.')
    expect(ui.push.mock.calls).toEqual([['/messages/todo']])
    expect(form.shows()).not.toContain('What changed')
    expect(form.buttons()).toContain('Cancel spot (off)')
  })
  it('opens again after an answer that never came', async () => {
    const form = page(moved('v_1', [['ply_noah', 'told']]))
    ui.send.mockRejectedValueOnce(new ApiError('The Vamoverse server is not answering. Try again.', 0, 'unavailable'))
    await form.tap('Cancel spot')
    expect(ui.error).toHaveBeenCalledWith('The Vamoverse server is not answering. Try again.')
    expect(form.buttons()).toContain('Cancel spot')
    expect(ui.push).not.toHaveBeenCalled()
  })
})
