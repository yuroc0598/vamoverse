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
    expect(persist).toHaveBeenCalledWith('Maya C')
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
    expect(persist).toHaveBeenCalledWith('Maya Chen')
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
    expect(persist).toHaveBeenCalledWith('M')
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
  it('ignores a second commit and any edit while a write is in flight', async () => {
    const g = gate()
    const persist = vi.fn(() => g.done)
    const a = createAutosave({ initial: 'a', persist })
    a.edit('b')
    const first = a.commit()
    expect(await a.commit()).toBe(false)
    a.edit('c')
    expect(a.view()).toEqual({ value: 'b', status: 'pending', message: null })
    g.release()
    await first
    expect(persist).toHaveBeenCalledTimes(1)
    expect(a.view()).toEqual({ value: 'b', status: 'saved', message: null })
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

  it('adopts the new confirmed value and compares the next edit against it', async () => {
    const persist = vi.fn(async () => undefined)
    const a = createAutosave({ initial: 'a', persist })
    a.edit('typing')
    a.rebase('server')
    expect(a.view().value).toBe('server')
    a.edit('typing')
    await a.commit()
    expect(persist).toHaveBeenCalledWith('typing')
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
