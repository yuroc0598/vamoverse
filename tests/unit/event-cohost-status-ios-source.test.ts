import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const screens = readFileSync('ios-native/Vamoverse/EventScreens.swift', 'utf8')
const kit = readFileSync('ios-native/VamoKit/Sources/VamoKit/Events.swift', 'utf8')
const config = readFileSync('ios-native/Vamoverse/AppConfig.swift', 'utf8')
const draw = readFileSync('ios-native/Vamoverse/DrawScreen.swift', 'utf8')

describe('co-host unknown statuses read as invited (77-3)', () => {
  it('only accepted hosts show the role; pending shows pending, rest invited', () => {
    expect(screens).toContain('Labels.shared.hostRole(host.status == "accepted" ? host.role : host.status == "pending_host_approval" ? "pending" : "invited")')
  })

  it('invite searches name/@username/phone with no email path', () => {
    expect(screens).toContain('EPSearchField(title: "Name, @username, or phone", text: $inviteQuery')
    expect(screens).toContain('.searchPeople, PlayersSearchInput(query: String(q.prefix(80)), role: "coach")')
    expect(screens).toContain('.inviteHost, InviteHostInput(eventId: e.id, userId: userId)')
    expect(screens).toContain('.inviteHost, InviteHostInput(eventId: e.id, phone: phone)')
    expect(screens).not.toContain('Invite a co-host by email')
    expect(screens).not.toContain('name@example.com')
    expect(kit).toContain('public let userId: String?')
  })

  it('pending rows carry host Allow / Deny on the allow/deny commands', () => {
    expect(screens).toContain('.accessibilityIdentifier("host.allow.\\(host.hostId)")')
    expect(screens).toContain('.accessibilityIdentifier("host.deny.\\(host.hostId)")')
    expect(screens).toContain('.allowHost, AllowHostInput(eventId: e.id, hostId: host.hostId)')
    expect(screens).toContain('.denyHost, DenyHostInput(eventId: e.id, hostId: host.hostId)')
    expect(kit).toContain('public static var allowHost: Self { .init(.allowHost) }')
    expect(kit).toContain('public static var denyHost: Self { .init(.denyHost) }')
  })

  it('the co-host feature flag is on', () => {
    expect(config).toContain('static let coHosts = true')
  })

  it('the draws flag is on with links on both pages (234)', () => {
    expect(config).toContain('static let draws = true')
    expect(screens).toContain('if Features.draws, let label = option.division?.drawLinkLabel')
    expect(screens).toContain('NavigationLink(value: AppLink.draw(eventId: e.id, optionId: option.id))')
  })

  it('unstarted matches say time and court are still to come (234)', () => {
    expect(draw).toContain('if match.scoreLabel == nil && match.startsAt == nil {')
    expect(draw).toContain('MatchStatusText.label(match.status)')
    expect(draw).toContain('"Time and court to be set"')
  })

  it('a taken-back invite reads inline, not as a red error (229)', () => {
    expect(screens).toContain('if error.code == "not_found" {')
    expect(screens).toContain('inviteGone = "\\(inviterFirst ?? "The organizer") took back this invitation."')
    expect(screens).toContain('.accessibilityIdentifier("invite.gone")')
    expect(screens).toContain('guard !busy else { return }')
  })
})
