import { describe, expect, it } from 'vitest'
import { GapController, type GapResponse, type GapSnapshot, type GapView } from '@/lib/calendar-gap'

const TODAY = '2026-12-04'
const start: GapSnapshot = { gapMinutes: 0, revision: 4 }

const ok = (data: unknown, status = 200): GapResponse => ({ status, payload: { data } })
const fail = (status: number, details?: Record<string, unknown>, message = 'Your calendar changed. Try again.'): GapResponse => ({ status, payload: { error: { message, code: 'x', details } } })
const saved = (gapMinutes: number, revision: number) => ok({ unchanged: false, gapMinutes, revision })
const days = (gapMinutes: number, revision: number) => ok({ gapMinutes, revision, days: [] })

type Call = { name: string; body: Record<string, unknown>; settle: (r: GapResponse | null) => void }

function rig(initial: GapSnapshot = start, boundary: string | null = 'b1') {
  const calls: Call[] = []
  const views: GapView[] = []
  const asked = (name: string) => (wish: object) => new Promise<GapResponse | null>((settle) => { calls.push({ name, body: { ...wish }, settle }) })
  const controller = new GapController(initial, TODAY, boundary, { save: asked('save'), read: asked('read') }, (v) => views.push(v))
  const flush = () => new Promise<void>((r) => setTimeout(r, 0))
  return { controller, calls, views, flush }
}

