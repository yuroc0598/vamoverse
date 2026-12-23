import { describe, expect, it } from 'vitest'
import { ApiError } from '@/lib/api'
import { GROUP_REPORT_COPY as C } from '@/lib/format'
import { GROUP_REPORT_REASONS as SERVER_REASONS } from '@/server/modules/messaging/reports'
import {
  canSendGroupReport,
  classifyGroupReportError,
  createViewGate,
  GROUP_REPORT_REASONS,
  groupReportEffects,
  groupReportLocked,
  groupReportReducer,
  groupReportSaved,
  initialGroupReportState,
  settleGroupReport,
  submitGroupReport,
  type GroupReportOutcome,
  type GroupReportSink,
  type GroupReportAction,
  type GroupReportSend,
  type GroupReportState,
} from '@/lib/group-report'

const fail = (code: string, status: number, reason?: string) => new ApiError('x', status, code, reason ? { reason } : undefined)

const run = (actions: GroupReportAction[], from: GroupReportState = initialGroupReportState) => actions.reduce(groupReportReducer, from)

describe('the approved group report copy and wire values', () => {
  it('keeps the exact copy and reason wire values', () => {
    expect(GROUP_REPORT_REASONS).toEqual(['spam', 'harassment', 'other'])
    expect([...GROUP_REPORT_REASONS]).toEqual([...SERVER_REASONS])
    expect(C.reasons).toEqual({ spam: 'Spam', harassment: 'Harassment', other: 'Something else' })
    expect(C.row).toBe('Report')
    expect(C.title).toBe('Report')
    expect(C.confirmTitle).toBe('Send report?')
    expect(C.confirmBody).toBe('This sends a report about this group for review. It won’t block anyone.')
    expect(C.confirm).toBe('Report')
    expect(C.back).toBe('Back')
    expect(C.saved).toBe('Report saved.')
    expect(C.retryable).toBe('Couldn’t send the report. Try again.')
    expect(C.failed).toBe('Couldn’t send the report.')
    expect(C.unknown).toBe('We couldn’t confirm whether the report was sent.')
  })
})

describe('classifying a failed report', () => {
  it('treats only an envelope code with its matching status as a definite failure', () => {
    expect(classifyGroupReportError(fail('rate_limited', 429))).toBe('retryable')
    expect(classifyGroupReportError(fail('unauthorized', 401))).toBe('signIn')
    expect(classifyGroupReportError(fail('bad_request', 400))).toBe('refused')
    expect(classifyGroupReportError(fail('invalid_input', 422))).toBe('refused')
    expect(classifyGroupReportError(fail('bad_request', 400, 'not_group'))).toBe('refused')
    expect(classifyGroupReportError(fail('forbidden', 403, 'group_admin'))).toBe('refused')
    expect(classifyGroupReportError(fail('not_found', 404))).toBe('refused')
  })

  it('treats every other outcome as unknown, never as a definite failure', () => {
    for (const status of [500, 502, 503, 504]) expect(classifyGroupReportError(fail('internal', status))).toBe('unknown')
    expect(classifyGroupReportError(fail('unavailable', 503))).toBe('unknown')
    expect(classifyGroupReportError(fail('internal', 500))).toBe('unknown')
    expect(classifyGroupReportError(fail('internal', 403))).toBe('unknown')
    expect(classifyGroupReportError(fail('internal', 404))).toBe('unknown')
    expect(classifyGroupReportError(fail('internal', 429))).toBe('unknown')
    expect(classifyGroupReportError(fail('forbidden', 404))).toBe('unknown')
    expect(classifyGroupReportError(fail('not_found', 200))).toBe('unknown')
    expect(classifyGroupReportError(fail('conflict', 409))).toBe('unknown')
    expect(classifyGroupReportError(new TypeError('Failed to fetch'))).toBe('unknown')
    expect(classifyGroupReportError(new DOMException('aborted', 'AbortError'))).toBe('unknown')
    expect(classifyGroupReportError('boom')).toBe('unknown')
    expect(classifyGroupReportError(undefined)).toBe('unknown')
  })
})

describe('recognizing a saved report', () => {
  it('needs reported true and a boolean alreadyReported, and the empty 204 answer counts as saved', () => {
    expect(groupReportSaved(undefined)).toBe(true)
    expect(groupReportSaved({ reported: true, alreadyReported: false })).toBe(true)
    expect(groupReportSaved({ reported: true, alreadyReported: true })).toBe(true)
    for (const body of [null, 'ok', 1, {}, { reported: true }, { reported: false, alreadyReported: false }, { reported: 'true', alreadyReported: false }, { reported: true, alreadyReported: 'no' }, { data: { reported: true, alreadyReported: false } }, []]) {
      expect(groupReportSaved(body)).toBe(false)
    }
  })
})

