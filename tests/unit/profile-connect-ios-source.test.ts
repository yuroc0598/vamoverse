import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const profile = readFileSync('ios-native/Vamoverse/PlayerProfileScreen.swift', 'utf8')
const kit = readFileSync('ios-native/VamoKit/Sources/VamoKit/PlayersFind.swift', 'utf8') + readFileSync('ios-native/VamoKit/Sources/VamoKit/Connections.swift', 'utf8')

describe('profile Add / Requested (280)', () => {
  it('the profile decodes the server connection state', () => {
    expect(kit).toContain('public let connection: String?')
    expect(kit).toContain('connection = (try? c.decodeIfPresent(String.self, forKey: .connection)) ?? nil')
  })
  it('the request goes through connections.request with userId + capped note', () => {
    expect(kit).toContain('public static var connectionsRequest: Self { .init("connections.request") }')
    expect(profile).toContain('try await session.api.run(.connectionsRequest, ConnectionSendInput(userId: profile.userId')
    expect(profile).toContain('.prefix(200)')
  })
  it('strangers get Add, sent requests show Requested, both wired to the sheet and toasts', () => {
    expect(profile).toContain('if profile.connection == nil && !sent')
    expect(profile).toContain('.accessibilityIdentifier("player.add")')
    expect(profile).toContain('profile.connection == "sent" || sent')
    expect(profile).toContain('.accessibilityIdentifier("player.requested")')
    expect(profile).toContain('"Waiting for \\(first) to accept."')
    expect(profile).toContain('EPModalTitleBand(title: "Add \\(first)")')
    expect(profile).toContain('.accessibilityIdentifier("player.sendRequest")')
    expect(profile).toContain('"Request sent. You’ll be connected when \\(first) accepts."')
  })
})
