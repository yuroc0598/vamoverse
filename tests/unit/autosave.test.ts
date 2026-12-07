import { describe, expect, it, vi } from 'vitest'
import { createAutosave, type Failure } from '@/lib/autosave'

const gate = () => {
  let release: () => void = () => undefined
  let fail: (error: unknown) => void = () => undefined
  const done = new Promise<void>((resolve, reject) => { release = resolve; fail = reject })
  return { done, release, fail }
}
const rejected = (message: string): Failure => ({ kind: 'rejected', message })
const failed = (message: string): Failure => ({ kind: 'failed', message })

describe('a committed change writes once and says so', () => {
  it('writes the changed value, then reports Saved and keeps it', async () => {
    const persist = vi.fn(async () => undefined)
    const a = createAutosave({ initial: 'Maya', persist })
    a.edit('Maya C')
    expect(a.view()).toEqual({ value: 'Maya C', status: 'idle', message: null })
    expect(await a.commit()).toBe(true)
    expect(persist).toHaveBeenCalledTimes(1)
    expect(persist).toHaveBeenCalledWith('Maya C', 'Maya')
    expect(a.view()).toEqual({ value: 'Maya C', status: 'saved', message: null })
  })

  it('shows pending while the write is in flight', async () => {
    const g = gate()
    const a = createAutosave({ initial: 'a', persist: () => g.done })
    a.edit('b')
    const committing = a.commit()
    expect(a.view()).toEqual({ value: 'b', status: 'pending', message: null })
    g.release()
    await committing
    expect(a.view().status).toBe('saved')
  })

  it('does not write when nothing changed, including after trimming', async () => {
    const persist = vi.fn(async () => undefined)
    const a = createAutosave({ initial: 'Maya', persist, normalize: (v: string) => v.trim() })
    expect(await a.commit()).toBe(true)
    a.edit('  Maya  ')
    expect(await a.commit()).toBe(true)
    expect(persist).not.toHaveBeenCalled()
    expect(a.view()).toEqual({ value: 'Maya', status: 'idle', message: null })
  })

  it('writes the normalised value and shows it', async () => {
    const persist = vi.fn(async () => undefined)
    const a = createAutosave({ initial: 'Maya', persist, normalize: (v: string) => v.trim() })
    a.edit('  Maya Chen  ')
    await a.commit()
    expect(persist).toHaveBeenCalledWith('Maya Chen', 'Maya')
    expect(a.view().value).toBe('Maya Chen')
  })

  it('a second commit after Saved with no edit writes nothing and keeps Saved', async () => {
    const persist = vi.fn(async () => undefined)
    const a = createAutosave({ initial: 'a', persist })
    a.edit('b')
    await a.commit()
    await a.commit()
    expect(persist).toHaveBeenCalledTimes(1)
    expect(a.view().status).toBe('saved')
  })

  it('editing again clears Saved', async () => {
    const a = createAutosave({ initial: 'a', persist: async () => undefined })
    a.edit('b')
    await a.commit()
    a.edit('bc')
    expect(a.view()).toEqual({ value: 'bc', status: 'idle', message: null })
  })
})

describe('invalid text stays editable and is never written', () => {
  it('keeps the typed text, shows the issue and does not call the server', async () => {
    const persist = vi.fn(async () => undefined)
    const a = createAutosave({ initial: 'Maya', persist, validate: (v: string) => (v ? null : 'Type your name.') })
    a.edit('')
    expect(await a.commit()).toBe(false)
    expect(persist).not.toHaveBeenCalled()
    expect(a.view()).toEqual({ value: '', status: 'error', message: 'Type your name.' })
    a.edit('M')
    expect(a.view()).toEqual({ value: 'M', status: 'idle', message: null })
    expect(await a.commit()).toBe(true)
    expect(persist).toHaveBeenCalledWith('M', 'Maya')
  })

  it('validates the normalised value', async () => {
    const validate = vi.fn((v: string) => (v.length >= 3 ? null : 'Too short.'))
    const a = createAutosave({ initial: 'abc', persist: async () => undefined, normalize: (v: string) => v.trim(), validate })
    a.edit('  ab  ')
    await a.commit()
    expect(validate).toHaveBeenCalledWith('ab')
    expect(a.view().message).toBe('Too short.')
  })
})

