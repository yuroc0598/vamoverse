import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/lib/api'
import { ADULT_GROUP_SELECTION_MAX, classifyAdultGroupError, validGroupName, type AdultGroupPerson, type NewGroupInput } from '@/lib/adult-group'
import { createNewGroupSession, type NewGroupSession } from '@/lib/new-group-session'

const person = (id: string, name = id): AdultGroupPerson => ({ userId: id, name, username: null, photoUrl: null })
const error = (status: number, reason?: string) => new ApiError('x', status, 'err', reason ? { reason } : undefined)

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}
const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

function harness(people: AdultGroupPerson[] = [person('u1', 'Ana'), person('u2', 'Ben'), person('u3', 'Cy')]) {
  const creates: NewGroupInput[] = []
  const pending: ReturnType<typeof deferred<{ threadId: string; created: boolean }>>[] = []
  let peopleNow = people
  let peopleCalls = 0
  let ids = 0
  const open = vi.fn()
  const leave = vi.fn()
  const session: NewGroupSession = createNewGroupSession({
    api: {
      people: async () => { peopleCalls++; return { people: peopleNow } },
      create: (input) => { creates.push(input); const d = deferred<{ threadId: string; created: boolean }>(); pending.push(d); return d.promise },
    },
    mintId: () => `key-${++ids}`, open, leave,
  })
  return { session, creates, pending, open, leave, setPeople: (next: AdultGroupPerson[]) => { peopleNow = next }, peopleCalls: () => peopleCalls }
}

async function ready(h: ReturnType<typeof harness>, pick: string[] = ['u1', 'u2'], name = 'Sunday hitters') {
  h.session.start()
  await flush()
  for (const id of pick) h.session.toggle(id)
  h.session.next()
  h.session.setName(name)
}

describe('classifying a failed group write', () => {
  it('treats only a received 503 busy reason as a known rollback and everything unrecognised as unconfirmed', () => {
    expect(classifyAdultGroupError(error(503, 'adult_groups_busy'))).toBe('busy_rollback')
    expect(classifyAdultGroupError(error(503, 'deletion_busy'))).toBe('busy_rollback')
    for (const bad of [error(503), error(503, 'other'), error(500), error(502), error(504), new TypeError('network'), new Error('x'), 'boom', null]) expect(classifyAdultGroupError(bad), String(bad)).toBe('uncertain')
    expect(classifyAdultGroupError(error(409, 'request_closed'))).toBe('closed')
    for (const reason of ['still_running', 'outcome_unknown', 'key_reused']) expect(classifyAdultGroupError(error(409, reason))).toBe('uncertain')
    expect(classifyAdultGroupError(error(404, 'not_found'))).toBe('selection_gone')
    expect(classifyAdultGroupError(error(403, 'adult_groups_unavailable'))).toBe('unavailable')
    for (const status of [400, 403, 409, 429]) expect(classifyAdultGroupError(error(status, status === 409 ? 'request_reused' : undefined))).toBe('refused')
  })

  it('accepts a trimmed name of 1 to 60 characters', () => {
    expect(validGroupName('  Sunday hitters ')).toBe('Sunday hitters')
    expect(validGroupName('   ')).toBeNull()
    expect(validGroupName('')).toBeNull()
    expect(validGroupName('a'.repeat(60))).toBe('a'.repeat(60))
    expect(validGroupName('a'.repeat(61))).toBeNull()
  })
})