describe('the Time between lessons controller', () => {
  it('sends the boundary, the opened revision and today, once, and shows Saved only after an advancing changed answer', async () => {
    const { controller, calls, flush } = rig()
    const run = controller.choose(15)
    await flush()
    expect(calls).toHaveLength(1)
    expect(calls[0].name).toBe('save')
    expect(calls[0].body).toEqual({ gapMinutes: 15, revision: 4, range: { from: TODAY, to: TODAY }, chatBoundary: 'b1' })
    expect(controller.state).toMatchObject({ phase: 'saving', note: null, snapshot: start })
    calls[0].settle(saved(15, 5))
    await run
    expect(controller.state).toEqual({ snapshot: { gapMinutes: 15, revision: 5 }, phase: 'idle', note: { tone: 'saved', text: 'Saved.' } })
  })

  it('is a synchronous single-flight: two choices in the same tick, or one while saving, dispatch exactly one write', async () => {
    const { controller, calls, flush } = rig()
    const first = controller.choose(15)
    const second = controller.choose(30)
    const third = controller.choose(15)
    await flush()
    await controller.choose(30)
    expect(calls.filter((c) => c.name === 'save')).toHaveLength(1)
    calls[0].settle(saved(15, 5))
    await Promise.all([first, second, third])
    expect(calls).toHaveLength(1)
    expect(controller.state.snapshot).toEqual({ gapMinutes: 15, revision: 5 })
  })

  it('dispatches nothing for the value already in force', async () => {
    const { controller, calls } = rig({ gapMinutes: 15, revision: 4 })
    await controller.choose(15)
    expect(calls).toHaveLength(0)
    expect(controller.state.phase).toBe('idle')
  })

  it('does not select anything before the answer: the shown value stays the authoritative one while saving', async () => {
    const { controller, calls, flush } = rig()
    const run = controller.choose(30)
    await flush()
    expect(controller.state.snapshot).toEqual(start)
    calls[0].settle(fail(400, { reason: 'range_invalid' }, 'Choose 1 to 42 days.'))
    await run
    expect(controller.state).toEqual({ snapshot: start, phase: 'idle', note: { tone: 'error', text: 'Choose 1 to 42 days.' } })
  })

  it('a typed stale revision adopts the strictly newer snapshot with the conflict and never says Saved', async () => {
    const { controller, calls, views } = rig()
    const run = controller.choose(15)
    await Promise.resolve()
    calls[0].settle(fail(409, { reason: 'stale_revision', field: 'none', gapMinutes: 15, revision: 5 }))
    await run
    expect(controller.state).toEqual({ snapshot: { gapMinutes: 15, revision: 5 }, phase: 'idle', note: { tone: 'conflict', text: 'Your calendar changed. Try again.' } })
    expect(JSON.stringify(views)).not.toContain('Saved')
    expect(calls).toHaveLength(1)
  })

  it.each([
    ['a stale answer that is not newer', fail(409, { reason: 'stale_revision', gapMinutes: 15, revision: 4 })],
    ['a stale answer with an older revision', fail(409, { reason: 'stale_revision', gapMinutes: 15, revision: 2 })],
    ['a stale answer with no revision', fail(409, { reason: 'stale_revision', gapMinutes: 15 })],
    ['an unchanged success', ok({ unchanged: true, gapMinutes: 15, revision: 5 })],
    ['a changed success that did not advance', saved(15, 4)],
    ['a success for another value', saved(30, 5)],
    ['a success with an unsafe revision', saved(15, 2 ** 53)],
    ['a malformed success', ok('fine')],
    ['a server error', fail(500, undefined, 'Something went wrong.')],
    ['a transport failure', null],
  ] as const)('%s fails closed: no Saved, no second write, and the authority is reread', async (_label, answer) => {
    const { controller, calls, views, flush } = rig()
    const run = controller.choose(15)
    await flush()
    calls[0].settle(answer as GapResponse | null)
    await flush()
    expect(calls.map((c) => c.name)).toEqual(['save', 'read'])
    expect(calls[1].body).toEqual({ from: TODAY, to: TODAY, chatBoundary: 'b1' })
    expect(controller.state).toMatchObject({ phase: 'checking' })
    calls[1].settle(days(30, 6))
    await run
    expect(controller.state).toEqual({ snapshot: { gapMinutes: 30, revision: 6 }, phase: 'idle', note: { tone: 'error', text: 'Couldn’t confirm that change. Your current setting is shown.' } })
    expect(JSON.stringify(views)).not.toContain('Saved')
    expect(calls).toHaveLength(2)
  })

  it('stays locked when the reread is unusable or regresses, and Check again rereads once without any write', async () => {
    const { controller, calls, flush } = rig()
    const run = controller.choose(15)
    await flush()
    calls[0].settle(null)
    await flush()
    calls[1].settle(days(30, 3))
    await run
    expect(controller.state.phase).toBe('unconfirmed')
    expect(controller.state.snapshot).toEqual(start)
    await controller.choose(30)
    expect(calls).toHaveLength(2)
    const check = controller.check()
    const again = controller.check()
    await flush()
    expect(calls.map((c) => c.name)).toEqual(['save', 'read', 'read'])
    calls[2].settle(days(15, 7))
    await Promise.all([check, again])
    expect(controller.state).toMatchObject({ phase: 'idle', snapshot: { gapMinutes: 15, revision: 7 } })
    expect(calls).toHaveLength(3)
  })

  it('locks for good when the session or permission is lost, on the write or on the reread', async () => {
    const write = rig()
    const run = write.controller.choose(15)
    await write.flush()
    write.calls[0].settle(fail(401, { reason: 'session_changed' }, 'Please sign in again.'))
    await run
    expect(write.controller.state).toMatchObject({ phase: 'denied', snapshot: start, note: { tone: 'error', text: 'Your session changed. Go back to Calendar and open this again.' } })
    await write.controller.choose(30)
    await write.controller.check()
    expect(write.calls).toHaveLength(1)

    const read = rig()
    const second = read.controller.choose(15)
    await read.flush()
    read.calls[0].settle(null)
    await read.flush()
    read.calls[1].settle(fail(403))
    await second
    expect(read.controller.state.phase).toBe('denied')
    await read.controller.choose(30)
    expect(read.calls).toHaveLength(2)
  })

  it('discards a late result after close, and never emits then', async () => {
    const { controller, calls, views, flush } = rig()
    const run = controller.choose(15)
    await flush()
    const seen = views.length
    controller.close()
    calls[0].settle(saved(15, 5))
    await run
    expect(views).toHaveLength(seen)
    expect(controller.state).toMatchObject({ phase: 'saving', snapshot: start })
    expect(calls).toHaveLength(1)
    controller.open()
    await controller.choose(30)
    expect(calls, 'a discarded write never reopens the choices').toHaveLength(1)
  })

  it('sends a null boundary as null so the server refuses a web session that has none', async () => {
    const { controller, calls, flush } = rig(start, null)
    void controller.choose(15)
    await flush()
    expect(calls[0].body.chatBoundary).toBeNull()
  })

  it('a session switch between the write and the reread yields no snapshot and keeps the form locked', async () => {
    const { controller, calls, views, flush } = rig()
    const run = controller.choose(15)
    await flush()
    calls[0].settle(null)
    await flush()
    expect(calls[1]).toMatchObject({ name: 'read', body: { chatBoundary: 'b1' } })
    calls[1].settle(fail(401, { reason: 'session_changed' }, 'Please sign in again.'))
    await run
    expect(controller.state).toMatchObject({ phase: 'denied', snapshot: start })
    expect(JSON.stringify(views)).not.toContain('"revision":9')
    await controller.choose(30)
    await controller.check()
    expect(calls).toHaveLength(2)
  })

  it.each([
    ['null', null],
    ['an array', []],
    ['a string', 'ok'],
    ['a number', 5],
    ['a null error', { error: null }],
    ['a string error', { error: 'bad' }],
    ['a null data', { data: null }],
  ])('a write answered with %s as the parsed body never throws or leaves the view saving', async (_label, payload) => {
    for (const status of [200, 409, 400, 500]) {
      const { controller, calls, flush } = rig()
      const run = controller.choose(15)
      await flush()
      calls[0].settle({ status, payload })
      await flush()
      expect(controller.state.phase, `${status}`).toBe('checking')
      calls[1].settle({ status: 200, payload })
      await run
      expect(controller.state, `${status}`).toMatchObject({ phase: 'unconfirmed', snapshot: start })
      expect(JSON.stringify(controller.state)).not.toContain('Saved')
    }
  })

  it('a reread whose parsed body is not an object locks safely, and a sender that throws is treated as a failed call', async () => {
    const { controller, calls, flush } = rig()
    const run = controller.choose(15)
    await flush()
    calls[0].settle(null)
    await flush()
    calls[1].settle({ status: 200, payload: null })
    await run
    expect(controller.state).toMatchObject({ phase: 'unconfirmed', snapshot: start })

    const views: GapView[] = []
    const boom = new GapController(start, TODAY, 'b1', { save: () => Promise.reject(new Error('boom')), read: () => Promise.reject(new Error('boom')) }, (v) => views.push(v))
    await boom.choose(15)
    expect(boom.state).toMatchObject({ phase: 'unconfirmed', snapshot: start })
    expect(JSON.stringify(views)).not.toContain('Saved')
  })
})
