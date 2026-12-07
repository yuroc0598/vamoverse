import { readdirSync, readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const dir = 'ios-native/Vamoverse'
const files = readdirSync(dir).filter((name) => name.endsWith('.swift')).sort()

const offenders = (text: string) => {
  const found: number[] = []
  for (const match of text.matchAll(/\bNavigationLink\b/g)) {
    const after = text.slice(match.index! + match[0].length)
    if (!/^\(value:/.test(after)) found.push(text.slice(0, match.index).split('\n').length)
  }
  return found
}

describe('Native navigation links', () => {
  it('reads the whole app target', () => {
    expect(files.length).toBeGreaterThan(50)
    expect(files).toContain('MainTabs.swift')
    expect(files).toContain('Navigator.swift')
  })

  it('uses only value-based NavigationLink in the app target, so every in-app push is recorded on the stack path', () => {
    const bad = files.flatMap((name) => offenders(readFileSync(`${dir}/${name}`, 'utf8')).map((line) => `${name}:${line}`))
    expect(bad).toEqual([])
  })

  it('recognizes the destination-style forms it forbids', () => {
    for (const form of ['NavigationLink { Screen() } label: { Text("a") }', 'NavigationLink("a") { Screen() }', 'NavigationLink(destination: Screen()) { Text("a") }', 'NavigationLink(isActive: $on) { Screen() } label: { Text("a") }']) {
      expect(offenders(form), form).toEqual([1])
    }
    expect(offenders('NavigationLink(value: AppLink.help) { Text("a") }')).toEqual([])
    expect(offenders('NavigationLink(value: link, label: { Text("a") })')).toEqual([])
  })
})