describe('a failed write', () => {
  it('a server rejection of the typed value keeps it editable with the reason and no auto retry', async () => {
    const persist = vi.fn(async () => { throw new Error('taken') })
    const a = createAutosave({ initial: 'maya', persist, classify: () => rejected('@x is taken. Try another.') })
    a.edit('x')
    expect(await a.commit()).toBe(false)
    expect(a.view()).toEqual({ value: 'x', status: 'error', message: '@x is taken. Try another.' })
    expect(persist).toHaveBeenCalledTimes(1)
  })

  it('an operational failure restores the last confirmed value and shows the error', async () => {
    const a = createAutosave({ initial: 'maya', persist: async () => { throw new Error('offline') }, classify: () => failed('Couldn’t save.') })
    a.edit('sam')
    expect(await a.commit()).toBe(false)
    expect(a.view()).toEqual({ value: 'maya', status: 'error', message: 'Couldn’t save.' })
  })

  it('restoreOnReject restores even for a rejection (toggles have no typed text)', async () => {
    const a = createAutosave({ initial: true, restoreOnReject: true, persist: async () => { throw new Error('no') }, classify: () => rejected('Not allowed.') })
    a.edit(false)
    await a.commit()
    expect(a.view()).toEqual({ value: true, status: 'error', message: 'Not allowed.' })
  })

  it('after a failure the confirmed value is unchanged, so the same edit is written again only when the person commits again', async () => {
    let offline = true
    const persist = vi.fn(async () => { if (offline) throw new Error('offline') })
    const a = createAutosave({ initial: 'a', persist, classify: () => failed('Couldn’t save.') })
    a.edit('b')
    await a.commit()
    expect(persist).toHaveBeenCalledTimes(1)
    offline = false
    a.edit('b')
    await a.commit()
    expect(persist).toHaveBeenCalledTimes(2)
    expect(a.view().status).toBe('saved')
  })

  it('an unclassified error is an operational failure with its message', async () => {
    const a = createAutosave({ initial: 'a', persist: async () => { throw new Error('boom') } })
    a.edit('b')
    await a.commit()
    expect(a.view()).toEqual({ value: 'a', status: 'error', message: 'boom' })
  })
})

describe('one write at a time', () => {
  it('queues a second commit and any later edit while a write is in flight, never dropping the newest text', async () => {
    const g = gate()
    const persist = vi.fn((_value: string, _confirmed: string) => g.done)
    const a = createAutosave({ initial: 'a', persist })
    a.edit('b')
    const first = a.commit()
    a.edit('c')
    expect(a.view()).toEqual({ value: 'c', status: 'pending', message: null })
    expect(await a.commit()).toBe(false)
    g.release()
    expect(await first).toBe(true)
    expect(persist).toHaveBeenCalledTimes(2)
    expect(persist.mock.calls[0]).toEqual(['b', 'a'])
    expect(persist.mock.calls[1]).toEqual(['c', 'b'])
    expect(a.view()).toEqual({ value: 'c', status: 'saved', message: null })
  })

  it('an edit made while saving, with no commit, stays as the draft after Saved and writes nothing until committed', async () => {
    const g = gate()
    const persist = vi.fn((_value: string, _confirmed: string) => g.done)
    const a = createAutosave({ initial: 'a', persist })
    a.edit('b')
    const first = a.commit()
    a.edit('c')
    g.release()
    await first
    expect(persist).toHaveBeenCalledTimes(1)
    expect(a.view()).toEqual({ value: 'c', status: 'idle', message: null })
    persist.mockResolvedValueOnce(undefined)
    await a.commit()
    expect(persist).toHaveBeenLastCalledWith('c', 'b')
  })

  it('a failed write keeps the draft typed while it was saving, instead of restoring over it', async () => {
    const g = gate()
    const a = createAutosave({ initial: 'a', persist: () => g.done, classify: () => failed('Couldn’t save.') })
    a.edit('b')
    const first = a.commit()
    a.edit('c')
    g.fail(new Error('offline'))
    await first
    expect(a.view()).toEqual({ value: 'c', status: 'error', message: 'Couldn’t save.' })
  })

  it('a double Enter writes once', async () => {
    const g = gate()
    const persist = vi.fn(() => g.done)
    const a = createAutosave({ initial: 'a', persist })
    a.edit('b')
    const results = [a.commit(), a.commit()]
    g.release()
    expect(await Promise.all(results)).toEqual([true, false])
    expect(persist).toHaveBeenCalledTimes(1)
  })
})

