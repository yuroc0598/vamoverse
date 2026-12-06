import { describe, expect, it, vi } from 'vitest'
import type { Failure } from '@/lib/autosave'
import { createPhotoWrite, type PhotoIo } from '@/lib/photo-write'

const copy = { saved: 'Photo saved', removed: 'Photo removed', failed: 'Couldn’t save', notApplied: 'That change didn’t go through.' }
const unconfirmed: Failure = { kind: 'unconfirmed', message: 'Couldn’t confirm the change.' }
const session: Failure = { kind: 'session', message: 'Your session changed.' }
const failed: Failure = { kind: 'failed', message: 'Couldn’t save' }
const io = (over: Partial<PhotoIo> = {}): PhotoIo & { set: ReturnType<typeof vi.fn>; remove: ReturnType<typeof vi.fn>; read: ReturnType<typeof vi.fn> } => ({
  set: vi.fn(async () => undefined), remove: vi.fn(async () => undefined), read: vi.fn(async () => '/api/photos/pho_old'), ...over,
}) as never

describe('own photo set and remove', () => {
  it('sets once, says so, and a second tap while it runs sends nothing', async () => {
    let release: () => void = () => undefined
    const slow = io({ set: vi.fn(() => new Promise<void>((resolve) => { release = resolve })) })
    const w = createPhotoWrite(slow, null, copy, () => failed)
    const first = w.set('data:a')
    expect(await w.set('data:b')).toBe(false)
    expect(await w.remove()).toBe(false)
    expect(w.view()).toMatchObject({ status: 'pending', locked: true })
    release()
    expect(await first).toBe(true)
    expect(slow.set).toHaveBeenCalledTimes(1)
    expect(w.view()).toMatchObject({ status: 'saved', message: 'Photo saved', locked: false })
  })

  it('removes with its own confirmation message', async () => {
    const w = createPhotoWrite(io(), '/api/photos/pho_old', copy, () => failed)
    expect(await w.remove()).toBe(true)
    expect(w.view()).toMatchObject({ status: 'saved', message: 'Photo removed' })
  })

  it('a definite refusal keeps the old photo and allows another try', async () => {
    const refused = io({ set: vi.fn(async () => { throw new Error('no') }) })
    const w = createPhotoWrite(refused, '/api/photos/pho_old', copy, () => failed)
    expect(await w.set('data:a')).toBe(false)
    expect(w.view()).toMatchObject({ status: 'error', message: 'Couldn’t save', photoUrl: '/api/photos/pho_old', locked: false })
    refused.set.mockResolvedValueOnce(undefined)
    expect(await w.set('data:a')).toBe(true)
  })

  it('a session problem blocks every further write without retrying', async () => {
    const gone = io({ set: vi.fn(async () => { throw new Error('401') }) })
    const w = createPhotoWrite(gone, null, copy, () => session)
    await w.set('data:a')
    expect(w.view()).toMatchObject({ status: 'error', message: 'Your session changed.', locked: true })
    expect(await w.set('data:a')).toBe(false)
    expect(await w.remove()).toBe(false)
    expect(gone.set).toHaveBeenCalledTimes(1)
    expect(gone.remove).not.toHaveBeenCalled()
  })
})

describe('an uncertain photo outcome claims neither photo and never resends', () => {
  it('locks the controls, says it could not be confirmed, reads the account once and resends nothing', async () => {
    const lost = io({ set: vi.fn(async () => { throw new TypeError('Failed to fetch') }), read: vi.fn(async () => { throw new Error('offline') }) })
    const w = createPhotoWrite(lost, '/api/photos/pho_old', copy, () => unconfirmed)
    expect(await w.set('data:a')).toBe(false)
    await vi.waitFor(() => expect(lost.read).toHaveBeenCalledTimes(1))
    expect(w.view()).toMatchObject({ status: 'unconfirmed', message: 'Couldn’t confirm the change.', locked: true })
    expect(await w.set('data:b')).toBe(false)
    expect(await w.remove()).toBe(false)
    expect(lost.set).toHaveBeenCalledTimes(1)
  })

  it('after a set, a changed photo means it applied and an unchanged one means it did not, with the read photo shown', async () => {
    const applied = io({ set: vi.fn(async () => { throw new TypeError('x') }), read: vi.fn(async () => '/api/photos/pho_new') })
    const a = createPhotoWrite(applied, '/api/photos/pho_old', copy, () => unconfirmed)
    await a.set('data:a')
    await vi.waitFor(() => expect(a.view().status).toBe('saved'))
    expect(a.view()).toMatchObject({ photoUrl: '/api/photos/pho_new', message: 'Photo saved', locked: false })
    const missed = io({ set: vi.fn(async () => { throw new TypeError('x') }), read: vi.fn(async () => '/api/photos/pho_old') })
    const b = createPhotoWrite(missed, '/api/photos/pho_old', copy, () => unconfirmed)
    await b.set('data:a')
    await vi.waitFor(() => expect(b.view().status).toBe('error'))
    expect(b.view()).toMatchObject({ photoUrl: '/api/photos/pho_old', message: 'That change didn’t go through.', locked: false })
    expect(missed.set).toHaveBeenCalledTimes(1)
  })

  it('after a remove, no photo means it applied and a photo still there means it did not', async () => {
    const applied = io({ remove: vi.fn(async () => { throw new TypeError('x') }), read: vi.fn(async () => null) })
    const a = createPhotoWrite(applied, '/api/photos/pho_old', copy, () => unconfirmed)
    await a.remove()
    await vi.waitFor(() => expect(a.view().status).toBe('saved'))
    expect(a.view()).toMatchObject({ photoUrl: null, message: 'Photo removed' })
    const missed = io({ remove: vi.fn(async () => { throw new TypeError('x') }), read: vi.fn(async () => '/api/photos/pho_old') })
    const b = createPhotoWrite(missed, '/api/photos/pho_old', copy, () => unconfirmed)
    await b.remove()
    await vi.waitFor(() => expect(b.view().status).toBe('error'))
    expect(b.view()).toMatchObject({ photoUrl: '/api/photos/pho_old', message: 'That change didn’t go through.' })
  })

  it('a failed read can be checked again, and a rebase cannot adopt a photo meanwhile', async () => {
    let reads = 0
    const lost = io({ set: vi.fn(async () => { throw new TypeError('x') }), read: vi.fn(async () => { reads += 1; if (reads === 1) throw new Error('offline'); return '/api/photos/pho_new' }) })
    const w = createPhotoWrite(lost, '/api/photos/pho_old', copy, () => unconfirmed)
    await w.set('data:a')
    await vi.waitFor(() => expect(reads).toBe(1))
    w.rebase('/api/photos/pho_other')
    expect(w.view().photoUrl).toBe('/api/photos/pho_old')
    expect(await w.check()).toBe(true)
    expect(w.view()).toMatchObject({ status: 'saved', photoUrl: '/api/photos/pho_new' })
  })

  it('a rebase from a refresh adopts the confirmed photo only while idle or saved', async () => {
    const w = createPhotoWrite(io(), null, copy, () => failed)
    w.rebase('/api/photos/pho_a')
    expect(w.view().photoUrl).toBe('/api/photos/pho_a')
    await w.set('data:a')
    w.rebase('/api/photos/pho_b')
    expect(w.view().photoUrl).toBe('/api/photos/pho_b')
  })

  it('check does nothing unless a write is unconfirmed', async () => {
    const w = createPhotoWrite(io(), null, copy, () => failed)
    expect(await w.check()).toBe(false)
  })
})