describe('the New group draft', () => {
  it('cannot advance with nothing selected, shows an explicit empty state and still cancels', async () => {
    const h = harness([])
    h.session.start()
    await flush()
    expect(h.session.getState().people).toEqual({ status: 'ready', people: [] })
    h.session.next()
    expect(h.session.getState().step).toBe('pick')
    h.session.cancel()
    expect(h.leave).toHaveBeenCalledTimes(1)
    expect(h.creates).toHaveLength(0)
  })

  it('selects only listed people, counts them in order, and caps the selection below the 100-member limit', async () => {
    const many = Array.from({ length: 120 }, (_, i) => person(`u${i}`))
    const h = harness(many)
    h.session.start()
    await flush()
    h.session.toggle('stranger')
    expect(h.session.getState().selected).toEqual([])
    for (const p of many) h.session.toggle(p.userId)
    expect(h.session.getState().selected).toHaveLength(ADULT_GROUP_SELECTION_MAX)
    h.session.toggle('u0')
    expect(h.session.getState().selected).toHaveLength(ADULT_GROUP_SELECTION_MAX - 1)
  })

  it('keeps the selection and the name when going Back and Continue again, and never creates by navigating', async () => {
    const h = harness()
    await ready(h)
    h.session.back()
    expect(h.session.getState()).toMatchObject({ step: 'pick', selected: ['u1', 'u2'], name: 'Sunday hitters' })
    h.session.toggle('u3')
    h.session.next()
    expect(h.session.getState()).toMatchObject({ step: 'name', selected: ['u1', 'u2', 'u3'], name: 'Sunday hitters' })
    expect(h.creates).toHaveLength(0)
  })

  it('refuses to create without a valid name or at the picker', async () => {
    const h = harness()
    h.session.start()
    await flush()
    h.session.toggle('u1')
    h.session.create()
    h.session.next()
    h.session.setName('   ')
    h.session.create()
    expect(h.creates).toHaveLength(0)
    expect(h.session.getState().notice).toBe('name_missing')
    h.session.setName('Weekend')
    expect(h.session.getState().notice).toBeNull()
    h.session.setName('x'.repeat(80))
    expect(h.session.getState().name).toHaveLength(60)
  })

  it('cancels from either step with no create request', async () => {
    const h = harness()
    await ready(h)
    h.session.cancel()
    h.session.back()
    h.session.cancel()
    expect(h.leave).toHaveBeenCalledTimes(2)
    expect(h.creates).toHaveLength(0)
  })

  it('sends exactly one create for a double submit and opens the one thread on success', async () => {
    const h = harness()
    await ready(h)
    h.session.create()
    h.session.create()
    expect(h.creates).toEqual([{ requestId: 'key-1', name: 'Sunday hitters', userIds: ['u1', 'u2'] }])
    expect(h.session.getState().phase).toBe('sending')
    h.session.cancel()
    h.session.setName('Other')
    expect(h.leave).not.toHaveBeenCalled()
    expect(h.session.getState().name).toBe('Sunday hitters')
    h.pending[0].resolve({ threadId: 'thr_1', created: true })
    await flush()
    expect(h.open).toHaveBeenCalledExactlyOnceWith('thr_1')
  })

  it('does not open a thread for a result that arrives after the screen was left or the account changed', async () => {
    const h = harness()
    await ready(h)
    h.session.create()
    h.session.dispose()
    h.pending[0].resolve({ threadId: 'thr_1', created: true })
    await flush()
    expect(h.open).not.toHaveBeenCalled()
  })

  it('keeps the draft editable after a definite refusal, reuses the key for the same payload and mints a new one only for an edited payload', async () => {
    const h = harness()
    await ready(h)
    h.session.create()
    h.pending[0].reject(error(400))
    await flush()
    expect(h.session.getState()).toMatchObject({ phase: 'refused', name: 'Sunday hitters', selected: ['u1', 'u2'], locked: false })
    h.session.create()
    expect(h.creates[1]).toEqual(h.creates[0])
    h.pending[1].reject(error(503, 'adult_groups_busy'))
    await flush()
    expect(h.session.getState().phase).toBe('refused')
    h.session.setName('Sunday hitters B')
    h.session.create()
    expect(h.creates[2]).toEqual({ requestId: 'key-2', name: 'Sunday hitters B', userIds: ['u1', 'u2'] })
  })

  it('refreshes eligibility, returns to the picker and requires review when a selection is no longer available', async () => {
    const h = harness()
    await ready(h, ['u1', 'u2'])
    h.setPeople([person('u1', 'Ana'), person('u3', 'Cy')])
    h.session.create()
    h.pending[0].reject(error(404, 'not_found'))
    await flush()
    const state = h.session.getState()
    expect(state).toMatchObject({ step: 'pick', phase: 'editing', notice: 'selection_gone', selected: ['u1'], name: 'Sunday hitters' })
    expect(h.peopleCalls()).toBe(2)
    h.session.next()
    expect(h.session.getState()).toMatchObject({ step: 'name', notice: null })
    h.session.create()
    expect(h.creates[1]).toEqual({ requestId: 'key-2', name: 'Sunday hitters', userIds: ['u1'] })
  })

  it('after an unconfirmed outcome locks the draft and offers only the identical retry with the same key, or an explicit discard', async () => {
    const h = harness()
    await ready(h)
    h.session.create()
    h.pending[0].reject(new TypeError('network'))
    await flush()
    expect(h.session.getState()).toMatchObject({ phase: 'uncertain', locked: true })
    h.session.setName('Edited')
    h.session.toggle('u3')
    h.session.back()
    h.session.next()
    h.session.create()
    h.session.cancel()
    expect(h.session.getState()).toMatchObject({ name: 'Sunday hitters', selected: ['u1', 'u2'], step: 'name' })
    expect(h.creates).toHaveLength(1)
    expect(h.leave).not.toHaveBeenCalled()
    h.session.retry()
    expect(h.creates).toHaveLength(2)
    expect(h.creates[1]).toEqual(h.creates[0])
    h.pending[1].reject(error(404, 'not_found'))
    await flush()
    expect(h.session.getState()).toMatchObject({ phase: 'uncertain', locked: true, retryable: false, step: 'name' })
    h.session.retry()
    expect(h.creates).toHaveLength(2)
  })

  it('opens the one thread when the identical retry succeeds, replaying nothing else', async () => {
    const h = harness()
    await ready(h)
    h.session.create()
    h.pending[0].reject(error(504))
    await flush()
    h.session.retry()
    h.session.retry()
    expect(h.creates).toHaveLength(2)
    expect(h.creates[1]).toEqual(h.creates[0])
    h.pending[1].resolve({ threadId: 'thr_9', created: false })
    await flush()
    expect(h.open).toHaveBeenCalledExactlyOnceWith('thr_9')
    expect(h.creates).toHaveLength(2)
  })

  it('starts a genuinely new draft with a new key only on an explicit discard', async () => {
    const h = harness()
    await ready(h)
    h.session.create()
    h.pending[0].reject(error(502))
    await flush()
    h.session.discard()
    expect(h.session.getState()).toMatchObject({ step: 'pick', selected: [], name: '', phase: 'editing', locked: false, requestId: 'key-2' })
    await flush()
    h.session.toggle('u1')
    h.session.next()
    h.session.setName('Fresh')
    h.session.create()
    expect(h.creates[1]).toEqual({ requestId: 'key-2', name: 'Fresh', userIds: ['u1'] })
  })

  it('tolerates the switch being off: the picker says groups are unavailable and offers no retry', async () => {
    const h = createNewGroupSession({
      api: { people: async () => { throw error(403, 'adult_groups_unavailable') }, create: async () => { throw new Error('unreachable') } },
      mintId: () => 'k', open: vi.fn(), leave: vi.fn(),
    })
    h.start()
    await flush()
    expect(h.getState().people).toEqual({ status: 'failed', unavailable: true })
  })

  it('shows the creation-unavailable refusal as a definite state with no Retry, keeps the draft and never creates again by itself', async () => {
    const h = harness()
    await ready(h)
    h.session.create()
    h.pending[0].reject(error(403, 'adult_groups_unavailable'))
    await flush()
    expect(h.session.getState()).toMatchObject({ phase: 'unavailable', locked: false, retryable: false, name: 'Sunday hitters', selected: ['u1', 'u2'] })
    h.session.create()
    h.session.retry()
    expect(h.creates).toHaveLength(1)
  })

  it('offers Retry only while the same request can be retried: a closed key or a definite answer to a retry hides it', async () => {
    const closed = harness()
    await ready(closed)
    closed.session.create()
    closed.pending[0].reject(new TypeError('network'))
    await flush()
    expect(closed.session.getState().retryable).toBe(true)
    closed.session.retry()
    closed.pending[1].reject(error(409, 'request_closed'))
    await flush()
    expect(closed.session.getState()).toMatchObject({ phase: 'uncertain', locked: true, retryable: false })
    closed.session.retry()
    expect(closed.creates).toHaveLength(2)
    const definite = harness()
    await ready(definite)
    definite.session.create()
    definite.pending[0].reject(error(504))
    await flush()
    definite.session.retry()
    definite.pending[1].reject(error(404, 'not_found'))
    await flush()
    expect(definite.session.getState()).toMatchObject({ phase: 'uncertain', retryable: false, step: 'name' })
    definite.session.discard()
    expect(definite.session.getState()).toMatchObject({ phase: 'editing', locked: false, retryable: false, step: 'pick' })
  })
})
