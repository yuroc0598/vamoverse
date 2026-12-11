import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const slider = readFileSync('ios-native/Vamoverse/AgeRangeSlider.swift', 'utf8')
const model = readFileSync('ios-native/VamoKit/Sources/VamoKit/AgeRange.swift', 'utf8')
const lesson = readFileSync('ios-native/Vamoverse/SingleLessonScreen.swift', 'utf8')
const offering = readFileSync('ios-native/Vamoverse/OfferingScreens.swift', 'utf8')
const commands = readFileSync('ios-native/VamoKit/Sources/VamoKit/ProviderCommands.swift', 'utf8')
const models = readFileSync('ios-native/VamoKit/Sources/VamoKit/ProviderModels.swift', 'utf8')

describe('age-range slider replacing the Adults/Kids picker', () => {
  it('spans 5 to 18+ with the mock track, fill, handle and scale styling', () => {
    expect(model).toContain('public static let min = 5')
    expect(model).toContain('public static let max = 18')
    expect(slider).toContain('EP.sage')
    expect(slider).toContain('EP.green')
    expect(slider).toContain('EP.hairline')
    expect(slider).toContain('.frame(width: 24, height: 24)')
    expect(slider).toContain('.frame(height: 6)')
    expect(slider).toContain('Text("18+")')
  })

  it('labels ranges and derives the audience like the mock', () => {
    expect(model).toContain('"All ages"')
    expect(model).toContain('"18+"')
    expect(model).toContain('public static func audience(lo: Int?, hi: Int?, fallback: String) -> String')
    expect(model).toContain('"adults"')
    expect(model).toContain('"juniors"')
    expect(slider).toContain('accessibilityLabel(label)')
    expect(slider).toContain('"Minimum age"')
    expect(slider).toContain('"Maximum age"')
  })

  it('replaces the lesson-form Ages segmented control with the slider', () => {
    expect(lesson).toContain('AgeRangeSlider(lo: $ageLo, hi: $ageHi)')
    expect(lesson).not.toContain('EPSegmented(selection: $audience')
    expect(lesson).toContain('AgeRange.audience(lo: ageLo, hi: ageHi, fallback: "adults")')
    expect(lesson).toContain('ageMin: ageLo, ageMax: ageHi')
  })

  it('replaces the offering-form For picker with the slider and keeps the derived audience', () => {
    expect(offering).toContain('AgeRangeSlider(')
    expect(offering).toContain('identifier: "offering.ages"')
    expect(offering).toContain('mutating func setAge(lo: Int, hi: Int)')
    expect(offering).toContain('form.ageMin = o.ageMin; form.ageMax = o.ageMax')
    expect(offering).toContain('ageMin: form.ageMin, ageMax: form.ageMax)')
    expect(offering).not.toContain('Picker("For", selection: $form.audience)')
  })

  it('carries min/max ages through the offering payload and model', () => {
    expect(commands).toContain('public var ageMin: Int?')
    expect(commands).toContain('public var ageMax: Int?')
    expect(commands).toContain('try c.encodeIfPresent(ageMin, forKey: .ageMin)')
    expect(commands).toContain('try c.encodeIfPresent(ageMax, forKey: .ageMax)')
    expect(models).toContain('public let ageMin: Int?')
    expect(models).toContain('public let ageMax: Int?')
  })

  it('anchors each thumb drag at gesture start and snaps linearly so 8 and 14 are exact (frame 160)', () => {
    expect(slider).toContain('@State private var startX: CGFloat? = nil')
    expect(slider).toContain('let base = startX ?? width * AgeRange.fraction(value)')
    expect(slider).toContain('base + drag.translation.width')
    expect(slider).toContain('.onEnded { _ in startX = nil }')
    expect(slider).not.toContain('width * AgeRange.fraction(value) + drag.translation.width')
    expect(slider).toContain('round((x / trackWidth)')
    const min = 5, max = 18, width = 325
    const value = (x: number) => min + Math.round((x / width) * (max - min))
    expect(value((3 * width) / 13)).toBe(8)
    expect(value((9 * width) / 13)).toBe(14)
  })
})
