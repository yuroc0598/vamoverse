import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const toasts = readFileSync('ios-native/Vamoverse/Toasts.swift', 'utf8')

describe('toast layer never eats touches while no toast is showing', () => {
  it('the full-size toast host only hit-tests while a toast is current', () => {
    const layer = toasts.slice(toasts.indexOf('private struct ToastLayer'), toasts.indexOf('private struct ToastView'))
    expect(layer).toContain('.frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottom)')
    expect(layer).toContain('.allowsHitTesting(toasts.current != nil)')
  })
})
