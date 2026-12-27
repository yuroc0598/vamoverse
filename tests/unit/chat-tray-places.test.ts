import { describe, expect, it } from 'vitest'
import { mergeTrayPlaces } from '@/components/chat/composer-tray'

const court = (over = {}) => ({ id: 'c1', name: 'Central Park Courts', address: 'Central Park, Fremont', latitude: 37.5, longitude: -121.9, ...over })
const shared = (over = {}) => ({
  id: 's1', title: 'Fremont Tennis Center', lat: 37.6, lng: -122.0, timezone: 'America/Los_Angeles',
  startsAt: new Date('2026-12-30T02:00:00.000Z'), endsAt: new Date('2026-12-30T03:00:00.000Z'), ...over,
})

describe('share a location (142)', () => {
  it('lists every court once, the ones from the next sessions on top', () => {
    const courts = [
      court({ id: 'c1', name: 'Fremont Tennis Center', address: '1110 Stevenson Blvd, Fremont' }),
      court({ id: 'c2', name: 'Central Park Courts', address: 'Central Park, Fremont' }),
      court({ id: 'c3', name: 'Court 4', address: 'Court 4, Fremont' }),
      court({ id: 'c4', name: 'Lakeshore Courts', address: 'Lakeshore Ave, Fremont' }),
    ]
    const rows = [
      shared({ id: 's1', title: 'Fremont Tennis Center', address: '1110 Stevenson Blvd, Fremont', session: 'Sat, Dec 26 · 6 PM' }),
      shared({ id: 's2', title: 'Court 4', address: 'Court 4, Fremont', session: 'Sun, Dec 27 · 10 AM' }),
    ]
    const places = mergeTrayPlaces(rows as never, courts)
    expect(places.map((p) => p.name)).toEqual(['Fremont Tennis Center', 'Court 4', 'Central Park Courts', 'Lakeshore Courts'])
    expect(places.slice(0, 2).every((p) => p.shared)).toBe(true)
    expect(places.slice(2).every((p) => !p.shared)).toBe(true)
    expect(places[2].detail).toContain('Central Park, Fremont')
    expect(places[2].detail).toContain('Home court')
  })

  it('leaves out courts without a map point, they cannot be shared', () => {
    const courts = [court({ id: 'c1' }), court({ id: 'c2', name: 'No Pin Courts', latitude: null, longitude: null })]
    const places = mergeTrayPlaces([], courts)
    expect(places.map((p) => p.name)).toEqual(['Central Park Courts'])
  })
})
