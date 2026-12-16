import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const kit = (name: string) => readFileSync(`ios-native/VamoKit/Sources/VamoKit/${name}`, 'utf8')
const read = (name: string) => readFileSync(`ios-native/Vamoverse/${name}`, 'utf8')
const inbox = read('InboxScreens.swift')
const nav = read('Navigator.swift')
const screens = read('ConnectorScreens.swift')

describe('Connector v4 client C1–C18', () => {
  it('adds the Chat + menu entry last, flag-gated', () => {
    expect(kit('ChatList.swift')).toContain('case connectAgent')
    expect(kit('ChatList.swift')).toContain('case .connectAgent: ConnectorCopy.plusItem')
    expect(inbox).toContain('case .connectAgent: showConnectors = true')
  })

  it('routes the Settings row and both entries to one page', () => {
    expect(kit('AppLink.swift')).toContain('case aiConnect')
    expect(kit('AppLink.swift')).toContain('case "connectAgents": return .aiConnect')
    expect(nav).toContain('case .aiConnect:')
    expect(nav).toContain('if capabilities.enabled(.connector) {')
    expect(nav).toContain('ContentUnavailableView(ConnectorCopy.pageTitle, systemImage: "lock")')
    expect(nav).toContain('if capabilities.enabled(.connector) {')
    expect(nav).toContain('ConnectorPage()')
  })

  it('lists connected agents with level tags and hides them from Add an agent', () => {
    expect(screens).toContain('ConnectorCopy.manage')
    expect(screens).toContain('grant.access.name')
    expect(screens).toContain('ConnectorAgent.allCases.filter')
  })

  it('shows the native Allow screen with level choice and server allow call', () => {
    expect(screens).toContain('ConnectorAllowView')
    expect(screens).toContain('agent.map(ConnectorCopy.allowTitle)')
    expect(screens).toContain('Connecting as \\(accountName) · \\(role.title)')
    expect(screens).toContain('.connectAllow, ConnectAllowInput(clientKey: key, scopes: scopes)')
    expect(screens).toContain('.navigationDestination(isPresented: $showingAllow)')
    expect(screens).toContain('if next == .readWrite, error.reason == "needs_consent" { widening = true }')
    expect(screens).toContain('.navigationDestination(isPresented: $widening)')
  })

  it('shows provider steps with the server address box, hidden when absent, never hardcoded', () => {
    expect(screens).toContain('agent.steps')
    expect(screens).toContain('private var address: String? { entry?.mcpUrl }')
    expect(screens).toContain('if let address {')
    expect(screens).toContain('UIPasteboard.general.string = address')
    expect(screens).toContain('toasts.success(ConnectorCopy.addressCopied)')
    expect(screens).not.toContain('?? ConnectorCopy.address')
    expect(screens).not.toContain('mcpUrl: ConnectorCopy.address')
    expect(screens).not.toContain('mcp.vamoverse.app')
    expect(kit('ConnectorCopy.swift')).not.toContain('mcp.vamoverse.app')
  })

  it('manages levels and disconnect with toasts', () => {
    expect(screens).toContain('.connectUpdateScopes, ConnectorScopesInput(clientId: grant.clientId, scopes: scopes)')
    expect(screens).toContain('.connectRevoke, ConnectorRevokeInput(clientId: grant.clientId)')
    expect(screens).toContain('disconnectedToast')
  })

  it('shows the revoke notice and names externally cut grants (77-4)', () => {
    expect(screens).toContain('changed(result.notice)')
    expect(screens).toContain('.accessibilityIdentifier("connect.disconnectNotice")')
    expect(screens).toContain('.accessibilityIdentifier("connect.reconnect.\\(notice.clientId)")')
    expect(screens).toContain('ConnectorKnownGrants.save(grants)')
    expect(screens).toContain('ConnectorKnownGrants.forget(grant.clientId)')
    expect(kit('ConnectorModels.swift')).toContain('public let notice: ConnectorNotice?')
    expect(kit('ConnectorCopy.swift')).toContain('public static let reconnect = "Reconnect"')
  })

  it('labels sender-only agent messages after the time', () => {
    expect(inbox).toContain('sentViaLabel(message)')
    expect(inbox).toContain('via.hasPrefix("mcp:")')
    expect(inbox).toContain('Text(ConnectorCopy.viaLabel)')
  })

  it('gives Manage its own agent-name hint and grays unselected level rings', () => {
    expect(kit('ConnectorCopy.swift')).toContain('public static func manageHint(agent name: String) -> String')
    expect(kit('ConnectorCopy.swift')).toContain('everyone else sees a normal message.')
    expect(screens).toContain('ConnectorCopy.manageHint(agent: displayName)')
    expect(screens).toContain('selected ? EP.green : SagePaint.secondaryText')
  })

  it('derives parent from guardianship when provider settings are absent', () => {
    expect(screens).toContain('} else if hasJunior {')
    expect(screens).toContain('role = .parent')
    expect(kit('ConnectorCopy.swift')).toContain('if hasJunior { return .parent }')
  })

  it('re-allows pre-approvals with new scopes while real grants keep updateScopes', () => {
    expect(screens).toContain('if preApproved {')
    expect(screens).toContain('.connectAllow, ConnectAllowInput(clientKey: grant.clientId, scopes: scopes)')
    expect(screens).toContain('preApproved: grant.isPreApproved')
    expect(screens).toContain('.connectUpdateScopes, ConnectorScopesInput(clientId: grant.clientId, scopes: scopes)')
    expect(screens).not.toContain('preApprovals[')
  })

  it('sends connect.allow and inserts the grant with no silent path', () => {
    expect(kit('ConnectorModels.swift')).toContain('public static var connectAllow: Self { .init("connect.allow") }')
    expect(kit('ConnectorModels.swift')).toContain('public let clientKey: String')
    expect(screens).toContain('.connectAllow, ConnectAllowInput(clientKey: key, scopes: scopes)')
    expect(screens).toContain('guard result.preApproved else')
    expect(screens).toContain('allowed(ConnectorGrant(clientId: result.clientId')
    expect(screens).toContain('grants[i] = grant')
    expect(screens).toContain('toasts.success(agent.map(ConnectorCopy.connectedToast)')
    expect(screens).toContain('connectedLine(connected:')
    expect(screens).toContain('· Not used yet')
    expect(screens).toContain("toasts.warn(ConnectorCopy.couldntStart)")
    expect(kit('ConnectorCopy.swift')).toContain('public static let couldntStart = "Couldn\'t start. Try again."')
  })

  it('hides Other under Add once its grant matches, and shows the all-connected line', () => {
    expect(screens).toContain('agent == .other ? !knownAgents.contains(.other) && !grants.contains(where: { match($0).agent == nil })')
    expect(screens).toContain('Text(ConnectorCopy.allConnected)')
    expect(screens).toContain('.accessibilityIdentifier("connect.allConnected")')
  })
})