describe('rebase follows the server after a refresh', () => {
  it('adopts the new confirmed value while idle, so an unchanged commit writes nothing', async () => {
    const persist = vi.fn(async () => undefined)
    const a = createAutosave({ initial: 'a', persist })
    a.rebase('server')
    expect(a.view().value).toBe('server')
    await a.commit()
    expect(persist).not.toHaveBeenCalled()
  })

  it('keeps a newer draft when the server value arrives, and compares it against the new confirmed value', async () => {
    const persist = vi.fn(async () => undefined)
    const a = createAutosave({ initial: 'a', persist })
    a.edit('typing')
    a.rebase('server')
    expect(a.view()).toEqual({ value: 'typing', status: 'idle', message: null })
    await a.commit()
    expect(persist).toHaveBeenCalledWith('typing', 'server')
  })

  it('ignores a rebase while a write is in flight and keeps Saved after it', async () => {
    const g = gate()
    const a = createAutosave({ initial: 'a', persist: () => g.done })
    a.edit('b')
    const committing = a.commit()
    a.rebase('stale')
    g.release()
    await committing
    expect(a.view()).toEqual({ value: 'b', status: 'saved', message: null })
  })

  it('a rebase during a write that then fails does not replace the confirmed value the failure restores', async () => {
    const g = gate()
    const a = createAutosave({ initial: 'a', persist: () => g.done, classify: () => failed('Couldn’t save.') })
    a.edit('b')
    const committing = a.commit()
    a.rebase('stale')
    g.fail(new Error('offline'))
    await committing
    expect(a.view()).toEqual({ value: 'a', status: 'error', message: 'Couldn’t save.' })
  })

  it('notifies subscribers on every change and stops after unsubscribe', async () => {
    const a = createAutosave({ initial: 'a', persist: async () => undefined })
    const seen: string[] = []
    const off = a.subscribe(() => seen.push(a.view().status))
    a.edit('b')
    await a.commit()
    off()
    a.edit('c')
    expect(seen).toEqual(['idle', 'pending', 'saved'])
  })
})

const unconfirmed = (message = 'Couldn’t confirm the change.'): Failure => ({ kind: 'unconfirmed', message })
const session = (message = 'Your session changed.'): Failure => ({ kind: 'session', message })

