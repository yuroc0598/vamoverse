import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const me = readFileSync('ios-native/Vamoverse/MeScreen.swift', 'utf8')
const shared = readFileSync('ios-native/Config/Shared.xcconfig', 'utf8')

describe('Settings footer exact build string (build 85)', () => {
  it('renders exactly "Vamoverse build <number>" with no version, commit, or stamp suffix', () => {
    expect(me).toContain('return "Vamoverse build \\(buildNumber)"')
    expect(me).not.toContain('CFBundleShortVersionString')
    expect(me).not.toContain('VamoCommit')
    expect(me).not.toContain('(build \\(buildNumber))')
  })

  it('ships build number 85 so the footer reads exactly "Vamoverse build 85"', () => {
    expect(shared).toContain('CURRENT_PROJECT_VERSION = 85')
  })
})
