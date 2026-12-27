import { describe, expect, it } from 'vitest'
import { SingleFlight } from '@/lib/group-mode'
import { confirmedFlag, mayApply, saveNewGroupName, type SaveIo } from '@/lib/new-group-name'

class HttpError extends Error {
  constructor(message: string, readonly status: number) { super(message) }
}

function fake(over: { write?: () => Promise<unknown>; read?: () => Promise<unknown> } = {}) {
  const log: { kind: 'write' | 'read'; input: unknown }[] = []
  const io: SaveIo = {
    write: async (input) => { log.push({ kind: 'write', input }); return (over.write ?? (async () => ({})))() },
    read: async (input) => { log.push({ kind: 'read', input }); return (over.read ?? (async () => ({ showNameInNewGroups: true })))() },
  }
  return { io, log, writes: () => log.filter((l) => l.kind === 'write').length, reads: () => log.filter((l) => l.kind === 'read').length }
}

describe('the confirmed new-group value', () => {
  it('is a boolean or unknown, never a guessed Off', () => {
    expect(confirmedFlag(true)).toBe(true)
    expect(confirmedFlag(false)).toBe(false)
    for (const bad of [undefined, null, 'true', 'false', 0, 1, {}, []]) expect(confirmedFlag(bad), String(bad)).toBeNull()
  })

  it('applies a completion only to the same viewer, the same rendered session boundary and a still-mounted row', () => {
    const live = { viewer: 'u1', boundary: 'b1', mounted: true }
    expect(mayApply({ viewer: 'u1', boundary: 'b1' }, live)).toBe(true)
    expect(mayApply({ viewer: 'u1', boundary: 'b1' }, { ...live, viewer: 'u2' })).toBe(false)
    expect(mayApply({ viewer: 'u1', boundary: 'b1' }, { ...live, boundary: 'b2' })).toBe(false)
    expect(mayApply({ viewer: 'u1', boundary: 'b1' }, { ...live, mounted: false })).toBe(false)
  })

  it('allows one save at a time', () => {
    const flight = new SingleFlight()
    expect(flight.begin()).toBe(true)
    expect(flight.begin()).toBe(false)
    flight.end()
    expect(flight.begin()).toBe(true)
  })
})

describe('saving the new-group preference', () => {
  it('writes once with the rendered boundary, then confirms from a bound read and shows that read, not the write', async () => {
    const f = fake({ read: async () => ({ showNameInNewGroups: false }) })
    expect(await saveNewGroupName(true, 'bound-1', f.io)).toEqual({ kind: 'confirmed', value: false, error: null })
    expect(f.log).toEqual([
      { kind: 'write', input: { showNameInNewGroups: true, chatBoundary: 'bound-1' } },
      { kind: 'read', input: { chatBoundary: 'bound-1' } },
    ])
  })

  it('confirms the value the read carries when it matches', async () => {
    const f = fake({ read: async () => ({ showNameInNewGroups: true, displayName: 'x' }) })
    expect(await saveNewGroupName(true, 'b', f.io)).toEqual({ kind: 'confirmed', value: true, error: null })
    expect(f.writes()).toBe(1)
    expect(f.reads()).toBe(1)
  })

  it('a stale cookie before the write is a denial: the write is refused, nothing is read and nothing is confirmed', async () => {
    const f = fake({ write: async () => { throw new HttpError('Your session changed.', 401) } })
    expect(await saveNewGroupName(true, 'old', f.io)).toEqual({ kind: 'denied', message: 'Your session changed.' })
    expect(f.writes()).toBe(1)
    expect(f.reads()).toBe(0)
  })

  it('an account swap between the write and the read is a denial from the bound read, never a confirmation', async () => {
    const f = fake({ read: async () => { throw new HttpError('Your session changed.', 401) } })
    expect(await saveNewGroupName(true, 'old', f.io)).toEqual({ kind: 'denied', message: 'Your session changed.' })
    expect(f.writes()).toBe(1)
    expect(f.reads()).toBe(1)
  })

  it('a forbidden or missing account on the write or the read is also a denial', async () => {
    for (const status of [403, 404]) {
      const writeDenied = fake({ write: async () => { throw new HttpError('No.', status) } })
      expect(await saveNewGroupName(false, 'b', writeDenied.io)).toMatchObject({ kind: 'denied' })
      expect(writeDenied.reads()).toBe(0)
      const readDenied = fake({ read: async () => { throw new HttpError('No.', status) } })
      expect(await saveNewGroupName(false, 'b', readDenied.io)).toMatchObject({ kind: 'denied' })
    }
  })

  it('a refused write (invalid input) fails with its message, does not read and never replays', async () => {
    const f = fake({ write: async () => { throw new HttpError('Enter a valid value.', 400) } })
    expect(await saveNewGroupName(true, 'b', f.io)).toEqual({ kind: 'failed', message: 'Enter a valid value.' })
    expect(f.writes()).toBe(1)
    expect(f.reads()).toBe(0)
  })

  it('a read that fails, is missing the field or is not a boolean is unconfirmed, never a success or an Off', async () => {
    const cases: [string, () => Promise<unknown>][] = [
      ['network failure', async () => { throw new Error('offline') }],
      ['server error', async () => { throw new HttpError('Server error.', 500) }],
      ['missing field (older server)', async () => ({ displayName: 'x' })],
      ['null field', async () => ({ showNameInNewGroups: null })],
      ['string field', async () => ({ showNameInNewGroups: 'true' })],
      ['numeric field', async () => ({ showNameInNewGroups: 1 })],
      ['empty payload', async () => ({})],
      ['null payload', async () => null],
      ['text payload', async () => 'ok'],
      ['array payload', async () => []],
    ]
    for (const [name, read] of cases) {
      const f = fake({ read })
      expect(await saveNewGroupName(true, 'b', f.io), name).toEqual({ kind: 'unconfirmed' })
      expect(f.writes(), name).toBe(1)
      expect(f.reads(), name).toBe(1)
    }
  })

  it('an ambiguous write failure (network or server error) reads the authoritative value once and reports the error with it, with no second write', async () => {
    for (const failure of [new Error('offline'), new HttpError('Server error.', 502)]) {
      const applied = fake({ write: async () => { throw failure }, read: async () => ({ showNameInNewGroups: true }) })
      expect(await saveNewGroupName(true, 'b', applied.io)).toEqual({ kind: 'confirmed', value: true, error: failure.message })
      expect(applied.writes()).toBe(1)
      expect(applied.reads()).toBe(1)
      const notApplied = fake({ write: async () => { throw failure }, read: async () => ({ showNameInNewGroups: false }) })
      expect(await saveNewGroupName(true, 'b', notApplied.io)).toEqual({ kind: 'confirmed', value: false, error: failure.message })
      const unknown = fake({ write: async () => { throw failure }, read: async () => { throw new Error('offline') } })
      expect(await saveNewGroupName(true, 'b', unknown.io)).toEqual({ kind: 'unconfirmed' })
      expect(unknown.writes()).toBe(1)
    }
  })

  it('shows what the bound read says even when another tab changed it, without an error', async () => {
    const f = fake({ read: async () => ({ showNameInNewGroups: false }) })
    expect(await saveNewGroupName(true, 'b', f.io)).toEqual({ kind: 'confirmed', value: false, error: null })
  })
})