describe('submitting through an isolated fake transport', () => {
  const sendOf = (outcome: () => Promise<unknown>): { send: GroupReportSend; calls: unknown[] } => {
    const calls: unknown[] = []
    return { calls, send: (input) => { calls.push(input); return outcome() } }
  }

  it('sends exactly the thread and the reason code, and reports saved for a first report', async () => {
    const { send, calls } = sendOf(async () => ({ reported: true, alreadyReported: false }))
    expect(await submitGroupReport(send, 'cnv_1', 'harassment')).toBe('saved')
    expect(calls).toEqual([{ threadId: 'cnv_1', reason: 'harassment' }])
  })

  it('treats a duplicate as the same success', async () => {
    const { send } = sendOf(async () => ({ reported: true, alreadyReported: true }))
    expect(await submitGroupReport(send, 'cnv_1', 'spam')).toBe('saved')
  })

  it('maps each failure and never calls the transport twice', async () => {
    const table: [() => Promise<unknown>, string][] = [
      [async () => { throw fail('rate_limited', 429) }, 'retryable'],
      [async () => { throw fail('unauthorized', 401) }, 'signIn'],
      [async () => { throw fail('forbidden', 403, 'group_admin') }, 'refused'],
      [async () => { throw fail('not_found', 404) }, 'refused'],
      [async () => { throw fail('bad_request', 400, 'not_group') }, 'refused'],
      [async () => { throw fail('internal', 500) }, 'unknown'],
      [async () => { throw fail('unavailable', 503) }, 'unknown'],
      [async () => { throw new TypeError('Failed to fetch') }, 'unknown'],
      [async () => undefined, 'saved'],
      [async () => ({ ok: true }), 'unknown'],
    ]
    for (const [outcome, want] of table) {
      const { send, calls } = sendOf(outcome)
      expect(await submitGroupReport(send, 'cnv_1', 'other')).toBe(want)
      expect(calls).toHaveLength(1)
    }
  })
})

