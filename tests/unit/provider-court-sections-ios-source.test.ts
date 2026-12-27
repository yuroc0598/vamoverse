import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const screen = readFileSync('ios-native/Vamoverse/ProviderScreen.swift', 'utf8')

describe('provider public-page courts use the location icon and plain card titles (UX-1 item 5)', () => {
  it('keeps the location icon on court rows and opens availability on tap', () => {
    expect(screen).toContain('Image(systemName: "mappin")')
    expect(screen).toContain('accessibilityIdentifier("provider.court.\\(court.id)")')
    expect(screen).toContain('navigationDestination(isPresented: $booking)')
    expect(screen).toContain('AvailabilityBookScreen(slug: provider.slug')
  })

  it('renders every card with its plain 17px title', () => {
    expect(screen).toContain('cardTitle("Where \\(first) teaches")')
    expect(screen).toContain('cardTitle("What \\(first) offers")')
    expect(screen).toContain('cardTitle("Lesson packs")')
    expect(screen).toContain('cardTitle("Credentials")')
    expect(screen).toContain('cardTitle("Open classes")')
    expect(screen).not.toContain('visitorLabel(')
  })

  it('draws the title without an icon in one header builder', () => {
    expect(screen).toContain('private func cardTitle(_ title: String)')
    expect(screen).toContain('.font(.system(size: 17, weight: .semibold))')
  })
})
