import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

// Source pins: every connector surface reads the central guard
// (CapabilitiesStore.enabled(.connector), default false), so off, fail and
// unset all render the exact 6.5 UI. Off/fail/unset funnel into `current` in
// 9c33b47b's guard bank; these pins assert the guard call at each site.
const kit = (name: string) => readFileSync(`ios-native/VamoKit/Sources/VamoKit/${name}`, 'utf8')
const app = (name: string) => readFileSync(`ios-native/Vamoverse/${name}`, 'utf8')
const inbox = app('InboxScreens.swift')
const screens = app('ConnectorScreens.swift')
const nav = app('Navigator.swift')
const me = app('MeScreen.swift')

describe('connector fail-closed guard per entry point', () => {
  it('hides the sent-via label unless the guard passes', () => {
    expect(inbox).toContain('@Environment(CapabilitiesStore.self) private var capabilities')
    expect(inbox).toContain('if message.mine, capabilities.enabled(.connector), let via = message.sentViaAgent')
  })

  it('routes deep links to the page only when the guard passes', () => {
    expect(nav).toContain('if capabilities.enabled(.connector) {')
    expect(nav).toContain('case .aiConnect:')
    expect(nav).toContain('ContentUnavailableView(ConnectorCopy.pageTitle, systemImage: "lock")')
  })

  it('shows the Settings row only when the guard passes', () => {
    expect(me).toContain('if capabilities.enabled(.connector) {')
    expect(me).toContain('identifier: "settings.connectAgents"')
  })

  it('lists the chat plus item only when the guard passes', () => {
    expect(inbox).toContain('ChatPlusItem.items(connector: capabilities.enabled(.connector))')
  })

  it('never allows without the guard', () => {
    expect(screens).toContain('guard capabilities.enabled(.connector) else {')
    expect(screens).toContain('.connectAllow, ConnectAllowInput(clientKey: key, scopes: scopes)')
  })

  it('never changes level or disconnects without the guard', () => {
    expect(screens).toContain('private func pick(_ next: ConnectorAccess) async {')
    expect(screens).toContain('private func revoke() async {')
    expect(screens.match(/guard capabilities\.enabled\(\.connector\) else \{/g)?.length).toBeGreaterThanOrEqual(3)
  })

  it('toasts a new connection only when the guard passes', () => {
    expect(screens).toContain('for grant in grants where capabilities.enabled(.connector) && !first')
  })

  it('exposes no deep-link route to Allow, Steps or Manage', () => {
    expect(nav).not.toContain('ConnectorAllowView')
    expect(nav).not.toContain('ConnectorStepsView')
    expect(nav).not.toContain('ConnectorManageView')
    const links = kit('AppLink.swift')
    expect(links).not.toContain('Allow')
  })
})
