import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const inbox = readFileSync('ios-native/Vamoverse/InboxScreens.swift', 'utf8')
const tray = readFileSync('ios-native/Vamoverse/ChatPlusTray.swift', 'utf8')
const peer = readFileSync('ios-native/VamoKit/Sources/VamoKit/ChatPeer.swift', 'utf8')
const models = readFileSync('ios-native/VamoKit/Sources/VamoKit/ProviderModels.swift', 'utf8')
const flow = readFileSync('ios-native/VamoKit/Sources/VamoKit/InviteFlow.swift', 'utf8')
const sheet = readFileSync('ios-native/Vamoverse/InviteSheet.swift', 'utf8')
const chooser = readFileSync('ios-native/Vamoverse/InviteKidsChooser.swift', 'utf8')

describe('invite header button (player / parent / coach threads)', () => {
  it('nav Invite capsule removed; composer plus always opens the tray; Book unchanged', () => {
    expect(inbox).not.toContain('.accessibilityIdentifier("conversation.invite")')
    expect(inbox).not.toContain('if thread.pairBlocked != true, bookSlug(thread) == nil, !inviteCandidates(thread).isEmpty')
    expect(inbox).toContain('.accessibilityIdentifier("conversation.invitePlus")')
    expect(inbox).toContain('else { tray = .tiles; revealLatest() }')
    expect(tray).toContain('if canInvite {')
    expect(inbox).toContain('if thread.pairBlocked != true, let slug = bookSlug(thread)')
  })

  it('player peer yields its own single target, tray routes single to sheet and multi to group', () => {
    expect(inbox).toContain("if case .person(let playerId)? = peer.profile { return [(id: playerId, name: peer.label)] }")
    expect(inbox).toContain('peer.children.filter { $0.invitable }')
    expect(inbox).toContain('if ids.count == 1, let id = ids.first {')
    expect(inbox).toContain('inviteGroupIds = ids')
    expect(inbox).not.toContain('beginInvite')
  })

  it('Invite left the direct menu', () => {
    expect(inbox).not.toContain('direct.menu.invite')
    expect(inbox).not.toContain('openInvite')
  })

  it('kid chooser lists one row per kid, addressed invite lands on the sent screen', () => {
    expect(chooser).toContain('.accessibilityIdentifier("invite.kid.\\(kid.id)")')
    expect(inbox).toContain('InviteSentScreen(sent: sent, done: { if sentQueue.isEmpty { sentInvite = nil }')
    expect(inbox).toContain('addressee: inviteAddressee')
  })
})

describe('invite kids model + group sent rows', () => {
  it('thread peers decode children tolerantly', () => {
    expect(peer).toContain('public let children: [PeerChild]')
    expect(peer).toContain('?? []')
    expect(peer).toContain('?? true')
  })

  it('group send builds Session/When/Price rows addressed to the parent', () => {
    expect(flow).toContain('public static func makeGroup(addressee:')
    expect(flow).toContain('Row(label: "Session"')
    expect(flow).toContain('Row(label: "When"')
    expect(flow).toContain('Row(label: "Price"')
    expect(flow).toContain('Invite sent to \\(addressee)')
    expect(sheet).toContain('onSent(sent)')
  })

  it('addPlayer results tolerate the new startsAt/priceCents fields', () => {
    expect(models).toContain('public let startsAt: String?')
    expect(models).toContain('public let priceCents: Int?')
  })
})