describe('the reason and confirmation flow', () => {
  it('opens the confirmation on a reason without sending anything', () => {
    const state = run([{ type: 'choose', reason: 'spam' }])
    expect(state).toMatchObject({ reason: 'spam', confirming: true, sending: false, done: false, notice: null })
    expect(canSendGroupReport(state)).toBe(true)
  })

  it('closes on Back, Escape or dismissal with nothing sent, keeping the row to refocus', () => {
    const state = run([{ type: 'choose', reason: 'harassment' }, { type: 'back' }])
    expect(state).toMatchObject({ reason: null, returnTo: 'harassment', confirming: false, sending: false, done: false })
    expect(canSendGroupReport(state)).toBe(false)
    expect(run([{ type: 'send' }], state)).toBe(state)
    expect(run([{ type: 'back' }])).toBe(initialGroupReportState)
  })

  it('cannot send without a confirmation, and sends once', () => {
    expect(run([{ type: 'send' }])).toBe(initialGroupReportState)
    const sending = run([{ type: 'choose', reason: 'other' }, { type: 'send' }])
    expect(sending.sending).toBe(true)
    expect(run([{ type: 'send' }], sending)).toBe(sending)
    expect(run([{ type: 'choose', reason: 'spam' }], sending)).toBe(sending)
    expect(run([{ type: 'back' }], sending)).toBe(sending)
    expect(canSendGroupReport(sending)).toBe(false)
  })

  it('finishes on success and locks further reporting', () => {
    const state = run([{ type: 'choose', reason: 'spam' }, { type: 'send' }, { type: 'result', outcome: 'saved' }])
    expect(state).toMatchObject({ done: true, sending: false, confirming: false, notice: null })
    expect(groupReportLocked(state)).toBe(true)
    expect(run([{ type: 'choose', reason: 'spam' }], state)).toBe(state)
  })

  it('stays on the reasons with a retryable error after a 429 and allows a new choice', () => {
    const state = run([{ type: 'choose', reason: 'spam' }, { type: 'send' }, { type: 'result', outcome: 'retryable' }])
    expect(state).toMatchObject({ notice: 'retryable', confirming: false, sending: false, done: false, returnTo: 'spam' })
    expect(groupReportLocked(state)).toBe(false)
    expect(run([{ type: 'choose', reason: 'other' }], state)).toMatchObject({ reason: 'other', confirming: true, notice: null })
  })

  it('shows the definite failure for refusals and a lost session, and holds the reasons until verified', () => {
    for (const outcome of ['refused', 'signIn'] as const) {
      const state = run([{ type: 'choose', reason: 'other' }, { type: 'send' }, { type: 'result', outcome }])
      expect(state).toMatchObject({ notice: 'refused', confirming: false, sending: false, done: false, held: true })
      expect(groupReportLocked(state)).toBe(true)
      expect(run([{ type: 'choose', reason: 'spam' }], state)).toBe(state)
      expect(run([{ type: 'send' }], state)).toBe(state)
      expect(canSendGroupReport(state)).toBe(false)
    }
  })

  it('lets the reasons be chosen again only after a newly verified eligible page', () => {
    const held = run([{ type: 'choose', reason: 'other' }, { type: 'send' }, { type: 'result', outcome: 'refused' }])
    const verified = run([{ type: 'verified' }], held)
    expect(verified).toMatchObject({ held: false, notice: 'refused' })
    expect(groupReportLocked(verified)).toBe(false)
    expect(run([{ type: 'choose', reason: 'harassment' }], verified)).toMatchObject({ reason: 'harassment', confirming: true, notice: null, held: false })
  })

  it('does not let a verification unlock an unknown outcome, a saved report, a 429 or a send in progress', () => {
    const unknown = run([{ type: 'choose', reason: 'spam' }, { type: 'send' }, { type: 'result', outcome: 'unknown' }])
    expect(run([{ type: 'verified' }], unknown)).toBe(unknown)
    const done = run([{ type: 'choose', reason: 'spam' }, { type: 'send' }, { type: 'result', outcome: 'saved' }])
    expect(run([{ type: 'verified' }], done)).toBe(done)
    const retryable = run([{ type: 'choose', reason: 'spam' }, { type: 'send' }, { type: 'result', outcome: 'retryable' }])
    expect(retryable.held).toBe(false)
    expect(run([{ type: 'verified' }], retryable)).toBe(retryable)
    expect(run([{ type: 'verified' }], initialGroupReportState)).toBe(initialGroupReportState)
    const sending = run([{ type: 'choose', reason: 'spam' }, { type: 'send' }])
    expect(run([{ type: 'verified' }], sending)).toBe(sending)
  })

  it('offers no retry after an unknown outcome', () => {
    const state = run([{ type: 'choose', reason: 'harassment' }, { type: 'send' }, { type: 'result', outcome: 'unknown' }])
    expect(state).toMatchObject({ notice: 'unknown', confirming: false, sending: false, done: false })
    expect(groupReportLocked(state)).toBe(true)
    expect(run([{ type: 'choose', reason: 'harassment' }], state)).toBe(state)
    expect(run([{ type: 'send' }], state)).toBe(state)
    expect(canSendGroupReport(state)).toBe(false)
  })

  it('ignores a result that arrives when nothing was sending', () => {
    expect(run([{ type: 'result', outcome: 'saved' }])).toBe(initialGroupReportState)
    const open = run([{ type: 'choose', reason: 'spam' }])
    expect(run([{ type: 'result', outcome: 'saved' }], open)).toBe(open)
  })
})

