import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { inviteLessonMaya } from './invite-card-data'

const hooks = vi.hoisted(() => ({ store: [] as unknown[], at: 0, effects: [] as (() => unknown)[] }))
const ui = vi.hoisted(() => ({ send: vi.fn(), request: vi.fn(), accept: vi.fn(), push: vi.fn(), refresh: vi.fn(), success: vi.fn(), error: vi.fn(), assign: vi.fn(), actions: [] as unknown[][] }))
const place = vi.hoisted(() => ({ pathname: '/messages/todo', search: '' }))
vi.mock('react', async (load) => {
  const once = (make: () => unknown) => {
    const i = hooks.at++
    if (!(i in hooks.store)) hooks.store[i] = make()
    return i
  }
  return {
    ...(await load<typeof import('react')>()),
    useState: (initial: unknown) => {
      const store = hooks.store
      const i = once(() => (typeof initial === 'function' ? (initial as () => unknown)() : initial))
      return [store[i], (value: unknown) => { store[i] = typeof value === 'function' ? (value as (before: unknown) => unknown)(store[i]) : value }]
    },
    useRef: (current: unknown) => hooks.store[once(() => ({ current }))],
    useMemo: (make: () => unknown) => make(),
    useEffect: (run: () => unknown) => { once(() => hooks.effects.push(run)) },
  }
})
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: ui.push, refresh: ui.refresh }) }))
vi.mock('sonner', () => ({ toast: { success: ui.success, error: ui.error } }))
vi.mock('@/lib/client/actions', () => ({ send: ui.send, sendRequest: ui.request, useAction: (...args: unknown[]) => { ui.actions.push(args); return { run: async () => undefined, pending: false } } }))
vi.mock('@/lib/client/waitlist-calls', () => ({ acceptInviteWish: ui.accept, declineInviteWish: vi.fn() }))

const { InviteCard } = await import('@/components/chat/invite-card')
const { InviteAcceptSheet, toSheetInvite } = await import('@/components/invite-sheet')
const { TodoActions } = await import('@/components/todo/todo-actions')
const { BookingActions } = await import('@/app/(public)/b/[id]/booking-actions')
const { askForLevel } = await import('@/lib/client/level-missing')
const { acceptInvite } = await import('@/api/sdk.gen')
const { ApiError } = await import('@/lib/api')

type Tapped = { children?: ReactNode; onClick?: () => unknown; disabled?: boolean }
const words = (node: ReactNode): string => (Array.isArray(node) ? node.map(words).join('') : isValidElement(node) ? words((node as ReactElement<Tapped>).props.children) : typeof node === 'string' ? node : '')
function mount<P>(Component: (props: P) => ReactNode, props: P) {
  const store: unknown[] = []
  const taps = () => {
    Object.assign(hooks, { store, at: 0 })
    const found: { label: string; props: Tapped }[] = []
    const walk = (node: ReactNode): void => {
      if (Array.isArray(node)) return node.forEach(walk)
      if (!isValidElement(node)) return
      const at = node as ReactElement<Tapped>
      if (at.props.onClick) found.push({ label: words(at.props.children), props: at.props })
      walk(at.props.children)
    }
    walk(Component(props))
    return found
  }
  return {
    ready: async () => { taps(); for (const run of hooks.effects.splice(0)) run(); await vi.waitFor(() => expect(taps().filter((one) => one.props.disabled)).toEqual([])) },
    tap: async (label: string) => { await taps().find((one) => one.label === label)!.props.onClick!(); await new Promise((done) => setTimeout(done, 0)) },
  }
}

const NO_LEVEL = new ApiError('Add a rating or level to Sky Demo’s profile first.', 403, 'forbidden', { reason: 'rating_or_tier_missing', playerId: 'ply_sky' })
const ENDED = new ApiError('This invite ended.', 409, 'conflict', { reason: 'offer_expired' })
const free = { ...inviteLessonMaya(), priceCents: 0 }
const weekly = { ...inviteLessonMaya(), days: [{ date: '2026-12-04', label: 'Thu, Dec 3' }, { date: '2026-12-11', label: 'Thu, Dec 10' }] }
const detail = { invite: { payOptions: [{ method: 'cash', cardTiming: null, priceCents: 9000, processingFeeCents: 0, totalCents: 9000 }] }, prepaidLessonsLeft: 0, howToPay: null, cancelTerms: null, session: null }
const chat = (invite: typeof free) => mount(InviteCard, { invite, isCoach: false, timeZone: 'America/Los_Angeles', viewInvitePath: '/b/bkg_1' })
const todo = (invite: typeof free, action: object = { path: '/b/bkg_1' }) => mount(TodoActions, { item: { id: 'todo_1', title: 'Private lesson', invite, days: invite.days, actions: [{ key: 'accept', label: 'Accept', ...action }] } as never })
const sheet = (invite: typeof free) => mount(InviteAcceptSheet, { invite: { ...toSheetInvite(invite), ...(invite.days ? { days: invite.days } : {}) }, onClose: ui.refresh })

