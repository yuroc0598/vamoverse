import { describe, expect, it } from 'vitest'
import { remindDoneText } from '@/lib/remind-confirm'

describe('payment reminder notice (51)', () => {
  it('names the payer by first name', () => {
    expect(remindDoneText('Dave Kim')).toBe('You reminded Dave.')
    expect(remindDoneText('Maya')).toBe('You reminded Maya.')
  })
})
