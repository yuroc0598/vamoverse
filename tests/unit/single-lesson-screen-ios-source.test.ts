import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const screen = readFileSync('ios-native/Vamoverse/SingleLessonScreen.swift', 'utf8')

describe('05/105 single-lesson screen (#28)', () => {
  it('renders every locked field with stable identifiers', () => {
    for (const token of [
      '.navigationTitle("New lesson")',
      '.accessibilityIdentifier("lessonForm.kind")',
      'FormField("For", text: $playerSearch, prompt: "Search a player"',
      'FormBoxedDate(label: "Day", selection: $day, identifier: "lessonForm.day")',
      'FormBoxedDate(label: "Starts", selection: $starts, components: .hourAndMinute, identifier: "lessonForm.starts")',
      '.accessibilityIdentifier("lessonForm.length")',
      'Toggle("Repeat weekly", isOn: $repeatWeekly)',
      'isGroup ? "Price per player" : "Price"',
      'FormBoxedPicker(label: "Level", selection: $levelSystem, identifier: "lessonForm.level")',
      '.accessibilityIdentifier("lessonForm.ages")',
      'FormField("Players", text: $players',
      'FormField("Where", text: $locationName',
      '.accessibilityIdentifier("lessonForm.submit")',
    ]) expect(screen).toContain(token)
  })

  it('creates a one-time offering and opens the session', () => {
    expect(screen).toContain('try await session.api.run(.offeringsCreate, input)')
    expect(screen).toContain('slotsPerDay: 1')
    expect(screen).toContain('input.playerId = !isGroup && !playerId.isEmpty ? playerId : nil')
    expect(screen).toContain('navigator.open(.session(id: sessionId)')
    expect(screen).toContain('start > Business.now()')
    expect(screen).toContain('var initialDate: String? = nil')
    expect(screen).toContain('var initialTime: String? = nil')
    expect(screen).toContain('Zoned.date(initialDate, initialTime, timeZone: timezone)')
    expect(screen).toContain('capacity: isGroup ? (Int(players) ?? 4) : 1')
    expect(screen).toContain('FormBoxedDate(label: "Day", selection: $day, identifier: "lessonForm.day")')
    expect(screen).toContain('FormBoxedDate(label: "Starts", selection: $starts, components: .hourAndMinute, identifier: "lessonForm.starts")')
    expect(screen.match(/boxed: true/g)?.length).toBe(4)
    expect(screen).not.toContain('FormField("From"')
    expect(screen).not.toContain('FormField("To"')
  })
})
