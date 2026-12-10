import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetDb } from '../helpers/db'
import { as } from '../helpers/run'
import { makeProvider } from '../helpers/factories'

beforeEach(resetDb)
afterEach(() => { vi.unstubAllEnvs() })

describe('courts map location (#court-picker)', () => {
  it('courts.save stores lat/lng/place-id and courts.list returns them', async () => {
    const coach = await makeProvider('Geo Coach')
    const saved = await as(coach)('courts.save', {
      name: 'Fremont Tennis Center', address: 'Central Park, Fremont',
      latitude: 37.5519, longitude: -121.9817, placeId: 'mapkit:ftc-1',
    }) as unknown as { id: string; latitude: number; longitude: number; placeId: string }
    expect(saved.latitude).toBeCloseTo(37.5519)
    expect(saved.longitude).toBeCloseTo(-121.9817)
    expect(saved.placeId).toBe('mapkit:ftc-1')
    const list = await as(coach)('courts.list', {}) as unknown as typeof saved[]
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ id: saved.id, latitude: 37.5519, longitude: -121.9817, placeId: 'mapkit:ftc-1' })
  })

  it('geo fields are null-safe: old courts read null and partial updates keep values', async () => {
    const coach = await makeProvider('Null-safe Coach')
    const plain = await as(coach)('courts.save', { name: 'Bare Court' }) as unknown as {
      id: string; latitude: number | null; longitude: number | null; placeId: string | null
    }
    expect(plain.latitude).toBeNull()
    expect(plain.longitude).toBeNull()
    expect(plain.placeId).toBeNull()
    const geo = await as(coach)('courts.save', {
      id: plain.id, name: 'Bare Court', latitude: 37.5, longitude: -122.0,
    }) as unknown as { latitude: number; longitude: number; placeId: string | null }
    expect(geo.latitude).toBeCloseTo(37.5)
    expect(geo.longitude).toBeCloseTo(-122.0)
    expect(geo.placeId).toBeNull()
  })

  it('rejects out-of-range coordinates', async () => {
    const coach = await makeProvider('Range Coach')
    await expect(as(coach)('courts.save', { name: 'North Pole', latitude: 91, longitude: 0 })).rejects.toMatchObject({ code: 'bad_request' })
    await expect(as(coach)('courts.save', { name: 'Far East', latitude: 0, longitude: 181 })).rejects.toMatchObject({ code: 'bad_request' })
  })
})
