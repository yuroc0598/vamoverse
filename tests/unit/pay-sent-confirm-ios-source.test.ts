import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

// Source pins: Pay "I've sent it" confirm must present — the method picker and
// the confirm are two confirmationDialogs on one view, so the picker must be
// dismissed before the confirm is set (same swallow class as 246c).
const app = (name: string) => readFileSync(`ios-native/Vamoverse/${name}`, 'utf8')

describe('pay sent-method confirm presentation', () => {
  it('dismisses the picker before presenting the sent confirm', () => {
    const screen = app('PaymentViews.swift')
    expect(screen).toContain('choosingSentMethod = false')
    expect(screen).toContain('pendingSentMethod = method')
    const sendIdx = screen.indexOf('private func send(_ method: PayMethod, from id: String)')
    const sendSpan = screen.slice(sendIdx, sendIdx + 300)
    expect(sendSpan.indexOf('choosingSentMethod = false')).toBeLessThan(sendSpan.indexOf('pendingSentMethod = method'))
  })
})
