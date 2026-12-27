import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const kit = readFileSync('ios-native/VamoKit/Sources/VamoKit/PlayerModels.swift', 'utf8')
const chatlist = readFileSync('ios-native/VamoKit/Sources/VamoKit/ChatList.swift', 'utf8')
const commands = readFileSync('ios-native/VamoKit/Sources/VamoKit/PlayerCommands.swift', 'utf8')
const tray = readFileSync('ios-native/Vamoverse/ChatPlusTray.swift', 'utf8')
const inbox = readFileSync('ios-native/Vamoverse/InboxScreens.swift', 'utf8')

describe('+ tray (79-7)', () => {
  it('sends real location/contact payloads beside the required body', () => {
    expect(commands).toContain('public let location: SharedLocation?')
    expect(commands).toContain('public let contact: SharedContact?')
    expect(kit).toContain('public struct SharedLocation')
    expect(kit).toContain('public struct SharedContact')
    expect(kit).toContain('public let playerId: String?')
    expect(kit).toContain('public let providerId: String?')
  })

  it('threads carry parent-first people for the invite chooser', () => {
    expect(kit).toContain('public struct ThreadPerson')
    expect(kit).toContain('public let people: [ThreadPerson]')
  })

  it('tray is a fixed panel with three tiles, no Photos', () => {
    expect(tray).toContain('.frame(height: 270)')
    expect(tray).toContain('Color(hex: 0xEBF2EE)')
    expect(tray).toContain('Color(hex: 0xD9DEDC)')
    expect(tray).toContain('trayTile(title: "Invite", systemImage: "calendar")')
    expect(tray).toContain('trayTile(title: "Location", systemImage: "mappin")')
    expect(tray).toContain('trayTile(title: "Contact", systemImage: "person.text.rectangle")')
    expect(tray).toContain('.frame(width: 76)')
    expect(tray).toContain('.frame(minHeight: 64)')
    expect(tray).not.toContain('Photos')
    expect(tray).not.toContain('photos')
  })

  it('invite panel says who is a parent and who is a child, with pinned Continue, and one person needs no panel', () => {
    expect(tray).toContain('if children.contains(person.playerId) { return "Child" }')
    expect(tray).toContain('if !children.isEmpty { return "Parent" }')
    expect(tray).toContain('if people.count == 1, let only = people.first {')
    expect(tray).toContain('.frame(height: 154)')
    expect(tray).toContain('"chat.tray.invite.continue"')
    expect(inbox).toContain('people: conversation.thread.people, children: Set((conversation.thread.peer?.children ?? []).map(\\.id)), onInvitePlayers: { inviteTrayPlayers($0) }')
    expect(inbox).toContain('private func inviteTrayPlayers(_ ids: [String])')
  })

  it('location panel picks a saved court and sends lat/lng', () => {
    expect(tray).toContain('async let courtsRead = session.api.run(.listCourts, NoInput())')
    expect(tray).toContain('.accessibilityIdentifier("chat.tray.place.picked")')
    expect(tray).toContain('"Open in Maps ›"')
    expect(tray).toContain('"chat.tray.location.send"')
    expect(inbox).toContain('location: SharedLocation(lat: place.lat, lng: place.lng, label:')
  })

  it('contact panel lists coaches plus non-junior students, sends player XOR provider', () => {
    expect(tray).toContain('ShareContacts.shareable(all)')
    expect(chatlist).toContain('public static func shareable(_ contacts: ChatContacts) -> [ChatContact]')
    expect(chatlist).toContain('(contacts.coaches + contacts.students).filter { $0.junior != true }')
    expect(chatlist).toContain('junior = try c.decodeIfPresent(Bool.self, forKey: .junior)')
    expect(tray).toContain('ContactCardView(contact:')
    expect(tray).toContain('"View page ›"')
    expect(tray).toContain('"chat.tray.contact.send"')
    expect(inbox).toContain('SharedContact(playerId: playerId, name: contact.label)')
    expect(inbox).toContain('SharedContact(providerId: providerId, name: contact.label)')
  })

  it('thread bubbles render location/contact cards', () => {
    expect(inbox).toContain('if message.location != nil || message.contact != nil { directBubble(message, threadKind: threadKind) }')
    expect(inbox).toContain('if let location = message.location {')
    expect(inbox).toContain('LocationCardView(location: location, address: nil)')
    expect(inbox).toContain('} else if let contact = message.contact {')
    expect(inbox).toContain('ContactCardView(contact: contact, roleLine: nil, onViewPage:')
    expect(inbox).toContain('contactPageLink(contact, isProvider:')
  })

  it('contact sends carry only strict keys, reads keep slug for View page', () => {
    expect(kit).toContain('private enum SendKeys: String, CodingKey { case playerId, providerId }')
    expect(kit).toContain('try c.encodeIfPresent(playerId, forKey: .playerId)')
    expect(kit).toContain('slug = try c.decodeIfPresent(String.self, forKey: .slug)')
    expect(kit).toContain('viewHref = try c.decodeIfPresent(String.self, forKey: .viewHref)')
  })

  it('picker preview shows no View-page link (slug unknown pre-send)', () => {
    expect(tray).toContain('onViewPage: nil, compact: true)')
    expect(tray).not.toContain('.provider(slug: picked.username)')
    expect(inbox).not.toContain('.provider(slug: picked.username)')
  })
})
