import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ME_COPY } from '@/lib/format'

const screen = readFileSync('ios-native/Vamoverse/MyPageScreen.swift', 'utf8')
const me = readFileSync('ios-native/Vamoverse/MeScreen.swift', 'utf8')
const kit = readFileSync('ios-native/VamoKit/Sources/VamoKit/MyPage.swift', 'utf8')

describe('Native player My page source contract', () => {
  it('opens My page from a non-provider Me header, branching on provider status before any provider slug, while the provider header and fallback and the QR stay as they were', () => {
    expect(me).toContain('NavigationLink { MyPageScreen(store: store) } label: { nameBlock }')
    expect(me).toContain('.accessibilityHint("Open My page")')
    const branch = me.slice(me.indexOf('private var header: some View'))
    expect(branch.indexOf('if !account.isProvider {')).toBeGreaterThan(-1)
    expect(branch.indexOf('if !account.isProvider {')).toBeLessThan(branch.indexOf('} else if let link = providerPublicLink {'))
    expect(branch.indexOf('} else if let link = providerPublicLink {')).toBeLessThan(branch.indexOf('Button { editingName = true } label: { nameBlock }'))
    expect(me).toContain('NavigationLink(value: link) { nameBlock }')
    expect(me).toContain('case .myPublicPage: return .myPublicPage')
    expect(me).toContain('case .provider(let slug, _): return .provider(slug: slug)')
    expect(me).toContain('guard account.isProvider,')
    expect(me).toContain('.accessibilityHint("Open my public page")')
    expect(me).toContain('.accessibilityHint("Edit name and username")')
    expect(me).toContain('.sheet(isPresented: $editingName) {')
    expect(me).toContain('Button { showingShare = true } label: { qrGlyph }')
    expect(me).toContain('Button { showingAdultQR = true } label: { qrGlyph }')
  })

  it('shows only the viewer’s own cached self data for the current viewer, with no target id, contacts, children, QR or provider controls', () => {
    expect(screen).toContain('if let data = store.visible(for: meScope(session)) {')
    expect(screen).toContain('MePortrait(name: data.details.displayName, photoUrl: data.details.photoUrl)')
    expect(screen).toContain('Text("@\\(data.details.username)")')
    expect(screen).toContain('MyPage.ownRating(MeLayout(data.page).profile?.detail)')
    expect(screen.replaceAll('userId: account.userId', '')).not.toMatch(/playerId|userId|\.familyList|\.clientsGet|AppLink\.player|AppLink\.provider|AdultQR|MeShareScreen|photoUrl: "|PhotoButton/)
  })

  it('edits through the existing Profile screen, and starts coaching only through the existing setup form', () => {
    expect(screen).toContain('NavigationLink(value: AppLink.account) { HubLabel(title: "Edit", symbol: "square.and.pencil") }')
    expect(screen).toContain('Button { openSetup(key) } label: {')
    expect(screen).toContain('HubLabel(title: "Start coaching", symbol: "paperplane", neutralTitle: true)')
    expect(screen).toContain('.navigationDestination(item: $openingSetup) { intended in')
    expect(screen).toContain('if intended == currentKey, confirmed == intended, let account = session.account {\n                BusinessScreen(account: account, welcome: true)\n            } else {\n                Color.clear.onAppear { if openingSetup == intended { openingSetup = nil } }')
    expect(screen).not.toContain('.navigationDestination(isPresented: $openingSetup)')
    expect(screen).not.toMatch(/providerSetup|\.run\(\.provider|\.accountPatch/)
    expect(screen.match(/BusinessScreen\(/g)).toHaveLength(1)
    expect(screen).toContain('.accessibilityIdentifier("mypage.edit")')
    expect(screen).toContain('.accessibilityIdentifier("mypage.startCoaching")')
  })

  it('reveals Start coaching only for the current confirmed viewer, visit, account status and data version, and hides it the moment any of them changes', () => {
    expect(screen).toContain('StartCoachingGate.key(userId: account.userId, generation: session.signInGeneration, confirmedGeneration: session.confirmedGeneration,')
    expect(screen).toContain('adultConfirmed: account.adultConfirmed, isProvider: account.isProvider, visit: visit, dataVersion: session.dataVersion)')
    expect(screen).toContain('if let key = currentKey, confirmed == key {')
    expect(screen).toContain('.onAppear {\n            confirmed = nil\n            visits += 1\n        }')
    expect(screen).toContain('let key = currentKey\n        return Group {')
    expect(screen).toContain('.task(id: key) { await confirm(key) }')
    expect(screen).toContain('if let data = store.visible(for: meScope(session)) {')
  })

  it('accepts a fresh successful self read only for the key captured before dispatch and still current after the await, and requires a new success after any change', () => {
    const confirm = screen.slice(screen.indexOf('private func confirm('))
    expect(confirm).toContain('guard !Task.isCancelled, key == currentKey else { return }\n        confirmed = nil\n        guard let key else { return }')
    expect(confirm).toContain('let data = try? await store.load(session)')
    expect(confirm).toContain('guard !Task.isCancelled, StartCoachingGate.accepts(started: key, current: currentKey, page: data?.page) else { return }')
    expect(confirm).toContain('confirmed = key')
    expect(screen.match(/\.meGet|store\.load\(|store\.refresh\(/g)).toEqual(['store.load('])
    expect(confirm).not.toMatch(/store\.visible|held|session\.account/)
  })

  it('rechecks the key and the confirmation in the tap handler before opening the setup form, and clears the grant when they no longer hold', () => {
    const open = screen.slice(screen.indexOf('private func openSetup('), screen.indexOf('private func confirm('))
    expect(open).toContain('guard key == currentKey, confirmed == key else {\n            confirmed = nil\n            return\n        }\n        openingSetup = key')
  })

  it('defines the zero-child signal as the first-child row of a successful read and the rating prompt as the server’s copy', () => {
    expect(kit).toContain('page.groups.first { $0.key == "settings" }?.rows.contains { $0.key == "addChild" } == true')
    expect(kit).toContain('!isProvider && adultConfirmed && hasNoManagedChildren(page)')
    expect(kit).toContain('guard let started, started == current else { return false }')
    expect(kit).toContain('guard let userId, confirmedGeneration == generation, onboarded, (next ?? "done") == "done", !choosingPassword,')
    expect(kit).toContain(`public static let addRatingPrompt = "${ME_COPY.addRating}"`)
  })
})
