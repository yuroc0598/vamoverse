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

  it('documents the frame-197 root cause: the seeded Sam photo is one flat color', () => {
    const b64 = fixture.match(/const SAM_SEED_PHOTO =\n  '([A-Za-z0-9+/=]+)'/)?.[1]
    expect(b64).toBeTruthy()
    const raw = Buffer.from(b64!, 'base64')
    let pos = 8
    let width = 0
    const pixels: number[][] = []
    while (pos < raw.length) {
      const len = raw.readUInt32BE(pos)
      const type = raw.subarray(pos + 4, pos + 8).toString('latin1')
      const data = raw.subarray(pos + 8, pos + 8 + len)
      pos += 12 + len
      if (type === 'IHDR') width = data.readUInt32BE(0)
      if (type === 'IDAT') {
        const out = inflateSync(data)
        const stride = 1 + width * 3
        for (let row = 0; row + stride <= out.length; row += stride)
          for (let x = 0; x < width; x++) pixels.push([out[row + 1 + x * 3]!, out[row + 2 + x * 3]!, out[row + 3 + x * 3]!])
      }
    }
    expect(width).toBe(8)
    expect(pixels.length).toBeGreaterThan(0)
    expect(new Set(pixels.map((p) => p.join(','))).size).toBe(1)
  })
})
