import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const grid = readFileSync('ios-native/Vamoverse/CalendarDayGrid.swift', 'utf8')
const lesson = readFileSync('ios-native/Vamoverse/LessonDetailScreen.swift', 'utf8')
const agenda = readFileSync('ios-native/Vamoverse/CalendarAgendaViews.swift', 'utf8')

describe('gridWho splits per screen while the pending label keeps its copy (UX-2 #86)', () => {
  it('the day grid keeps the canonical id and the lesson history row carries its own suffix', () => {
    expect(grid).toContain('.accessibilityIdentifier("calendar.gridWho")')
    expect(grid).not.toContain('calendar.gridWho.history')
    expect(lesson).toContain('.accessibilityIdentifier("calendar.gridWho.history")')
  })

  it('the pending label matches the existing Pending copy', () => {
    expect(agenda).toContain('Text("Pending")')
  })
})