beforeEach(() => {
  for (const one of [ui.send, ui.request, ui.accept, ui.push, ui.refresh, ui.success, ui.error, ui.assign]) one.mockReset()
  ui.actions.length = 0
  Object.assign(place, { pathname: '/messages/todo', search: '' })
  vi.stubGlobal('window', { location: Object.assign(place, { assign: ui.assign }), scrollTo: () => {} })
})
const nothingElse = () => { for (const one of [ui.error, ui.push, ui.refresh, ui.success]) expect(one).not.toHaveBeenCalled() }

describe('an invited person without a level taps Accept', () => {
  it('leads from the card in Chat to the level, and back to this chat', async () => {
    Object.assign(place, { pathname: '/messages/con_1', search: '?from=todo' })
    ui.send.mockRejectedValueOnce(NO_LEVEL)
    await chat(free).tap('Accept')
    expect(ui.assign.mock.calls).toEqual([['/level?add=1&next=%2Fmessages%2Fcon_1%3Ffrom%3Dtodo']])
    expect(ui.send).toHaveBeenCalledTimes(1)
    nothingElse()
  })
  it('leads from To do to the level and back, with a price at once, with a request, or for nothing', async () => {
    ui.send.mockRejectedValueOnce(NO_LEVEL)
    await todo(free).tap('Accept')
    ui.request.mockRejectedValueOnce(NO_LEVEL)
    await todo(weekly, { request: { method: 'POST', path: '/v1/bookings/bkg_1/accept-invite', body: { allInSeries: true } } }).tap('Accept')
    expect(ui.assign.mock.calls).toEqual([['/level?add=1&next=%2Fmessages%2Ftodo'], ['/level?add=1&next=%2Fmessages%2Ftodo']])
    nothingElse()
  })
  it.each([['one lesson', inviteLessonMaya(), 'Pay at court'], ['every week', weekly, 'Confirm all 2 lessons']] as const)('leads from the sheet with the price to the level: %s', async (_, invite, button) => {
    ui.send.mockImplementation(async (operation: { name?: string }) => (operation.name === 'getBooking' ? detail : operation.name === 'getSignedIn' ? { playerId: 'ply_sky' } : null))
    ui.accept.mockRejectedValueOnce(NO_LEVEL)
    const open = sheet(invite as typeof free)
    await open.ready()
    await open.tap(button)
    expect(ui.accept).toHaveBeenCalledTimes(1)
    expect(ui.assign.mock.calls).toEqual([['/level?add=1&next=%2Fmessages%2Ftodo']])
    nothingElse()
  })
  it('leads from the booking to the level', () => {
    Object.assign(place, { pathname: '/b/bkg_1', search: '?t=abc' })
    mount(BookingActions, { bookingId: 'bkg_1', token: 'abc', status: 'invited', card: 'none', cancelSummary: null, canCancel: false, cancelLabel: 'Cancel' } as never).tap('Accept').catch(() => undefined)
    const [, options] = ui.actions.find(([operation]) => operation === acceptInvite) as [unknown, { quiet: { reason: string; onRefused: () => void } }]
    expect(options.quiet.reason).toBe('rating_or_tier_missing')
    options.quiet.onRefused()
    expect(ui.assign.mock.calls).toEqual([['/level?add=1&next=%2Fb%2Fbkg_1%3Ft%3Dabc']])
  })
})

describe('every other refusal', () => {
  it('stays what it was: said in place, nobody is sent away', async () => {
    ui.send.mockRejectedValue(ENDED)
    await chat(free).tap('Accept')
    await todo(free).tap('Accept')
    ui.request.mockRejectedValueOnce(ENDED)
    await todo(weekly, { request: { method: 'POST', path: '/v1/bookings/bkg_1/accept-invite', body: {} } }).tap('Accept')
    expect(ui.error.mock.calls).toEqual([['This invite ended.'], ['This invite ended.'], ['This invite ended.']])
    for (const other of [new Error('offline'), new ApiError('No.', 403, 'forbidden', { reason: 'not_eligible' }), null]) expect(askForLevel(other)).toBe(false)
    expect(ui.assign).not.toHaveBeenCalled()
  })
})
