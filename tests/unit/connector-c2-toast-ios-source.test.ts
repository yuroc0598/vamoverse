import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const me = readFileSync('ios-native/Vamoverse/MeScreen.swift', 'utf8')
const screens = readFileSync('ios-native/Vamoverse/ConnectorScreens.swift', 'utf8')

describe('Connector C2 row and first-connect toast', () => {
  it('appends the Connect AI agents row last in General, ungated in both configs', () => {
    const rows = me.slice(me.indexOf('private var generalRows'), me.indexOf('private var coachingRows'))
    expect(rows).not.toContain('#if VAMO_FIXTURE_CLOCK')
    expect(rows).toContain('rows.append(AnyView(SvgSettingsRow(link: .aiConnect, title: ConnectorCopy.settingsRow, strokes: SettingsIconArt.sparkles, identifier: "settings.connectAgents")))')
  })

  it('toasts a first-ever connect but never on the initial page load', () => {
    expect(screens).toContain('let first = !loaded')
    expect(screens).toContain('for grant in grants where capabilities.enabled(.connector) && !first && !before.contains(grant.clientId) {')
    expect(screens).not.toContain('!before.isEmpty')
  })

  it('shows the server disconnect notice when present, toast only as fallback', () => {
    expect(screens).toContain('if result.notice == nil {')
    expect(screens).toContain('toasts.success(agent.map(ConnectorCopy.disconnectedToast) ?? "\\(displayName) disconnected")')
    expect(screens).toContain('changed(result.notice)')
    expect(screens).toContain('dismiss()')
    expect(screens).not.toContain('revoked.revoked else { return }')
  })
})
