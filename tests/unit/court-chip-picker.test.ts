import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { CourtChipPicker } from '@/components/court-chip-picker'
import type { Court } from '@/server/modules/providers/courts'

const courts = [
  { id: 'crt_a', name: 'Fremont Tennis Center', address: null, notes: null, bookingUrl: null, bookingNote: null, active: true, latitude: 37.5, longitude: -122, placeId: null },
  { id: 'crt_b', name: 'Mission Hills Park', address: null, notes: null, bookingUrl: null, bookingNote: null, active: false, latitude: null, longitude: null, placeId: null },
] as Court[]

describe('the web court chip picker', () => {
  it('shows active home courts as chips plus Somewhere else, never inactive ones', () => {
    const html = renderToStaticMarkup(createElement(CourtChipPicker, { courts, courtId: 'crt_a', onChange: () => {} }))
    expect(html).toContain('Fremont Tennis Center')
    expect(html).toContain('Somewhere else')
    expect(html).not.toContain('Mission Hills Park')
    expect(html).toContain('role="radiogroup"')
    expect(html).toContain('aria-label="Court"')
  })

  it('marks the picked court and offers each chip as a radio', () => {
    const html = renderToStaticMarkup(createElement(CourtChipPicker, { courts, courtId: '', onChange: () => {} }))
    expect(html).toContain('data-court-chip="crt_a"')
    expect(html.match(/aria-checked="true"/g)).toHaveLength(1)
    expect(html).toContain('data-court-chip=""')
  })

  it('replaces the Where select on the offering form', async () => {
    const { readFileSync } = await import('fs')
    const form = readFileSync('src/components/offering-form.tsx', 'utf8')
    expect(form).toContain('<CourtChipPicker courts={courts} courtId={form.courtId}')
    expect(form).not.toContain("label: 'Somewhere else' }]} />")
  })
})
