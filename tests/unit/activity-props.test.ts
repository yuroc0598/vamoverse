import { describe, expect, it } from 'vitest'
import { cleanProps, isEventName, isScreenName, screenOf } from '@/lib/activity'

describe('what activity props can hold', () => {
  it('keeps ids, short words, numbers and booleans, and drops free text', () => {
    expect(cleanProps({
      bookingId: 'bkg_0123456789abcdef', method: 'venmo', results: 6, matchLevel: true, what: ['private', 'camp'],
      sentence: 'Court 4 tonight', email: 'maya@example.com', phone: '+14155550100', digits: '4155550100', code: '424242',
    })).toEqual({ bookingId: 'bkg_0123456789abcdef', method: 'venmo', results: 6, matchLevel: true, what: ['private', 'camp'] })
  })

  it('drops blocked keys even when the value looks harmless, unless the keys are ours', () => {
    expect(cleanProps({ note: 'hi', reason: 'spam', name: 'Maya', token: 'abc', query: 'maya' })).toEqual({})
    expect(cleanProps({ reason: 'card_declined', field: 'password' }, { trustedKeys: true })).toEqual({ reason: 'card_declined', field: 'password' })
  })

  it('caps numbers from the apps so a sign-in code typed as a number cannot get in', () => {
    expect(cleanProps({ code6: 424242, count: 12, ratio: 0.5 }, { client: true })).toEqual({ count: 12 })
    expect(cleanProps({ amountCents: 150000 })).toEqual({ amountCents: 150000 })
  })

  it('drops nested objects, caps lists at 20 and the whole thing at 1 KB', () => {
    expect(cleanProps({ nested: { a: 1 }, list: Array.from({ length: 30 }, (_, i) => i) })).toEqual({ list: Array.from({ length: 20 }, (_, i) => i) })
    const big = Object.fromEntries(Array.from({ length: 80 }, (_, i) => [`key${i}`, 'x'.repeat(30)]))
    expect(JSON.stringify(cleanProps(big)).length).toBeLessThanOrEqual(1024)
  })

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
