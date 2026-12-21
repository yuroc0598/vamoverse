import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const screen = readFileSync('ios-native/Vamoverse/PlayerProgressScreen.swift', 'utf8')

describe('child Progress back dismisses the nested screen while the root keeps pop (UX-2 #58)', () => {
  it('backs a nested Progress with dismiss and the root with pop', () => {
    expect(screen).toContain('@Environment(\\.dismiss) private var dismiss')
    expect(screen).toContain('EPPageHeader(title: "Progress", back: { playerId == nil ? navigator.pop() : dismiss() })')
  })

  it('lands back on the family picker with its selection context intact', () => {
    expect(screen).toContain('if showFamily')
    expect(screen).toContain('familyContent')
    expect(screen).toContain('.navigationDestination(item: $selectedJunior)')
  })

  it('adds no checkmark substitute for the landing', () => {
    expect(screen).not.toContain('checkmark.circle.fill')
    expect(screen).not.toContain('progress.kid.selected')
    expect(screen).not.toContain('pickedJuniorId')
  })
})
