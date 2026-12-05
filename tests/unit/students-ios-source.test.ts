import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const crew = readFileSync('ios-native/Vamoverse/CrewScreen.swift', 'utf8')
const order = readFileSync('ios-native/VamoKit/Sources/VamoKit/StudentOrder.swift', 'utf8')

describe('Native Students and Players source contract', () => {
  it('shows one sorted list through the existing order, with the Search placeholder and the new empty texts', () => {
    expect(crew).toContain('ForEach(StudentOrder.sorted(data.clients))')
    expect(crew).toContain('.searchable(text: $search, prompt: "Search")')
    expect(crew).toContain('isHitterOnly ? "No players yet." : "No students yet."')
    expect(crew).toContain('"No matches."')
    expect(crew).not.toContain('Section("Current")')
    expect(crew).not.toContain('Section("Past")')
  })

  it('draws the row as a small round portrait, the name and the next or last lesson fact, and keeps the identifier and the detail link', () => {
    expect(crew).toContain('Avatar(name: client.playerName, photoUrl: client.photoUrl, size: 36)')
    expect(crew).toContain('StudentFact.text(client, timeZone: timeZone)')
    expect(crew).toContain('NavigationLink(value: AppLink.student(id: client.playerId))')
    expect(crew).toContain('.accessibilityIdentifier("student.\\(client.playerName)")')
  })

  it('takes the photo only from the authorized client read and invents no date for the fact line', () => {
    expect(crew).not.toMatch(/photoUrl:\s*(client\.playerName|"[^"]*")/)
    expect(order).toContain('guard case .at(let when) = client.nextSession else { return nil }')
    expect(order).toContain('"Next: \\(VamoFormat.weekdayTime(when, timeZone: timeZone))"')
    expect(order).toContain('client.lastSessionAt.map { "Last lesson: \\(VamoFormat.monthDay($0, timeZone: timeZone))" }')
  })
})
