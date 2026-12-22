import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const tray = readFileSync('ios-native/Vamoverse/ChatPlusTray.swift', 'utf8')
const inbox = readFileSync('ios-native/Vamoverse/InboxScreens.swift', 'utf8')
const commands = readFileSync('ios-native/VamoKit/Sources/VamoKit/PlayerCommands.swift', 'utf8')

describe('location list consumes threadLocations: pin first, rows, caller courts fallback (Build 87 #6)', () => {
  it('reads BE1 threadLocations with the exact 7-key shape and fetches it concurrently with courts', () => {
    expect(commands).toContain('public struct ThreadLocation: Decodable, Sendable, Equatable, Identifiable')
    expect(commands).toContain('public let timezone: String')
    expect(commands).toContain('extension Command where Input == ThreadEventsInput, Output == ThreadLocations { public static var messagesThreadLocations')
    expect(tray).toContain('async let locationsRead = session.api.run(.messagesThreadLocations, ThreadEventsInput(threadId: threadId))')
    expect(tray).toContain('async let courtsRead = session.api.run(.courtsList)')
  })

  it('assigns the location delegate and proves the usage key in both plists', () => {
    expect(tray).toContain('manager.delegate = self')
    expect(tray).toContain('manager.requestWhenInUseAuthorization()')
    const debug = readFileSync('ios-native/Config/Info-Debug.plist', 'utf8')
    const release = readFileSync('ios-native/Config/Info-Release.plist', 'utf8')
    expect(debug).toContain('NSLocationWhenInUseUsageDescription')
    expect(release).toContain('NSLocationWhenInUseUsageDescription')
  })

  it('lists the pin first, then live and upcoming thread venues, courts only as fallback', () => {
    expect(tray).toContain('TrayPlace(id: "pin", title: "My current location", sub: "Share a one-time pin"')
    expect(tray).toContain('TrayPlace(id: "loc:\\(loc.id)"')
    expect(tray).toContain('if locations?.isEmpty ?? true {')
    expect(tray).toContain('guard let lat = court.latitude, let lng = court.longitude else { return nil }')
    expect(tray).not.toContain('?? 0')
  })

  it('never auto-shares and keeps the options visible after selection', () => {
    expect(tray).toContain('Button { picked = (picked == place ? nil : place) }')
    expect(tray).toContain('TraySend(title: "Send", disabled: true, identifier: "chat.tray.location.send"')
    expect(tray).toContain('TraySend(title: "Send", disabled: false, identifier: "chat.tray.location.send"')
    expect(tray).toContain('.accessibilityIdentifier("chat.tray.place.picked")')
    expect(inbox).toContain('private func sendLocation(_ place: TrayPlace)')
  })

  it('a denied pin leaves the alternatives selectable', () => {
    expect(tray).toContain('@Published var failed = false')
    expect(tray).toContain('case .denied, .restricted:')
    expect(tray).toContain('.accessibilityIdentifier("chat.tray.pin.unavailable")')
  })
})
