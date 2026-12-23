import { describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { TodoItem as Item, TodoThread as Thread } from '@/api/types.gen'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const { TodoThreadView, TodoRow } = await import('@/components/todo/todo-thread')
const { TodoDetail } = await import('@/components/todo/todo-detail')
const { TodoPin } = await import('@/components/todo/todo-pin')
const { performTodoAction } = await import('@/components/todo/todo-actions')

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
const html = (t: Thread) => renderToStaticMarkup(createElement(TodoThreadView, { thread: t, timeZone: TZ }))

describe('the Web To do thread rows', () => {
  it('renders open items in the order given with title, context and time, a static 22pt circle, at most two buttons, and the count', () => {
    const m = html(thread([item('a'), item('b')], []))
    expect(m.indexOf('Title a')).toBeLessThan(m.indexOf('Title b'))
    expect(m).toContain('Context a')
    expect(m).toContain('<time dateTime="2026-12-01T18:00:00.000Z"')
    expect(m).toContain('h-[22px] w-[22px]')
    expect(m).toContain('border-2 border-emerald-pearl-jade-mint')
    expect(m).toContain('aria-label="Completes when its action is finished"')
    expect(m).toContain('>Open <span aria-live="polite"')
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
    const pendingRow = renderToStaticMarkup(createElement('ol', null, createElement(TodoRow, { item: item('p', { pending: 'Reminder sent to Dave · still waiting' }), timeZone: TZ })))
    expect(pendingRow).toContain('Reminder sent to Dave · still waiting')
    expect(pendingRow).not.toContain('Context p')
    const empty = html(thread([], []))
    expect(empty).toContain('You’re all caught up.')
    expect(empty).toContain('No completed items yet.')
    expect(empty).toContain('>Done (0)</span>')
  })

  it('links every row to its details screen under Chat and keeps the thread under /messages', () => {
    const m = html(thread([item('inv:1')], []))
    expect(m).toContain('href="/messages/todo/inv%3A1"')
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
  const deps = () => ({ push: vi.fn(), invoke: vi.fn().mockResolvedValue({ message: 'Declined.' }), success: vi.fn(), failure: vi.fn() })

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
})
