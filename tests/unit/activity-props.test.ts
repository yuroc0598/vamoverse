import { describe, expect, it } from 'vitest'
import { isEventName, isScreenName, screenOf } from '@/lib/activity'

describe('names in the activity log', () => {
  it('accepts only screen.action style names and plain screen names', () => {
    expect(['me.editName', 'me.findVisibility.coaches', 'family.removeKid', 'booking.payCard'].every(isEventName)).toBe(true)
    expect(['Maya Chen', 'a.b.c.d.e', '', 'x'.repeat(81), 'me.edit name'].some(isEventName)).toBe(false)
    expect(isScreenName('booking')).toBe(true)
    expect(isScreenName('book ing')).toBe(false)
  })
})

describe('screen names from a path', () => {
  it('keeps the screen and opaque ids, never tokens, slugs or query strings', () => {
    expect(screenOf('/b/bkg_0123456789abcdef?token=secret123&paid=1')).toEqual({ screen: 'booking', props: { id: 'bkg_0123456789abcdef' } })
    expect(screenOf('/p/maria-lopez')).toEqual({ screen: 'provider', props: {} })
    expect(screenOf('/messages/cnv_0123456789abcdef')).toEqual({ screen: 'conversation', props: { id: 'cnv_0123456789abcdef' } })
  })

  it('reports one fixed name with no props for a path no route matches, so typed text never reaches diagnostics', () => {
    expect(screenOf('/join/ABC123')).toEqual({ screen: 'other', props: {} })
    expect(screenOf('/maria.lopez@example.com')).toEqual({ screen: 'other', props: {} })
    expect(screenOf('/call-me-at-4155550101/secret?token=abc')).toEqual({ screen: 'other', props: {} })
    expect(screenOf('/%E2%9C%93typed%20text')).toEqual({ screen: 'other', props: {} })
  })

  it('still labels recognized routes and keeps only allowed ids', () => {
    expect(screenOf('/')).toMatchObject({ screen: 'home' })
    expect(screenOf('/b/bkg_0123456789abcdef')).toEqual({ screen: 'booking', props: { id: 'bkg_0123456789abcdef' } })
    expect(screenOf('/p/maria-lopez?ref=abc')).toEqual({ screen: 'provider', props: {} })
  })
})
