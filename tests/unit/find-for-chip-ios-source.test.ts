import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const screen = readFileSync('ios-native/Vamoverse/FindScreen.swift', 'utf8')
const search = readFileSync('ios-native/VamoKit/Sources/VamoKit/FindSearch.swift', 'utf8')
const me = readFileSync('ios-native/Vamoverse/MeScreen.swift', 'utf8')

describe('guardian For chip portraits (26/112)', () => {
  it('carries the junior photo from family into the child model', () => {
    expect(search).toContain('public let photoUrl: String?')
    expect(search).toContain('public init(id: String, firstName: String, photoUrl: String? = nil, basis: FindRatingBasis = FindRatingBasis())')
    expect(search).toContain('photoUrl: $0.photoUrl')
  })

  it('renders the photo in the chip and keeps initials visible when selected', () => {
    expect(screen).toContain('photoUrl: child.photoUrl, size: 20, corner: 10, selected: on')
    expect(screen).toContain('let on = filters.childId == child.id')
    expect(me).toContain('var selected = false')
    expect(me).toContain('fill(fill ?? (light ? Color.white : (selected ? Color.white.opacity(0.3) : Color.accentColor.opacity(0.15))))')
    expect(me).toContain('foregroundStyle(fill != nil ? Color(hex: 0x24473B) : (light ? Color(hex: 0x24473B) : (selected ? Color.white : Color.accentColor)))')
  })
})
