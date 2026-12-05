import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const crew = readFileSync('ios-native/Vamoverse/CrewScreen.swift', 'utf8')
const order = readFileSync('ios-native/VamoKit/Sources/VamoKit/StudentOrder.swift', 'utf8')

const detail = readFileSync('ios-native/Vamoverse/StudentScreen.swift', 'utf8')
const models = readFileSync('ios-native/VamoKit/Sources/VamoKit/ProviderCommands.swift', 'utf8')

describe('Native Students and Players source contract', () => {
  it('shows one sorted list through the existing order and the live filter, with the new empty texts', () => {
    expect(crew).toContain('let shown = StudentSearch.filter(data.clients, query: search)')
    expect(crew).toContain('ForEach(StudentOrder.sorted(shown)) { ClientRow(client: $0, timeZone: data.timeZone) }')
    expect(crew).toContain('ClientsListInput(includeArchived: true, booked: true)')
    expect(crew).not.toContain('onSubmit(of: .search)')
    expect(crew).not.toContain('.id(query)')
    expect(crew).toContain('.onChange(of: session.signInGeneration) { _, _ in search = "" }')
    expect(crew).toContain('Text(data.clients.isEmpty ? (isHitterOnly ? "No players yet." : "No students yet.") : "No matches.")')
    expect(crew).not.toContain('Section("Current")')
    expect(crew).not.toContain('Section("Past")')
  })

  it('shows Search as an inline field directly under the header on entry, not a collapsed searchable', () => {
    expect(crew).not.toContain('.searchable(')
    expect(crew).toContain('.safeAreaInset(edge: .top, spacing: 0) { searchField }')
    expect(crew).toContain('Image(systemName: "magnifyingglass")')
    expect(crew).toContain('TextField("Search", text: $search)')
    expect(crew).toContain('.accessibilityLabel(isHitterOnly ? "Search players" : "Search students")')
    expect(crew).toContain('.accessibilityIdentifier("students.search")')
    expect(crew).toContain('.accessibilityLabel("Clear search")')
    expect(crew).toContain('.frame(minHeight: 44)')
  })

  it('draws each roster row as one full-width detail link with the portrait, the name and the next or last lesson fact, and nothing else', () => {
    const row = crew.slice(crew.indexOf('private struct ClientRow'), crew.indexOf('private struct ContactPicker'))
    expect(row).toContain('NavigationLink(value: AppLink.student(id: client.playerId))')
    expect(row).toContain('Avatar(name: client.playerName, photoUrl: client.photoUrl, size: 36)')
    expect(row).toContain('Text(client.playerName).font(.subheadline.weight(.semibold)).lineLimit(1)')
    expect(row).toContain('StudentFact.text(client, timeZone: timeZone)')
    expect(row).toContain('.accessibilityIdentifier("student.\\(client.playerName)")')
    expect(row).toContain('.frame(minHeight: 44)')
    for (const gone of ['owedCents', 'notPaid', 'Message', 'message', 'Private notes', 'clientsUpdate', 'messagesStart', 'KeypadField', 'whoText', 'upcomingText']) expect(row).not.toContain(gone)
  })

  it('uses the same search rule as the Web list: name, contact name or username prefix, with a leading @ meaning username only', () => {
    expect(order).toContain('if text.hasPrefix("@") { return username.hasPrefix(bare) }')
    expect(order).toContain('client.playerName.lowercased().contains(bare) || client.contactName.lowercased().contains(bare) || username.hasPrefix(bare)')
    const list = readFileSync('src/app/(app)/students/student-list.tsx', 'utf8')
    expect(list).toContain('p.searchUsername.toLowerCase().startsWith(bare)')
    expect(list).toContain('p.name.toLowerCase().includes(bare) || p.contactName.toLowerCase().includes(bare) || p.searchUsername.toLowerCase().startsWith(bare)')
  })

  it('takes the photo only from the authorized client read and invents no date for the fact line', () => {
    expect(crew).not.toMatch(/photoUrl:\s*(client\.playerName|"[^"]*")/)
    expect(order).toContain('guard case .at(let when) = client.nextSession else { return nil }')
    expect(order).toContain('"Next: \\(VamoFormat.weekdayTime(when, timeZone: timeZone))"')
    expect(order).toContain('"Last lesson: \\(VamoFormat.monthDay(date, timeZone: timeZone))"')
  })
})

describe('Native student detail source contract', () => {
  it('decodes the authorized last-attended time the server already sends, and shows its provider-local date through the same fact formatter', () => {
    expect(models).toContain('public let lastSessionAt: Date?')
    expect(detail).toContain('try await api.run(.providerSettings)')
    expect(detail).toContain('Text(StudentFact.last(last, timeZone: data.timeZone)).accessibilityIdentifier("student.lastLesson")')
    expect(detail).toContain('if let last = student.lastSessionAt {')
    expect(detail).not.toMatch(/lastSessionAt[^\n]*(paid|amount|payment)/i)
  })

  it('says No upcoming lessons for an empty upcoming list, never that nothing was booked', () => {
    expect(detail).toContain('Text(StudentFact.noUpcoming)')
    expect(detail).not.toContain('No lessons booked.')
    expect(order).toContain('public static let noUpcoming = "No upcoming lessons."')
  })

  it('keeps the existing upcoming list, Message, payments and camps, and moves the private notes editor here from the roster row with the same command', () => {
    for (const kept of ['student.message', 'student.header', 'student.comingUp', 'AppLink.manageSession(id: sessionId)', 'AppLink.manageEvent(id: camp.eventId, tab: "signups")']) expect(detail).toContain(kept)
    expect(detail).toContain('Section { StudentNotesEditor(playerId: student.playerId, notes: student.notes, reload: reload) }')
    expect(detail).toContain('ClientNotesInput(playerId: playerId, notes: draft.isEmpty ? nil : draft)')
    expect(detail).toContain('try await session.api.run(.clientsUpdate')
    expect(detail).toContain('.accessibilityIdentifier("student.notes")')
  })
})
