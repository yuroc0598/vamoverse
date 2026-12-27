import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const screen = readFileSync('ios-native/Vamoverse/PlayerProgressScreen.swift', 'utf8')
const radar = readFileSync('ios-native/Vamoverse/ProgressRadarView.swift', 'utf8')

describe('Progress picks the child in a sheet and switches on tabs (UX-2 #58 follow-up)', () => {
  it('backs a nested Progress with dismiss and the root with pop', () => {
    expect(screen).toContain('@Environment(\\.dismiss) private var dismiss')
    expect(screen).toContain('Button { playerId == nil ? navigator.pop() : dismiss() }')
    expect(screen).toContain('.accessibilityIdentifier("progress.title")')
    expect(screen).toContain('.accessibilityIdentifier("progress.person")')
  })

  it('opens the picker sheet for a parent with juniors and switches content on the tabs', () => {
    expect(screen).toContain('if showTabs')
    expect(screen).toContain('tabContent')
    expect(screen).toContain('.sheet(isPresented: $picking) { pickSheet }')
    expect(screen).toContain('.accessibilityIdentifier("progress.pick.\\(junior.id)")')
    expect(screen).toContain('.accessibilityIdentifier(tabId(tab))')
    expect(screen).toContain('case .kid(let id): "progress.tab.\\(id)"')
    expect(screen).toContain('.navigationTitle("Progress")')
    expect(screen).toContain('.accessibilityIdentifier("progress.pick.close")')
    expect(screen).not.toContain('.navigationDestination(item: $selectedJunior)')
  })

  it('summarizes strongest and weakest from the server tiers above the radar', () => {
    expect(screen).toContain('ProgressRadar.summary(axes: shown.axes)')
    expect(screen).toContain('.accessibilityIdentifier("progress.summary")')
    expect(screen).toContain('Text("Strongest: ").bold()')
    expect(screen).toContain('Text("Needs work: ").bold()')
    expect(radar).toContain('Text("\\(ring)")')
    const kit = readFileSync('ios-native/VamoKit/Sources/VamoKit/ProgressRadar.swift', 'utf8')
    expect(kit).toContain('public static func summary(axes: [PlayerProgress.Axis]) -> (strong: PlayerProgress.Axis, weak: PlayerProgress.Axis)?')
  })

  it('adds no checkmark substitute for the landing', () => {
    expect(screen).not.toContain('checkmark.circle.fill')
    expect(screen).not.toContain('progress.kid.selected')
    expect(screen).not.toContain('pickedJuniorId')
  })

  it('keeps the lesson-taking parent as the last sheet row and Me tab', () => {
    expect(screen).toContain('if ownLessons {')
    expect(screen).toContain('.accessibilityIdentifier("progress.pick.own")')
    expect(screen).toContain('case .own: "Me"')
    expect(screen).toContain('case .own: "progress.tab.own"')
    expect(screen).toContain('Avatar(name: tabAvatarName(tab), photoUrl: tabAvatarPhoto(tab), size: 28, selected: tab == scope)')
    expect(screen).toContain('.background(tab == scope ? EP.green : Color.white, in: Capsule())')
  })

  it('paints the page light grey from the top with the history as a second card', () => {
    expect(screen).toContain('EPPageScreen(title: nil, band: Color(hex: 0xF5F6F6)')
    expect(screen).toContain('.accessibilityIdentifier("progress.history")')
    expect(screen).toContain('"No levels yet. The coach adds them after a lesson."')
    expect(screen).toContain('.accessibilityIdentifier("progress.levelsEmpty")')
  })
})
