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
    expect(me).toContain('HubLabel(title: "Terms & privacy", symbol: "doc.text")')
    expect(me).toContain('HubLabel(title: "Who can find me", symbol: "eye")')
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

  it('does not change what Sign out does or where Delete account goes', () => {
    expect(me).toContain('session.signOut()')
    expect(me).toContain('row.key == "delete" ? Color.red : Color.primary')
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

  it('still lists Add child in Settings, since a no-child adult has no other Family entry', () => {
    const body = me.slice(me.indexOf('private struct SettingsContent'), me.indexOf('private struct SettingsLink'))
    expect(body).toContain('ForEach(settings.top) { row in MeRow(row: row) }')
  })
})
