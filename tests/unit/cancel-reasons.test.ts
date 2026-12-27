import { describe, expect, it } from 'vitest'
import { CANCEL_REASON_VALUES, cancelReasonError, cancelReasonKeyOf, cancelReasonLabel, formatCancelReason, formatCancelReasonKey } from '@/lib/cancel-reasons'

describe('cancel with a reason (131)', () => {
  it('offers the six playbook reasons', () => {
    expect(CANCEL_REASON_VALUES.map(cancelReasonLabel)).toEqual(['Court availability', 'Weather', 'Sick', 'Injury', 'Work or school', 'Other'])
  })

  it('sends the label alone, or with the note after it', () => {
    expect(formatCancelReason('weather', '')).toBe('Weather')
    expect(formatCancelReason('sick', '  ')).toBe('Sick')
    expect(formatCancelReason('weather', 'courts flooded')).toBe('Weather — courts flooded')
  })

  it('requires a reason and keeps the text within the server limit', () => {
    expect(cancelReasonError('', '')).toBe('Choose a reason first.')
    expect(cancelReasonError('storm', '')).toBe('Choose a reason first.')
    expect(cancelReasonError('weather', '')).toBeNull()
    expect(cancelReasonError('weather', 'x'.repeat(300))).toBe('Keep the reason and note shorter.')
  })
})

describe('cancelReasonKeyOf', () => {
  it('maps web values to server keys', () => {
    expect(cancelReasonKeyOf('court')).toBe('court_availability')
    expect(cancelReasonKeyOf('weather')).toBe('weather')
    expect(cancelReasonKeyOf('sick')).toBe('sick')
    expect(cancelReasonKeyOf('injury')).toBe('injury')
    expect(cancelReasonKeyOf('work')).toBe('work_school')
    expect(cancelReasonKeyOf('other')).toBe('other')
  })
})

describe('formatCancelReasonKey', () => {
  it('labels server keys with the note', () => {
    expect(formatCancelReasonKey('sick', null)).toBe('Sick')
    expect(formatCancelReasonKey('court_availability', 'Flooded courts.')).toBe('Court availability — Flooded courts.')
    expect(formatCancelReasonKey('work_school', '')).toBe('Work or school')
    expect(formatCancelReasonKey('new_key', null)).toBe('Other')
  })
})
