import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

// Source pins: 278 Delete pack (row + alert + command, buyers keep credits via
// server NO credit mutation) and 285 Settings home-courts find sheet.
const app = (name: string) => readFileSync(`ios-native/Vamoverse/${name}`, 'utf8')
const kit = (name: string) => readFileSync(`ios-native/VamoKit/Sources/VamoKit/${name}`, 'utf8')

describe('delete pack (278)', () => {
  it('row + alert use the approved copy, no sold-pack refusal', () => {
    const screen = app('PacksScreens.swift')
    expect(screen).toContain('Text(PackText.deleteAction)')
    expect(screen).toContain('accessibilityIdentifier("packs.delete")')
    expect(screen).toContain('PackText.deleteTitle')
    expect(screen).toContain('PackText.deleteBody')
    expect(screen).not.toContain('Hide it instead')
    const text = kit('PackEditor.swift')
    expect(text).toContain('deleteTitle = "Delete pack?"')
    expect(text).toContain('Existing buyers keep their credits. This pack will no longer be available to buy.')
  })
  it('delete calls packages.delete with the draft id and dismisses', () => {
    const screen = app('PacksScreens.swift')
    expect(screen).toContain('.removePackage, PackageIdInput(packageId: draft.id)')
    expect(screen).toContain('PackText.deletedToast')
    expect(kit('ProviderCommands.swift')).toContain('removePackage: Self { .init(.removePackage) }')
  })
  it('client mutates no credits (server rule: purchases untouched)', () => {
    const screen = app('PacksScreens.swift')
    expect(screen).not.toMatch(/credits\s*(=[^=]|[-+]=)/)
  })
})

describe('settings home-courts find sheet (285)', () => {
  it('add uses the inline courts form and reloads on save', () => {
    const settings = app('SettingsScreens.swift')
    expect(settings).toContain('FormField("Add a court"')
    expect(settings).toContain('identifier: "courts.name"')
    expect(settings).toContain('Button("Add court", action: add)')
    expect(settings).toContain('await reload()')
    expect(settings).not.toContain('FindCourtSheet(scope: "settings"')
  })
})
