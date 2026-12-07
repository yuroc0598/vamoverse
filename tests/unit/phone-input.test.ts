import { describe, expect, it } from 'vitest'
import { formatPhoneInput, nationalDigits, phoneForServer } from '@/lib/phone-input'

describe('the live phone field', () => {
  it('formats a domestic number as it is typed', () => {
    expect(formatPhoneInput('4').value).toBe('4')
    expect(formatPhoneInput('415').value).toBe('415')
    expect(formatPhoneInput('4155').value).toBe('(415) 5')
    expect(formatPhoneInput('415555').value).toBe('(415) 555')
    expect(formatPhoneInput('4155550').value).toBe('(415) 555-0')
    expect(formatPhoneInput('4155550101').value).toBe('(415) 555-0101')
  })

  it('does not take a prefix twice: a pasted number that already includes +1 or 1 becomes the domestic number', () => {
    expect(formatPhoneInput('+1 415 555 0101').value).toBe('(415) 555-0101')
    expect(formatPhoneInput('14155550101').value).toBe('(415) 555-0101')
    expect(formatPhoneInput('+14155550101').value).toBe('(415) 555-0101')
    expect(formatPhoneInput('1 (415) 555-0101').value).toBe('(415) 555-0101')
  })

  it('tolerates paste and autofill punctuation', () => {
    expect(formatPhoneInput('415.555.0101').value).toBe('(415) 555-0101')
    expect(formatPhoneInput('(415)555-0101').value).toBe('(415) 555-0101')
    expect(formatPhoneInput('415-555-0101').value).toBe('(415) 555-0101')
  })

  it('stops at ten domestic digits and leaves an unrecognised number untouched for the server to refuse', () => {
    expect(formatPhoneInput('41555501012').value).toBe('41555501012')
    expect(formatPhoneInput('+44 20 7946 0958').value).toBe('+44 20 7946 0958')
    expect(formatPhoneInput('415abc').value).toBe('415abc')
  })

  it('keeps the caret after the same digit when typing in the middle', () => {
    expect(formatPhoneInput('(415) 5550', 6)).toEqual({ value: '(415) 555-0', caret: 4 })
    expect(formatPhoneInput('4155', 4)).toEqual({ value: '(415) 5', caret: 7 })
    expect(formatPhoneInput('', 0)).toEqual({ value: '', caret: 0 })
  })

  it('sends a complete domestic number as +1 and anything else as typed', () => {
    expect(phoneForServer('(415) 555-0101')).toBe('+14155550101')
    expect(phoneForServer('+1 415 555 0101')).toBe('+14155550101')
    expect(phoneForServer('(415) 555')).toBe('(415) 555')
    expect(phoneForServer(' +44 20 7946 0958 ')).toBe('+44 20 7946 0958')
    expect(nationalDigits('+1 (415) 555-0101')).toBe('4155550101')
    expect(nationalDigits('(415) 555')).toBe('415555')
  })
})
