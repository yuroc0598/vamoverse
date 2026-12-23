import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

// Source pins: server capability store (CTO ruling) replacing the build-flag gate.
const kit = (name: string) => readFileSync(`ios-native/VamoKit/Sources/VamoKit/${name}`, 'utf8')
const app = (name: string) => readFileSync(`ios-native/Vamoverse/${name}`, 'utf8')

describe('capabilities store', () => {
  it('reads app.capabilities with fail-closed decode', () => {
    const caps = kit('Capabilities.swift')
    expect(caps).toContain('public static var getCapabilities: Self { .init(.getCapabilities) }')
    expect(caps).toContain('connector = (try? c?.decodeIfPresent(Bool.self, forKey: .connector)) ?? false')
    expect(caps).toContain('eventDetails = (try? c?.decodeIfPresent(Bool.self, forKey: .eventDetails)) ?? false')
  })

  it('refreshes at launch, foreground and sign-in, failing closed on error', () => {
    const store = app('CapabilitiesStore.swift')
    expect(store).toContain('current = AppCapabilities.off')
    expect(store).toContain('try await api.run(.getCapabilities, NoInput())')
    const entry = app('VamoverseApp.swift')
    expect(entry).toContain('.environment(capabilities)')
    expect(entry).toContain('await capabilities.refresh(api: session.api)')
  })

  it('gates the Settings connector row and the chat plus item', () => {
    const me = app('MeScreen.swift')
    expect(me).toContain('if capabilities.enabled(.connector)')
    expect(me).toContain('settings.connectAgents')
    const chat = kit('ChatList.swift')
    expect(chat).toContain('connector: Bool = true')
    expect(chat).toContain('(connector ? [.connectAgent] : [])')
    const inbox = app('InboxScreens.swift')
    expect(inbox).toContain('@Environment(CapabilitiesStore.self) private var capabilities')
    expect(inbox).toContain('ChatPlusItem.items(connector: capabilities.enabled(.connector))')
  })

  it('keeps the build flag as a dev-only override plus fixture launch args', () => {
    const store = app('CapabilitiesStore.swift')
    expect(store).toContain('devEventDetailsOverride')
    expect(store).toContain('#if VAMO_EVENT_DETAILS')
    expect(store).toContain('-VamoCapabilitiesForce')
    expect(store).toContain('#if VAMO_FIXTURE_CLOCK')
    expect(store).toContain('var eventDetails: Bool { current.eventDetails }')
    expect(store).not.toContain('|| Self.devEventDetailsOverride')
  })
})
