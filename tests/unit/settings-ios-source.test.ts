import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const me = readFileSync('ios-native/Vamoverse/MeScreen.swift', 'utf8')
const look = readFileSync('ios-native/Vamoverse/MeLook.swift', 'utf8')

describe('Native Settings source contract', () => {
  it('keeps the Account, General and Help groups in order with their existing identifiers', () => {
    const body = me.slice(me.indexOf('private struct SettingsContent'), me.indexOf('private struct SettingsLink'))
    expect(body.indexOf('Section("Account")')).toBeGreaterThan(-1)
    expect(body.indexOf('Section("Account")')).toBeLessThan(body.indexOf('Section("General")'))
    expect(body.indexOf('Section("General")')).toBeLessThan(body.indexOf('Section("Help")'))
    for (const id of ['me.help', 'me.legal']) expect(body).toContain(`.accessibilityIdentifier("${id}")`)
    expect(body).toContain('HelpScreen()')
    expect(body).toContain('LegalScreen()')
  })

  it('gives Help and Terms & privacy an icon, and leaves the legal and Contact us screens as they were', () => {
    expect(me).toContain('HubLabel(title: "Help & support", symbol: "questionmark.circle")')
    expect(me).toContain('HubLabel(title: "Terms & privacy", symbol: "lock")')
    expect(me).toContain('HubLabel(title: "Who can find me", symbol: "eye", neutralTitle: true)')
    expect(me).toContain('ForEach(MeLayout.legalURLs(base: session.api.baseURL), id: \\.title)')
    expect(me).toContain('ContactUsPlaceholder.title')
    expect(look).toContain('struct HubLabel: View')
  })

  it('shows Sign out and then Delete account as two separate centered rows at the very bottom', () => {
    const body = me.slice(me.indexOf('private struct SettingsContent'), me.indexOf('private struct SettingsLink'))
    const signOut = body.indexOf('MeRow(row: signOut, centered: true)')
    const del = body.indexOf('MeRow(row: delete, centered: true)')
    expect(signOut).toBeGreaterThan(body.indexOf('Section("Help")'))
    expect(del).toBeGreaterThan(signOut)
    expect(body).not.toMatch(/Section \{\s*if let signOut[^}]*if let delete/)
    expect(me).toContain('.accessibilityIdentifier("settings.signOut")')
    expect(me).toContain('.accessibilityIdentifier("me.\\(row.key)")')
  })

  it('does not change what Sign out does or where Delete account goes, and shows Delete account as a centered destructive button without a disclosure chevron', () => {
    expect(me).toContain('session.signOut()')
    const row = me.slice(me.indexOf('private struct MeRow'), me.indexOf('extension FindVisibility'))
    expect(row).toContain('} else if row.key == "delete", let path = row.path {')
    expect(row).toContain('Button(role: .destructive) { navigator.open(AppLink.parse(path), isProvider: session.account?.isProvider ?? false) } label: {')
    expect(row).toContain('Text(row.title).frame(maxWidth: .infinity, minHeight: 44, alignment: .center)')
    expect(row).toContain('.accessibilityIdentifier("me.delete")')
    expect(row).toContain('@Environment(Navigator.self) private var navigator')
    const deleteBranch = row.slice(row.indexOf('row.key == "delete"'), row.indexOf('} else if let path = row.path {'))
    expect(deleteBranch).not.toContain('NavigationLink')
    expect(row).toContain('NavigationLink(value: AppLink.parse(path)) { label.foregroundStyle(Color.primary) }')
  })

  it('hides the current visibility value on the Who can find me row but keeps the chooser, its selected mark and the saved state', () => {
    const row = me.slice(me.indexOf('private struct FindVisibilityRow'))
    expect(row).not.toContain('Text(shown.label)')
    expect(row).toContain('if option == shown { Label(option.label, systemImage: "checkmark") } else { Text(option.label) }')
    expect(row).toContain('ForEach(FindVisibility.allCases, id: \\.self) { option in')
    expect(row).toContain('.accessibilityValue(shown.label)')
    expect(row).toContain('.accessibilityIdentifier("me.findVisibility")')
    expect(row).toContain('.disabled(choice.isSaving)')
  })

  it('leaves Add child out of the Settings list, shows Start coaching as the first General row like Web, and keeps every other server row', () => {
    const body = me.slice(me.indexOf('private struct SettingsContent'), me.indexOf('private struct SettingsLink'))
    expect(body).toContain('private var topRows: [MePage.Row] { settings.top.filter { $0.key != "addChild" && $0.key != "start" } }')
    expect(body).toContain('private var startRow: MePage.Row? { settings.top.first { $0.key == "start" } }')
    expect(body).toContain('if !topRows.isEmpty {')
    expect(body).toContain('ForEach(topRows) { row in MeRow(row: row) }')
    expect(body).not.toContain('ForEach(settings.top)')
    const general = body.slice(body.indexOf('Section("General")'), body.indexOf('Section("Help")'))
    expect(general.indexOf('if let startRow { MeRow(row: startRow, hub: true) }')).toBeGreaterThan(-1)
    expect(general.indexOf('if let startRow')).toBeLessThan(general.indexOf('ForEach(Array(settings.general.enumerated())'))
    expect(body.indexOf('Section("General")')).toBeLessThan(body.indexOf('MeRow(row: signOut, centered: true)'))
    expect(look).toContain('case "start": "paperplane"')
  })

  it('offers Add a child in Settings → Profile only to a confirmed adult whose family has no junior, through the same Family Add destination', () => {
    const settings = readFileSync('ios-native/Vamoverse/SettingsScreens.swift', 'utf8')
    const account = settings.slice(settings.indexOf('struct AccountScreen'), settings.indexOf('private struct SignInDetailsSection'))
    expect(account).toContain('hasChildren: family.contains { $0.isJunior }')
    expect(account).toContain('if account.adultConfirmed && !data.hasChildren {')
    expect(account).toContain('NavigationLink(value: AppLink.parse("/settings/family#add")) { HubLabel(title: "Add a child", symbol: "person.badge.plus") }')
    expect(account).toContain('.accessibilityIdentifier("profile.addChild")')
    expect(account).not.toMatch(/AppLink\.family\([^)]*kid:/)
  })

  it('draws the Who can find me title in the primary colour directly on its text, since a Menu label otherwise takes the accent tint, while the other rows and the icon are unchanged', () => {
    const row = me.slice(me.indexOf('private struct FindVisibilityRow'))
    expect(row).toContain('HubLabel(title: "Who can find me", symbol: "eye", neutralTitle: true)')
    expect(row).not.toContain('HubLabel(title: "Who can find me", symbol: "eye").foregroundStyle(.primary)')
    expect(row).toContain('Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(.tertiary).accessibilityHidden(true)')
    expect(row).not.toContain('chevron.up.chevron.down')
    expect((row.match(/Image\(systemName: "chevron/g) ?? []).length).toBe(1)
    const label = look.slice(look.indexOf('struct HubLabel: View'), look.indexOf('enum HubSymbol'))
    expect(label).toContain('var neutralTitle = false')
    expect(label).toContain('if neutralTitle {\n                Text(title).foregroundStyle(Color.primary)\n            } else {\n                Text(title)\n            }')
    expect(label).toContain('Image(systemName: symbol).foregroundStyle(Color.accentColor).frame(width: 24)')
    const uses = [...me.matchAll(/HubLabel\(([^)]*)\)/g)].map((m) => m[1]).filter((args) => args.includes('neutralTitle'))
    expect(uses).toEqual(['title: "Who can find me", symbol: "eye", neutralTitle: true'])
  })

  it('keeps the Help group, the Sign out then Delete rows and the Account and General order as they were', () => {
    const body = me.slice(me.indexOf('private struct SettingsContent'), me.indexOf('private struct SettingsLink'))
    expect(body).toContain('HubLabel(title: "Help & support", symbol: "questionmark.circle")')
    expect(body).toContain('HubLabel(title: "Terms & privacy", symbol: "lock")')
    expect(body.indexOf('Section("Help")')).toBeLessThan(body.indexOf('MeRow(row: signOut, centered: true)'))
    expect(body.indexOf('MeRow(row: signOut, centered: true)')).toBeLessThan(body.indexOf('MeRow(row: delete, centered: true)'))
    expect(body).toContain('if let startRow { MeRow(row: startRow, hub: true) }')
  })
})
