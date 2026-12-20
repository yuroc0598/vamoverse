import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const screen = readFileSync('ios-native/Vamoverse/ProviderScreen.swift', 'utf8')

describe('provider public-page courts use the location icon and icon-led info sections (UX-1 item 5)', () => {
  it('keeps the location icon on court rows and opens availability on tap', () => {
    expect(screen).toContain('Image(systemName: "mappin.and.ellipse")')
    expect(screen).toContain('accessibilityIdentifier("provider.court.\\(court.id)")')
    expect(screen).toContain('navigationDestination(isPresented: $booking)')
    expect(screen).toContain('AvailabilityBookScreen(slug: provider.slug')
  })

  it('renders every info section header with its icon', () => {
    expect(screen).toContain('visitorLabel("What I offer", icon: "sportscourt")')
    expect(screen).toContain('visitorLabel("Packages", icon: "ticket")')
    expect(screen).toContain('visitorLabel("Where \\(first) teaches", icon: "mappin.and.ellipse")')
    expect(screen).toContain('visitorLabel("Credentials", icon: "medal")')
    expect(screen).toContain('visitorLabel("Next open times", icon: "calendar")')
  })

  it('draws the icon ahead of the uppercased label in one header builder', () => {
    expect(screen).toContain('private func visitorLabel(_ title: String, icon: String? = nil)')
    expect(screen).toContain('Image(systemName: icon)')
  })
})
