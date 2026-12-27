import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const calendar = readFileSync('ios-native/Vamoverse/CoachCalendar.swift', 'utf8')
const links = readFileSync('ios-native/VamoKit/Sources/VamoKit/CoachAddLink.swift', 'utf8')
const navigator = readFileSync('ios-native/Vamoverse/Navigator.swift', 'utf8')

describe("Hitter calendar + opens the paid-hitting form directly (release 6.5 #226)", () => {
  it('keeps every server add item so the hitter single hitting item resolves instead of hiding the +', () => {
    expect(calendar).toContain('(navigator.coachNav?.add ?? []).compactMap { item in Self.link(item.key, date: date, time: time).map { (item.key, item.label, $0) } }')
    expect(calendar).not.toContain('.filter { ["lesson", "camp", "tournament"].contains($0.key) }')
  })

  it('labels the hitting row Paid hitting per the approved mock', () => {
    const menu = calendar.slice(calendar.indexOf('struct AddMenuCopy'), calendar.indexOf('struct KindStyle'))
    expect(menu).toContain('case "hitting": return "Paid hitting"')
    expect(menu).toContain('case "lesson": return "Private lessons"')
  })

  it('opens a sole add action directly instead of rendering a one-option menu', () => {
    expect(calendar).toContain('SingleActionChoice.resolve(count: items.count)')
    expect(calendar).toContain('case .direct:\n            Button { navigator.open(items[0].link, isProvider: true) } label: { plusFace }')
    expect(calendar).toContain('case .hidden:\n            EmptyView()')
  })

  it('routes hitting to the paid-hitting offering form, which carries Find a court', () => {
    expect(links).toContain('case "hitting": .newOffering(kind: "hitting", date: date, time: time)')
    expect(calendar).toContain('CoachAddLink.route(key, date: date, time: time)')
    expect(navigator).toContain('case .newOffering(let kind, let date, let time, let forPlayer, let request): NewOfferingScreen(kind: kind, date: date, time: time, forPlayer: forPlayer, request: request)')
    expect(readFileSync('ios-native/Vamoverse/CourtPicker.swift', 'utf8')).toContain('Find a court')
  })
})
