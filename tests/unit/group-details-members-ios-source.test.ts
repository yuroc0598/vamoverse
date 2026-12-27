import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const details = readFileSync('ios-native/Vamoverse/GroupDetailsScreen.swift', 'utf8')
const tap = readFileSync('ios-native/VamoKit/Sources/VamoKit/GroupMemberTap.swift', 'utf8')
const records = readFileSync('ios-native/VamoKit/Sources/VamoKit/GroupRecords.swift', 'utf8')
const inbox = readFileSync('ios-native/Vamoverse/InboxScreens.swift', 'utf8')

describe('iOS group Details members open profiles from the photo button', () => {
  it('keeps the server profile target on the decoded member instead of dropping it', () => {
    expect(records).toContain('public let profile: ChatProfileTarget?')
    expect(records).toContain('case ("provider", let slug?, _, _): profile = .provider(slug: slug)')
    expect(records).toContain('case ("person", _, let playerId?, _): profile = .person(playerId: playerId)')
    expect(records).toContain('public let tap: MemberTap?')
    expect(records).toContain('tap = (try? c.decodeIfPresent(MemberTap.self, forKey: .tap)) ?? nil')
  })

  it('maps a member to the existing profile route or the nickname card with the same rules as the message avatar tap', () => {
    expect(tap).toContain("if let tap = member.tap, let kind = tap.kind?.trimmingCharacters(in: .whitespacesAndNewlines), !kind.isEmpty {")
    expect(tap).toContain('case "student":')
    expect(tap).toContain('case "player":')
    expect(tap).toContain('case "provider":')
    expect(tap).toContain('case "alias":')
    expect(tap).toContain('if member.shownAs == "alias" { return .aliasCard(name: name) }')
    expect(tap).toContain('guard member.shownAs == "real", case .provider(let slug)? = member.profile, ChatProfileTap.isSafeSlug(slug) else { return .inert }')
    expect(tap).toContain('return .provider(slug: slug)')
    expect(tap).toContain('guard !name.isEmpty else { return .inert }')
    expect(tap).toContain('if member.me { return .me }')
    expect(tap).toContain('"Open profile: \\(member.label.trimmingCharacters(in: .whitespacesAndNewlines))"')
  })

  it('renders each tappable member photo as a button with the mock label and a stable id, pushing the existing route or the nickname card', () => {
    const face = details.slice(details.indexOf('private func memberFace('), details.indexOf('private func openMember('))
    expect(face).toContain('Button { openMember(member) } label: {')
    expect(face).toContain('FaceAvatar(face: member.face, size: 30)')
    expect(face).toContain('.frame(minWidth: 44, minHeight: 44)')
    expect(face).toContain('.accessibilityLabel(GroupMemberTap.openLabel(for: member))')
    expect(face).toContain('.accessibilityIdentifier("group.member.\\(index)")')
    const open = details.slice(details.indexOf('private func openMember('), details.indexOf('private func fact('))
    expect(open).toContain('navigator.open(.student(id: id), isProvider: session.account?.isProvider ?? false)')
    expect(open).toContain('navigator.open(.player(userId: id), isProvider: session.account?.isProvider ?? false)')
    expect(open).toContain('navigator.open(.provider(slug: slug), isProvider: session.account?.isProvider ?? false)')
    expect(open).toContain('memberAlias = MemberAliasCard(name: name)')
    expect(details).toContain('.sheet(item: $memberAlias) { card in AliasCardSheet(name: card.name) }')
  })

  it('makes the whole member row the tap target (body + name, not just the avatar)', () => {
    const row = details.slice(details.indexOf('private func memberRow('), details.indexOf('private func memberFace('))
    expect(row).toContain('if GroupMemberTap.isTappable(member) {')
    expect(row).toContain('Button { openMember(member) } label: { body }')
    expect(row).toContain('.contentShape(Rectangle())')
    expect(row).toContain('.accessibilityLabel(GroupMemberTap.openLabel(for: member))')
    expect(row).toContain('.accessibilityIdentifier("details.member")')
  })
  it('reuses the conversation nickname card for anonymous members instead of inventing a new screen', () => {
    expect(inbox).toContain('struct AliasCardSheet: View {')
    expect(inbox).not.toContain('private struct AliasCardSheet')
    expect(details).not.toMatch(/struct AliasCardSheet|struct NicknameCard|struct MemberProfile/)
  })
})
