import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

describe('one tap picks one chip (1490856249112788)', () => {
  it('every FindPill carries its own button style in all chip styles', () => {
    const look = readFileSync('ios-native/Vamoverse/FindLook.swift', 'utf8')
    expect(look).toContain('enum FindChipStyle: Sendable { case sheet, header, who }')
    const start = look.indexOf('struct FindPill: View {')
    const body = look.slice(start, look.indexOf('private struct FindPillFrame', start))
    expect(body).toContain('.buttonStyle(.plain)')
  })

  it('the waiting-row Remove keeps its own style and tap area', () => {
    const crew = readFileSync('ios-native/Vamoverse/CrewScreen.swift', 'utf8')
    const start = crew.indexOf('Button { Task { await askRemove() } } label: {')
    const body = crew.slice(start, crew.indexOf('.accessibilityIdentifier("students.waiting.remove.', start))
    const label = body.slice(0, body.indexOf('.buttonStyle(.plain)'))
    expect(start).toBeGreaterThan(0)
    expect(label).toMatch(/Text\("Remove"\)[^}]*\.frame\(minWidth: 44, minHeight: 44\)\s+\.contentShape\(Rectangle\(\)\)\s+\}/)
    expect(body).toContain('.buttonStyle(.plain)')
  })
})
