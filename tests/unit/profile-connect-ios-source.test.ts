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
  it('connected profiles get Message, opening the 1:1 thread by userId', () => {
    expect(profile).toContain('profile.connection == "connected" && !clientKnown')
    expect(profile).toContain('ProfileConnectButton(profile: profile, clientKnown: coach.current(for: userId)?.client != nil, reloaded: { tick += 1 })')
    expect(profile).toContain('.accessibilityIdentifier("player.message")')
    expect(profile).toContain('try await session.api.run(.messagesStart, StartThreadInput(userId: profile.userId')
    expect(profile).toContain('navigator.open(.conversation(id: started.threadId), isProvider: session.account?.isProvider ?? false)')
  })
  it('received profiles get Accept / Decline, resolving the inbound requestId by userId', () => {
    expect(profile).toContain('profile.connection == "received"')
    expect(profile).toContain('try await session.api.run(.connectionsRequests, NoInput())')
    expect(profile).toContain('requests?.incoming.first(where: { $0.person.userId == profile.userId })?.requestId')
    expect(profile).toContain('.accessibilityIdentifier("player.accept")')
    expect(profile).toContain('.accessibilityIdentifier("player.decline")')
    expect(profile).toContain('try await session.api.run(.connectionsAccept, ConnectionRequestInput(requestId: requestId))')
    expect(profile).toContain('try await session.api.run(.connectionsDecline, ConnectionRequestInput(requestId: requestId))')
    expect(profile).toContain('reloaded: { tick += 1 }')
  })
  it('a failed or unmatched request fetch never renders empty: retry or gone text', () => {
    expect(profile).toContain('.task(id: RequestsKey(userId: profile.userId, connection: profile.connection, retry: retry))')
    expect(profile).toContain('requestsFailed = true')
    expect(profile).toContain('.accessibilityIdentifier("player.retryRequest")')
    expect(profile).toContain('} else if requestsLoaded {')
    expect(profile).toContain('Text(RequestsCopy.gone)')
    expect(profile).toContain('.accessibilityIdentifier("player.requestGone")')
    expect(profile).toContain('.accessibilityIdentifier("player.requestLoading")')
  })
})

describe('person profile empty intro (77-8)', () => {
  it('shows a static No-intro line when there is no intro, never child-derived data', () => {
    expect(profile).toContain('} else {\n                Text("No intro yet")')
    expect(profile).toContain('.accessibilityIdentifier("player.noIntro")')
    expect(profile).not.toMatch(/No intro yet.*\\\(/)
    for (const leak of ['junior', 'family', 'kid', 'guardian']) expect(profile.toLowerCase()).not.toContain(leak)
  })
})
