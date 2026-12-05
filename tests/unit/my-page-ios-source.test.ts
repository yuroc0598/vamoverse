import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ME_COPY } from '@/lib/format'

const screen = readFileSync('ios-native/Vamoverse/MyPageScreen.swift', 'utf8')
const me = readFileSync('ios-native/Vamoverse/MeScreen.swift', 'utf8')
const kit = readFileSync('ios-native/VamoKit/Sources/VamoKit/MyPage.swift', 'utf8')

describe('Native player My page source contract', () => {
  it('opens My page from a non-provider Me header, while the provider header still opens the public page and the QR stays separate', () => {
    expect(me).toContain('NavigationLink { MyPageScreen(store: store) } label: { nameBlock }')
    expect(me).toContain('.accessibilityHint("Open My page")')
    expect(me).toContain('NavigationLink(value: AppLink.provider(slug: slug)) { nameBlock }')
    expect(me).toContain('.accessibilityHint("Open my public page")')
    expect(me).toContain('Button { showingShare = true } label: { qrGlyph }')
    expect(me).toContain('Button { showingAdultQR = true } label: { qrGlyph }')
    expect(me).not.toContain('editingName')
  })

  it('shows only the viewer’s own cached self data for the current viewer, with no target id, contacts, children, QR or provider controls', () => {
    expect(screen).toContain('if let data = store.visible(for: meScope(session)) {')
    expect(screen).toContain('MePortrait(name: data.details.displayName, photoUrl: data.details.photoUrl)')
    expect(screen).toContain('Text("@\\(data.details.username)")')
    expect(screen).toContain('MyPage.ownRating(MeLayout(data.page).profile?.detail)')
    expect(screen).not.toMatch(/playerId|userId|\.familyList|\.clientsGet|AppLink\.player|AppLink\.provider|AdultQR|MeShareScreen|photoUrl: "|PhotoButton/)
  })

  it('edits through the existing Profile screen, and starts coaching only through the existing setup form', () => {
    expect(screen).toContain('NavigationLink(value: AppLink.account) { HubLabel(title: "Edit", symbol: "square.and.pencil") }')
    expect(screen).toContain('NavigationLink(value: AppLink.business(welcome: true)) { HubLabel(title: "Start coaching", symbol: "paperplane") }')
    expect(screen).not.toMatch(/providerSetup|\.run\(\.provider|\.accountPatch|BusinessScreen\(/)
    expect(screen).toContain('.accessibilityIdentifier("mypage.edit")')
    expect(screen).toContain('.accessibilityIdentifier("mypage.startCoaching")')
  })

  it('reveals Start coaching only from a fresh successful self read bound to the current viewer, reset on every return and ignored when cancelled or superseded', () => {
    expect(screen).toContain('if scope != nil, eligibleFor == scope {')
    expect(screen).toContain('.onAppear {\n            eligibleFor = nil\n            visits += 1\n        }')
    expect(screen).toContain('.task(id: Check(scope: meScope(session), visit: visits)) { await confirm() }')
    expect(screen).toContain('let page = try? await session.api.run(.meGet)')
    expect(screen).toContain('guard !Task.isCancelled, scope == meScope(session) else { return }')
    expect(screen).toContain('MyPage.startCoachingEligible(isProvider: account.isProvider, adultConfirmed: account.adultConfirmed, page: page) ? scope : nil')
    const confirm = screen.slice(screen.indexOf('private func confirm()'))
    expect(confirm).not.toMatch(/store\.visible|data\.|held/)
  })

  it('defines the zero-child signal as the first-child row of a successful read and the rating prompt as the server’s copy', () => {
    expect(kit).toContain('page.groups.first { $0.key == "settings" }?.rows.contains { $0.key == "addChild" } == true')
    expect(kit).toContain('!isProvider && adultConfirmed && hasNoManagedChildren(page)')
    expect(kit).toContain(`public static let addRatingPrompt = "${ME_COPY.addRating}"`)
  })
})
