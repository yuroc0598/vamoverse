import { readFileSync } from 'fs'
import { inflateSync } from 'zlib'
import { describe, expect, it } from 'vitest'

const provider = readFileSync('ios-native/Vamoverse/ProviderScreen.swift', 'utf8')
const journeys = readFileSync('ios-native/VamoverseUITests/Journeys.swift', 'utf8')
const flows = readFileSync('scripts/e2e-ios/native-flows.ts', 'utf8')
const fixture = readFileSync('scripts/calendar-fixture.ts', 'utf8')

describe("A provider's photo opens view-only and large (frame 197)", () => {
  it('taps the header avatar into a view-only sheet titled for the provider', () => {
    expect(provider).toContain('Button { showingPhoto = true } label: {')
    expect(provider).toContain('Avatar(name: provider.displayName, photoUrl: provider.avatarUrl, size: 56)')
    expect(provider).toContain('.accessibilityIdentifier("provider.photo")')
    expect(provider).toContain('.accessibilityLabel("\\(providerFirstName(provider.displayName))’s photo")')
    expect(provider).toContain('.sheet(isPresented: $showingPhoto) {')
    expect(provider).toContain('Text("\\(providerFirstName(provider.displayName))’s photo")')
    expect(provider).toContain('Avatar(name: provider.displayName, photoUrl: provider.avatarUrl, size: 96)')
    expect(provider).toContain('.accessibilityIdentifier("provider.photo.cancel")')
  })

  it('offers no edit affordance on someone else’s photo', () => {
    expect(provider).not.toContain('PhotoButton(')
    expect(provider).not.toContain('Button("Take photo")')
    expect(provider).not.toContain('Remove photo')
    expect(provider).not.toContain('.photosSet')
    expect(provider).not.toContain('.photosRemove')
  })

  it('covers the view-only sheet in E2E with a seeded-photo precondition', () => {
    expect(journeys).toContain('func test78b_PlayerViewsAProvidersPhotoLarge()')
    expect(journeys).toContain('app.buttons["provider.photo"]')
    expect(journeys).toContain('app.staticTexts["Sam’s photo"]')
    expect(flows).toContain("test: 'Journeys/test78b_PlayerViewsAProvidersPhotoLarge'")
    expect(flows).toContain('Sam has no seeded photo; reseed the lane before running test78b')
  })

})