describe('an uncertain write is never resent and stays visible until an authoritative read', () => {
  it('keeps the typed value, says it is unconfirmed, writes once and blocks further commits', async () => {
    const persist = vi.fn(async (_value: string, _confirmed: string): Promise<void> => { throw new Error('lost') })
    const a = createAutosave({ initial: 'a', persist, classify: () => unconfirmed() })
    a.edit('b')
    expect(await a.commit()).toBe(false)
    expect(a.view()).toEqual({ value: 'b', status: 'unconfirmed', message: 'Couldn’t confirm the change.' })
    expect(await a.commit()).toBe(false)
    a.edit('c')
    expect(await a.commit()).toBe(false)
    expect(persist).toHaveBeenCalledTimes(1)
    expect(a.view()).toEqual({ value: 'c', status: 'unconfirmed', message: 'Couldn’t confirm the change.' })
  })

  it('without a reconciling read it stays unconfirmed and check does nothing', async () => {
    const a = createAutosave({ initial: 'a', persist: async () => { throw new Error('lost') }, classify: () => unconfirmed() })
    a.edit('b')
    await a.commit()
    expect(await a.check()).toBe(false)
    expect(a.view().status).toBe('unconfirmed')
  })

  it('does not read by itself after an unanswered write: it waits for Check again, which reads without resending and shows Saved only when the server has the typed value', async () => {
    const persist = vi.fn(async (_value: string, _confirmed: string): Promise<void> => { throw new Error('lost') })
    const reconcile = vi.fn(async () => 'b')
    const a = createAutosave({ initial: 'a', persist, classify: () => unconfirmed(), reconcile })
    a.edit('b')
    await a.commit()
    await Promise.resolve()
    expect(reconcile).not.toHaveBeenCalled()
    expect(a.view()).toEqual({ value: 'b', status: 'unconfirmed', message: 'Couldn’t confirm the change.' })
    expect(await a.check()).toBe(true)
    expect(reconcile).toHaveBeenCalledTimes(1)
    expect(persist).toHaveBeenCalledTimes(1)
    expect(a.view()).toEqual({ value: 'b', status: 'saved', message: null })
    persist.mockResolvedValueOnce(undefined)
    a.edit('c')
    await a.commit()
    expect(persist).toHaveBeenLastCalledWith('c', 'b')
  })

  it('a read that still shows the old value proves nothing, because the original write may land later: it stays unconfirmed with the same wording, stays blocked and is never replayed', async () => {
    const persist = vi.fn(async (_value: string, _confirmed: string): Promise<void> => { throw new Error('lost') })
    const a = createAutosave({ initial: 'a', persist, classify: () => unconfirmed(), reconcile: async () => 'a' })
    a.edit('b')
    await a.commit()
    expect(await a.check()).toBe(false)
    expect(a.view()).toEqual({ value: 'b', status: 'unconfirmed', message: 'Couldn’t confirm the change.' })
    expect(await a.commit()).toBe(false)
    expect(await a.check()).toBe(false)
    expect(persist).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(a.view())).not.toMatch(/didn’t go through/)
  })

  it('a delayed original write that lands after an early read is confirmed by the next read and never written twice', async () => {
    const persist = vi.fn(async (_value: string, _confirmed: string): Promise<void> => { throw new Error('gateway timeout') })
    let server = 'a'
    const a = createAutosave({ initial: 'a', persist, classify: () => unconfirmed(), reconcile: async () => server })
    a.edit('b')
    await a.commit()
    expect(await a.check()).toBe(false)
    expect(a.view().status).toBe('unconfirmed')
    server = 'b'
    expect(await a.check()).toBe(true)
    expect(a.view()).toEqual({ value: 'b', status: 'saved', message: null })
    expect(persist).toHaveBeenCalledTimes(1)
  })

  it('a read that shows some third value proves nothing either', async () => {
    const a = createAutosave({ initial: 'a', persist: async () => { throw new Error('lost') }, classify: () => unconfirmed(), reconcile: async () => 'changed-elsewhere' })
    a.edit('b')
    await a.commit()
    expect(await a.check()).toBe(false)
    expect(a.view()).toEqual({ value: 'b', status: 'unconfirmed', message: 'Couldn’t confirm the change.' })
  })

  it('a failed read stays unconfirmed and can be checked again', async () => {
    let attempts = 0
    const a = createAutosave({
      initial: 'a', persist: async () => { throw new Error('lost') }, classify: () => unconfirmed(),
      reconcile: async () => { attempts += 1; if (attempts === 1) throw new Error('offline'); return 'b' },
    })
    a.edit('b')
    await a.commit()
    expect(await a.check()).toBe(false)
    expect(attempts).toBe(1)
    expect(a.view().status).toBe('unconfirmed')
    expect(await a.check()).toBe(true)
    expect(a.view()).toEqual({ value: 'b', status: 'saved', message: null })
  })

  it('a newer draft typed while unconfirmed survives a confirming read as the next thing to write, and an inconclusive read leaves it and the block in place', async () => {
    const server = { value: 'b' }
    const confirming = createAutosave({ initial: 'a', persist: async () => { throw new Error('lost') }, classify: () => unconfirmed(), reconcile: async () => server.value })
    confirming.edit('b')
    await confirming.commit()
    confirming.edit('newer')
    expect(await confirming.check()).toBe(true)
    expect(confirming.view()).toEqual({ value: 'newer', status: 'idle', message: null })
    const inconclusive = createAutosave({ initial: 'a', persist: async () => { throw new Error('lost') }, classify: () => unconfirmed(), reconcile: async () => 'a' })
    inconclusive.edit('b')
    await inconclusive.commit()
    inconclusive.edit('newer')
    expect(await inconclusive.check()).toBe(false)
    expect(inconclusive.view()).toEqual({ value: 'newer', status: 'unconfirmed', message: 'Couldn’t confirm the change.' })
    expect(await inconclusive.commit()).toBe(false)
  })

  it('a rebase from a refresh cannot adopt a server value while the outcome is unconfirmed', async () => {
    const a = createAutosave({ initial: 'a', persist: async () => { throw new Error('lost') }, classify: () => unconfirmed() })
    a.edit('b')
    await a.commit()
    a.rebase('somebody-else')
    expect(a.view()).toEqual({ value: 'b', status: 'unconfirmed', message: 'Couldn’t confirm the change.' })
  })

  it('a rebase cannot replace a draft the person reverted to the confirmed value while the outcome is unconfirmed', async () => {
    const a = createAutosave({ initial: 'a', persist: async () => { throw new Error('lost') }, classify: () => unconfirmed() })
    a.edit('b')
    await a.commit()
    a.edit('a')
    a.rebase('somebody-else')
    expect(a.view()).toEqual({ value: 'a', status: 'unconfirmed', message: 'Couldn’t confirm the change.' })
  })

  it('check reads nothing unless the write is unconfirmed: not when idle, saved, rejected or after a session problem', async () => {
    const reconcile = vi.fn(async () => 'server')
    const a = createAutosave({ initial: 'a', persist: async () => undefined, reconcile })
    expect(await a.check()).toBe(false)
    a.edit('b')
    await a.commit()
    expect(await a.check()).toBe(false)
    expect(a.view()).toEqual({ value: 'b', status: 'saved', message: null })
    const gone = createAutosave({ initial: 'a', persist: async () => { throw new Error('401') }, classify: () => session(), reconcile })
    gone.edit('b')
    await gone.commit()
    expect(await gone.check()).toBe(false)
    expect(reconcile).not.toHaveBeenCalled()
    expect(gone.view().value).toBe('b')
  })

  it('a toggle that is unconfirmed shows the attempted value as unconfirmed, not as confirmed', async () => {
    const a = createAutosave<boolean>({ initial: false, persist: async () => { throw new Error('lost') }, classify: () => unconfirmed(), restoreOnReject: true })
    a.edit(true)
    await a.commit()
    expect(a.view()).toEqual({ value: true, status: 'unconfirmed', message: 'Couldn’t confirm the change.' })
  })
})

describe('a session problem keeps the typed value and blocks writes', () => {
  it('does not restore, does not retry, and refuses further commits until the page is reloaded', async () => {
    const persist = vi.fn(async (_value: string, _confirmed: string) => { throw new Error('401') })
    const a = createAutosave({ initial: 'a', persist, classify: () => session() })
    a.edit('b')
    expect(await a.commit()).toBe(false)
    expect(a.view()).toEqual({ value: 'b', status: 'error', message: 'Your session changed.' })
    a.edit('c')
    expect(await a.commit()).toBe(false)
    expect(persist).toHaveBeenCalledTimes(1)
    expect(a.view().value).toBe('c')
  })
})
