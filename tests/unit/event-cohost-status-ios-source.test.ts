import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const screens = readFileSync('ios-native/Vamoverse/EventScreens.swift', 'utf8')
const kit = readFileSync('ios-native/VamoKit/Sources/VamoKit/Events.swift', 'utf8')
const config = readFileSync('ios-native/Vamoverse/AppConfig.swift', 'utf8')

describe('co-host unknown statuses read as invited (77-3)', () => {
  it('only accepted hosts show the role; pending shows pending, rest invited', () => {
    expect(screens).toContain('Labels.shared.hostRole(host.status == "accepted" ? host.role : host.status == "pending_host_approval" ? "pending" : "invited")')
  })

  it('invite searches name/@username/phone with no email path', () => {
    expect(screens).toContain('EPSearchField(title: "Name, @username, or phone", text: $inviteQuery')
    expect(screens).toContain('.playersSearch, PlayersSearchInput(query: String(q.prefix(80)), role: "coach")')
    expect(screens).toContain('.eventsInviteHost, InviteHostInput(eventId: e.id, userId: userId)')
    expect(screens).toContain('.eventsInviteHost, InviteHostInput(eventId: e.id, phone: phone)')
    expect(screens).not.toContain('Invite a co-host by email')
    expect(screens).not.toContain('name@example.com')
    expect(kit).toContain('public let userId: String?')
  })

  it('pending rows carry host Allow / Deny on the allow/deny commands', () => {
    expect(screens).toContain('.accessibilityIdentifier("host.allow.\\(host.hostId)")')
    expect(screens).toContain('.accessibilityIdentifier("host.deny.\\(host.hostId)")')
    expect(screens).toContain('.eventsAllowHost, AllowHostInput(eventId: e.id, hostId: host.hostId)')
    expect(screens).toContain('.eventsDenyHost, DenyHostInput(eventId: e.id, hostId: host.hostId)')
    expect(kit).toContain('public static var eventsAllowHost: Self { .init("events.allowHost") }')
    expect(kit).toContain('public static var eventsDenyHost: Self { .init("events.denyHost") }')
  })

  it('the co-host feature flag is on', () => {
    expect(config).toContain('static let coHosts = true')
  })
})
