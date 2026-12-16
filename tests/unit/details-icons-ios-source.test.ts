import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const detail = readFileSync('ios-native/Vamoverse/EventDetailsScreen.swift', 'utf8')
const edit = readFileSync('ios-native/Vamoverse/GroupDetailsEditScreen.swift', 'utf8')
const offering = readFileSync('ios-native/Vamoverse/OfferingScreens.swift', 'utf8')
const court = readFileSync('ios-native/Vamoverse/CourtPicker.swift', 'utf8')
const row = readFileSync('ios-native/Vamoverse/FormDateTimeRow.swift', 'utf8')

describe('Details + edit icons (79-4, #4F7463 EP.green)', () => {
  it('maps every Details factRow label to its symbol in EP.green', () => {
    for (const [label, symbol] of [['Time', 'clock'], ['Place', 'mappin.and.ellipse'], ['Price', 'creditcard'], ['Spots', 'person.2'], ['Description', 'text.alignleft']]) {
      expect(detail).toContain(`case "${label}": symbol = "${symbol}"`)
    }
    expect(detail).toContain('Image(systemName: symbol).font(.subheadline).foregroundStyle(EP.green).accessibilityHidden(true)')
    expect(detail).toContain('factRow("Price", VamoFormat.money(data.priceCents) + " per player")')
  })

  it('maps every Edit fieldBox label to its symbol in EP.green', () => {
    for (const [copy, symbol] of [['time', 'clock'], ['place', 'mappin.and.ellipse'], ['description', 'text.alignleft'], ['plan', 'list.bullet']]) {
      expect(edit).toContain(`case GroupDetailsEditCopy.${copy}: symbol = "${symbol}"`)
    }
    expect(edit).toContain('Image(systemName: symbol).font(.footnote).foregroundStyle(EP.green).accessibilityHidden(true)')
  })

  it('icons the offering edit fields Form-natively without touching shared defaults', () => {
    expect(offering).toContain('Image(systemName: "creditcard").foregroundStyle(EP.green)')
    expect(offering).toContain('Image(systemName: "person.2").foregroundStyle(EP.green)')
    expect(offering).toContain('icon: "mappin.and.ellipse"')
    expect(offering).toContain('icon: "clock"')
    expect(offering).toContain('Image(systemName: "text.alignleft").foregroundStyle(EP.green)')
    expect(court).toContain('var icon: String? = nil')
    expect(row).toContain('var icon: String? = nil')
  })
})
