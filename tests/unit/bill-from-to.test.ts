import { describe, expect, it } from 'vitest'
import { detailsFromToLabel, detailsIsRefund, detailsSignedCents } from '@/lib/payment-details'

describe('detailsSignedCents', () => {
  it('takes the viewer-signed row amount first', () => {
    expect(detailsSignedCents(-6000, 6000, false)).toBe(-6000)
    expect(detailsSignedCents(6000, 6000, true)).toBe(6000)
  })
  it('signs the status magnitude by side when the row is missing', () => {
    expect(detailsSignedCents(null, 6000, true)).toBe(6000)
    expect(detailsSignedCents(undefined, 6000, false)).toBe(-6000)
    expect(detailsSignedCents(null, null, true)).toBe(0)
  })
})

describe('bill From/To directions', () => {
  const label = (receive: boolean, state: string, rowCents: number | null, statusCents: number | null) =>
    detailsFromToLabel(receive, state, detailsSignedCents(rowCents, statusCents, receive))
  it('due lesson: coach From, family To', () => {
    expect(label(true, 'due', 6000, 6000)).toBe('From')
    expect(label(false, 'due', -6000, 6000)).toBe('To')
  })
  it('refund due: coach To, family From', () => {
    expect(label(true, 'due', -3500, 3500)).toBe('To')
    expect(label(false, 'due', 3500, 3500)).toBe('From')
  })
  it('refunded lesson: coach To', () => {
    expect(label(true, 'refunded', -3500, 3500)).toBe('To')
  })
  it('due camp: coach From, family To', () => {
    expect(label(true, 'due', 15000, 15000)).toBe('From')
    expect(label(false, 'due', -15000, 15000)).toBe('To')
  })
  it('due order: coach From, family To', () => {
    expect(label(true, 'due', 22500, null)).toBe('From')
    expect(label(false, 'due', -22500, null)).toBe('To')
  })
  it('detects refunds from signed cents', () => {
    expect(detailsIsRefund(true, 'due', -3500)).toBe(true)
    expect(detailsIsRefund(false, 'due', 3500)).toBe(true)
    expect(detailsIsRefund(false, 'due', -6000)).toBe(false)
    expect(detailsIsRefund(true, 'due', 6000)).toBe(false)
  })
})
