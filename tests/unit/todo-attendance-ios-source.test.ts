import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const todo = readFileSync('ios-native/Vamoverse/TodoAttendanceScreen.swift', 'utf8')

describe('iOS todo attendance footer (14): two equal halves with an 8pt gap', () => {
  it('the footer is a spacing-8 row with no GeometryReader fixed halves', () => {
    expect(todo).toContain('HStack(spacing: 8) {')
    expect(todo).not.toContain('geo.size.width')
    expect(todo).toContain('accessibilityIdentifier("todo.attendance.save")')
    expect(todo).toContain('accessibilityIdentifier("todo.attendance.everyone")')
  })

  it('both buttons stretch their labels to fill equal halves', () => {
    expect(todo).toContain('Text(TodoAttendanceCopy.save).padding(.horizontal, 8).padding(.vertical, 2)')
    expect(todo).toContain('Text(action.label).padding(.horizontal, 8).padding(.vertical, 2)')
    expect(todo.match(/\.frame\(maxWidth: \.infinity\)/g)?.length ?? 0).toBeGreaterThanOrEqual(2)
    expect(todo).toContain('.frame(minHeight: 48)')
  })

  it('the style paints the full 48pt height (its own minHeight, not the default 44)', () => {
    expect(todo).toContain('EPButtonStyle(role: .primary, minHeight: 48)')
    expect(todo).toContain('EPButtonStyle(role: .secondary, minHeight: 48)')
  })
})
