import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join, relative } from 'path'
import { describe, expect, it } from 'vitest'

const dir = 'ios-native/Vamoverse'

const swiftFiles = (root: string): string[] =>
  readdirSync(root, { withFileTypes: true })
    .flatMap((entry) => (entry.isDirectory() ? swiftFiles(join(root, entry.name)) : entry.name.endsWith('.swift') ? [join(root, entry.name)] : []))
    .sort()

const offenders = (text: string) => {
  const found: number[] = []
  for (const match of text.matchAll(/\bNavigationLink\b/g)) {
    const after = text.slice(match.index! + match[0].length)
    if (!/^\(value:/.test(after)) found.push(text.slice(0, match.index).split('\n').length)
  }
  return found
}

const scan = (root: string) => swiftFiles(root).flatMap((file) => offenders(readFileSync(file, 'utf8')).map((line) => `${relative(root, file)}:${line}`))

describe('Native navigation links', () => {
  it('reads the whole app target, nested folders included', () => {
    const files = swiftFiles(dir).map((file) => relative(dir, file))
    expect(files.length).toBeGreaterThan(50)
    expect(files).toContain('MainTabs.swift')
    expect(files).toContain('Navigator.swift')
  })

  it('bans destination-style NavigationLink (a closure or destination: argument) everywhere in the app target, so every NavigationLink push is a value recorded on the stack path; it does not ban programmatic pushes such as navigationDestination(isPresented:) or navigationDestination(item:)', () => {
    expect(scan(dir)).toEqual([])
  })

  it('recognizes the destination-style forms it forbids and allows value links and programmatic destinations', () => {
    for (const form of ['NavigationLink { Screen() } label: { Text("a") }', 'NavigationLink("a") { Screen() }', 'NavigationLink(destination: Screen()) { Text("a") }', 'NavigationLink(isActive: $on) { Screen() } label: { Text("a") }']) {
      expect(offenders(form), form).toEqual([1])
    }
    expect(offenders('NavigationLink(value: AppLink.help) { Text("a") }')).toEqual([])
    expect(offenders('NavigationLink(value: link, label: { Text("a") })')).toEqual([])
    expect(offenders('.navigationDestination(isPresented: $on) { Screen() }\n.navigationDestination(item: $push) { Screen($0) }')).toEqual([])
  })

  it('finds an offender in a nested folder and in a top-level file, and ignores non-Swift files', () => {
    const root = mkdtempSync(join(tmpdir(), 'vamo-nav-'))
    mkdirSync(join(root, 'Deep', 'Deeper'), { recursive: true })
    writeFileSync(join(root, 'Top.swift'), 'struct A { var body: some View { NavigationLink(value: x) { Text("ok") } } }\n')
    writeFileSync(join(root, 'Deep', 'Deeper', 'Nested.swift'), 'struct B {\n  var body: some View {\n    NavigationLink { C() } label: { Text("bad") }\n  }\n}\n')
    writeFileSync(join(root, 'Deep', 'Notes.txt'), 'NavigationLink { D() } label: { }\n')
    expect(scan(root)).toEqual(['Deep/Deeper/Nested.swift:3'])
    writeFileSync(join(root, 'Top.swift'), 'struct A { var body: some View { NavigationLink("t") { E() } } }\n')
    expect(scan(root)).toEqual(['Deep/Deeper/Nested.swift:3', 'Top.swift:1'])
  })
})
