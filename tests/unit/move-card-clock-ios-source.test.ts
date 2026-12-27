import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const views = readFileSync('ios-native/Vamoverse/MoveCardViews.swift', 'utf8')

describe('move card clock on the iPhone (1504249051665493)', () => {
  it('reads the business clock, never the phone', () => {
    expect(views).not.toContain('Date()')
    expect(views.match(/Business\.now\(\)/g)?.length).toBe(5)
  })
})
