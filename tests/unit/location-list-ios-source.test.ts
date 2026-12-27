import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const tray = readFileSync('ios-native/Vamoverse/ChatPlusTray.swift', 'utf8')
const inbox = readFileSync('ios-native/Vamoverse/InboxScreens.swift', 'utf8')
const commands = readFileSync('ios-native/VamoKit/Sources/VamoKit/PlayerCommands.swift', 'utf8')

describe('location list consumes threadLocations: pin first, rows, caller courts fallback (Build 87 #6)', () => {
  it('reads BE1 threadLocations with the exact 7-key shape and fetches it concurrently with courts', () => {
    expect(commands).toContain('public struct ThreadLocation: Decodable, Sendable, Equatable, Identifiable')
    expect(commands).toContain('public let timezone: String')
    expect(commands).toContain('extension Call where Input == ThreadEventsInput, Output == ThreadLocations { public static var listThreadLocations')
    expect(tray).toContain('async let locationsRead = session.api.run(.listThreadLocations, ThreadEventsInput(threadId: threadId))')
    expect(tray).toContain('async let courtsRead = session.api.run(.listCourts, NoInput())')
  })

  it('assigns the location delegate and proves the usage key in both plists', () => {
    expect(tray).toContain('manager.delegate = self')
    expect(tray).toContain('manager.requestWhenInUseAuthorization()')
    const debug = readFileSync('ios-native/Config/Info-Debug.plist', 'utf8')
    const release = readFileSync('ios-native/Config/Info-Release.plist', 'utf8')
    expect(debug).toContain('NSLocationWhenInUseUsageDescription')
    expect(release).toContain('NSLocationWhenInUseUsageDescription')
  })

  it('lists the pin first, then shared places with address and session, home courts always after', () => {
    expect(tray).toContain('TrayPlace(id: "pin", title: "Your current location", sub: "Share a one-time pin"')
    expect(tray).toContain('TrayPlace(id: "loc:\\(loc.id)"')
    expect(tray).toContain('SharePlaces.locationSub(address: loc.address, session: loc.session, fallback:')
    expect(tray).toContain('SharePlaces.freshCourts(sendable, locations: shared)')
    expect(tray).toContain('SharePlaces.courtSub(address: court.address)')
    expect(tray).toContain('guard let lat = court.latitude, let lng = court.longitude else { return nil }')
    expect(tray).not.toContain('?? 0')
  })

  it('never auto-shares and keeps the options visible after selection', () => {
    expect(tray).toContain('Button { picked = (picked == place ? nil : place) }')
    expect(tray).toContain('TraySend(title: SharePlaces.sendTitle(peerFirst: peerFirst), disabled: true, identifier: "chat.tray.location.send"')
    expect(tray).toContain('TraySend(title: SharePlaces.sendTitle(peerFirst: peerFirst), disabled: false, identifier: "chat.tray.location.send"')
    expect(tray).toContain('.accessibilityIdentifier("chat.tray.place.picked")')
    expect(inbox).toContain('private func sendLocation(_ place: TrayPlace)')
    expect(tray).toContain('TrayHeader(title: "Share location", onBack: onBack)')
    expect(tray).toContain('TrayHeader(title: "Share contact", onBack: onBack)')
  })

  it('a denied pin leaves the alternatives selectable', () => {
    expect(tray).toContain('@Published var failed = false')
    expect(tray).toContain('case .denied, .restricted:')
    expect(tray).toContain('.accessibilityIdentifier("chat.tray.pin.unavailable")')
  })
})