describe('applying a settled result only to the view that sent it', () => {
  const sinkOf = () => {
    const seen: string[] = []
    const sink: GroupReportSink = { result: (outcome) => seen.push(`result:${outcome}`), toast: () => seen.push('toast'), push: () => seen.push('push'), refresh: () => seen.push('refresh') }
    return { seen, sink }
  }
  const deferred = () => {
    let resolve!: (value: unknown) => void
    let reject!: (error: unknown) => void
    const promise = new Promise<unknown>((res, rej) => { resolve = res; reject = rej })
    return { promise, resolve, reject }
  }

  it('maps every outcome to its effects, and to none when the view is gone', () => {
    const outcomes: GroupReportOutcome[] = ['saved', 'retryable', 'signIn', 'refused', 'unknown']
    expect(outcomes.map((o) => groupReportEffects(o, true))).toEqual([
      { dispatch: true, toast: true, push: true, refresh: false },
      { dispatch: true, toast: false, push: false, refresh: false },
      { dispatch: true, toast: false, push: false, refresh: true },
      { dispatch: true, toast: false, push: false, refresh: true },
      { dispatch: true, toast: false, push: false, refresh: false },
    ])
    for (const o of outcomes) expect(groupReportEffects(o, false)).toEqual({ dispatch: false, toast: false, push: false, refresh: false })
  })

  it('applies the effects when the view is still current', async () => {
    const { seen, sink } = sinkOf()
    const result = await settleGroupReport(async () => ({ reported: true, alreadyReported: false }), 'cnv_1', 'spam', () => true, sink)
    expect(result).toBe('saved')
    expect(seen).toEqual(['result:saved', 'toast', 'push'])
  })

  it('does nothing when the user left before a delayed success arrived', async () => {
    const { seen, sink } = sinkOf()
    const wait = deferred()
    let here = true
    const pending = settleGroupReport(() => wait.promise, 'cnv_1', 'harassment', () => here, sink)
    here = false
    wait.resolve({ reported: true, alreadyReported: false })
    expect(await pending).toBe('saved')
    expect(seen).toEqual([])
  })

  it('does nothing when the user left before a delayed refusal, so it cannot refresh whichever page is open', async () => {
    const { seen, sink } = sinkOf()
    const wait = deferred()
    let here = true
    const pending = settleGroupReport(() => wait.promise, 'cnv_1', 'other', () => here, sink)
    here = false
    wait.reject(fail('forbidden', 403, 'group_admin'))
    expect(await pending).toBe('refused')
    expect(seen).toEqual([])
  })

  it('does nothing for a delayed unknown outcome or rate limit after leaving, too', async () => {
    for (const error of [new TypeError('Failed to fetch'), fail('internal', 503), fail('rate_limited', 429)]) {
      const { seen, sink } = sinkOf()
      const wait = deferred()
      let here = true
      const pending = settleGroupReport(() => wait.promise, 'cnv_1', 'spam', () => here, sink)
      here = false
      wait.reject(error)
      await pending
      expect(seen).toEqual([])
    }
  })

  it('checks whether the view is current only after the response, not before', async () => {
    const { sink } = sinkOf()
    const wait = deferred()
    let asked = 0
    const pending = settleGroupReport(() => wait.promise, 'cnv_1', 'spam', () => { asked += 1; return true }, sink)
    expect(asked).toBe(0)
    wait.resolve({ reported: true, alreadyReported: true })
    await pending
    expect(asked).toBe(1)
  })

  it('shows one report in flight to the transport and sends the thread and reason it was opened with', async () => {
    const { sink } = sinkOf()
    const calls: unknown[] = []
    await settleGroupReport(async (input) => { calls.push(input); return { reported: true, alreadyReported: false } }, 'cnv_9', 'harassment', () => true, sink)
    expect(calls).toEqual([{ threadId: 'cnv_9', reason: 'harassment' }])
  })
})

describe('the per-view generation gate', () => {
  it('is current until the view advances, and stale after', () => {
    const gate = createViewGate()
    const current = gate.capture()
    expect(current()).toBe(true)
    gate.advance()
    expect(current()).toBe(false)
  })

  it('invalidates every earlier capture and starts fresh for a new one', () => {
    const gate = createViewGate()
    const first = gate.capture()
    gate.advance()
    const second = gate.capture()
    expect(first()).toBe(false)
    expect(second()).toBe(true)
    gate.advance()
    gate.advance()
    expect(second()).toBe(false)
    expect(gate.capture()()).toBe(true)
  })

  it('keeps gates independent of each other', () => {
    const one = createViewGate()
    const two = createViewGate()
    const held = one.capture()
    two.advance()
    expect(held()).toBe(true)
  })

  it('drives a delayed response through the real gate: a response after advance does nothing, one before it applies', async () => {
    const gate = createViewGate()
    const seen: string[] = []
    const sink: GroupReportSink = { result: (o) => seen.push(`result:${o}`), toast: () => seen.push('toast'), push: () => seen.push('push'), refresh: () => seen.push('refresh') }
    let resolve!: (value: unknown) => void
    const wait = new Promise<unknown>((res) => { resolve = res })
    const stale = settleGroupReport(() => wait, 'cnv_1', 'spam', gate.capture(), sink)
    gate.advance()
    resolve({ reported: true, alreadyReported: false })
    await stale
    expect(seen).toEqual([])
    await settleGroupReport(async () => ({ reported: true, alreadyReported: false }), 'cnv_1', 'spam', gate.capture(), sink)
    expect(seen).toEqual(['result:saved', 'toast', 'push'])
  })
})
