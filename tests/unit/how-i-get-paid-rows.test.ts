import { describe, expect, it } from 'vitest'
import { qrCheckLine, venmoSecondLine } from '@/lib/how-i-get-paid'

describe('how I get paid rows (49, 110)', () => {
  it('adds the QR note only when the handle and the code are both set', () => {
    expect(venmoSecondLine('@alex-tennis', 'alex-tennis', 'payload')).toBe('@alex-tennis · QR code added')
    expect(venmoSecondLine('@alex-tennis', 'alex-tennis', null)).toBe('@alex-tennis')
    expect(venmoSecondLine('Not set', null, null)).toBe('Not set')
    expect(venmoSecondLine('QR code only', null, 'payload')).toBe('QR code only')
  })
})

describe('payment username editors (109)', () => {
  it('names the code after the field, and hides the line when the field is empty', () => {
    expect(qrCheckLine('@alex-rivera-tennis')).toBe('Check that this code opens @alex-rivera-tennis.')
    expect(qrCheckLine('  @alex  ')).toBe('Check that this code opens @alex.')
    expect(qrCheckLine('   ')).toBeNull()
  })
})
