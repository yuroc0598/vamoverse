import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const screen = readFileSync('ios-native/Vamoverse/CrewScreen.swift', 'utf8')

describe('Students More menu rows land on the 40pt pitch', () => {
  it('keeps 40pt rows with no inter-row hairlines inside the ScrollView chip bar', () => {
    expect(screen).toContain('ScrollView(.horizontal, showsIndicators: false)')
    expect(screen).toContain('.frame(maxWidth: .infinity, minHeight: 40, alignment: .leading)')
    expect(screen).not.toMatch(/moreOpen, chips\.count > 1[\s\S]{0,600}EP\.hairline/)
  })

  it('paints the dropdown above the list with an explicit stack scope', () => {
    expect(screen).toContain('VStack(spacing: 0) {')
    expect(screen).toContain('chipBar(chips)')
    expect(screen).not.toMatch(/chipBar\(chips\)\s*\.zIndex\(1\)/)
    expect(screen).toContain('.zIndex(1)')
  })
})
