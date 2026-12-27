import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'
const sheet = readFileSync('ios-native/Vamoverse/CoachMoveSheet.swift', 'utf8')
const picker = readFileSync('ios-native/Vamoverse/PlayerPicker.swift', 'utf8')
const rows = sheet.slice(sheet.indexOf('struct CoachMoveChangeRows'))
const search = picker.slice(picker.indexOf('HStack(spacing: 8) {'), picker.indexOf('.background(Color.white)'))
describe('dark fixed ink on fixed light fills', () => {
  it('keeps fixed dark ink on both cream highlights of the coach move box', () => {
    const bgs = [...rows.matchAll(/\.background\(Color\(hex: 0xFFF0CC\)\)/g)]
    expect(bgs).toHaveLength(2)
    for (const bg of bgs) {
      const rest = rows.slice(bg.index! + bg[0].length)
      expect(rest).toMatch(/^\s*\.foregroundStyle\(EP\.ink\)/)
    }
    expect(readFileSync('ios-native/Vamoverse/EmeraldPearl.swift', 'utf8')).toContain('static let ink = Color(hex: EmeraldPearl.ink)\n')
  })
  it.each(['AcceptPaySheet', 'OfferTakeSheet', 'SeriesAcceptSheet'])('keeps the amounts on the white box of %s in fixed ink', (name) => {
    const source = readFileSync(`ios-native/Vamoverse/${name}.swift`, 'utf8')
    const row = source.slice(source.indexOf('private func whiteRow('))
    expect(row.slice(0, row.indexOf('\n    }\n'))).toContain('Text(value)\n                .font(.subheadline)\n                .foregroundStyle(EP.ink)')
  })
  it('keeps the prices on the white card of a coach’s own page readable', () => {
    const coach = readFileSync('ios-native/Vamoverse/ProviderScreen.swift', 'utf8')
    const card = coach.slice(coach.indexOf('private var offersCard'), coach.indexOf('Text(cancelLine(provider))'))
    expect(card).toContain('Text(OfferRates.price(price)).font(.subheadline).foregroundStyle(EP.readable)')
    expect(card).toContain('.fill(Color.white))')
  })
  it('keeps the always-mint edit page light as a whole', () => {
    const edit = readFileSync('ios-native/Vamoverse/EditSessionForm.swift', 'utf8')
    expect(edit).toContain('.background(EP.hero.ignoresSafeArea())\n        .environment(\\.colorScheme, .light)\n        .onAppear(perform: fill)')
  })
  it('keeps fixed white-surface ink on the typed text, prompt and icon of the search field', () => {
    expect(search).toContain('.foregroundStyle(EP.text(.primary, on: .white))')
    expect(search).toContain('EmeraldPearl.placeholder(on: .white)')
    expect(search).toContain('.foregroundStyle(EP.text(.secondary, on: .white))')
    expect(search).not.toContain('SagePaint.secondaryText')
    expect(search).not.toContain('TextField(PlayerPickerModel.searchPlaceholder, text:')
  })
})
