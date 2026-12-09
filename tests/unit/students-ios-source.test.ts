import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const crew = readFileSync('ios-native/Vamoverse/CrewScreen.swift', 'utf8')
const detail = readFileSync('ios-native/Vamoverse/StudentScreen.swift', 'utf8')
const models = readFileSync('ios-native/VamoKit/Sources/VamoKit/ProviderCommands.swift', 'utf8')

describe('Native Students and Players source contract', () => {
  it('shows family-grouped sections through the existing order and the live filter, with the new empty texts', () => {
    expect(crew).toContain('let groups = StudentFamilies.shown(data.clients, filter: filter, groupId: groupId, query: search)')
    expect(crew).toContain('StudentFamilies.groupChips(data.clients)')
    expect(crew).toContain('students.more')
    expect(crew).toContain('let shown = groups.flatMap(\\.clients)')
    expect(crew).toContain('ForEach(group.clients) { client in ClientRow(client: client, timeZone: data.timeZone, selecting: selecting, chosen: selected.contains(client.playerId)) { toggle(client.playerId) } }')
    expect(crew).toContain('ClientsListInput(includeArchived: true, booked: true)')
    expect(crew).not.toContain('onSubmit(of: .search)')
    expect(crew).not.toContain('.id(query)')
    expect(crew).toContain('.onChange(of: session.signInGeneration) { _, _ in search = "" }')
    expect(crew).toContain('Text(data.clients.isEmpty ? (isHitterOnly ? "No players yet." : "No students yet.") : "No one matches.")')
    expect(crew).not.toContain('Section("Current")')
    expect(crew).not.toContain('Section("Past")')
    expect(crew).toContain('NavigationLink(value: AppLink.invite)')
    expect(crew).toContain('.accessibilityIdentifier("students.invite")')
  })

  it('shows Search as an inline field directly under the header on entry, not a collapsed searchable', () => {
    expect(crew).not.toContain('.searchable(')
    expect(crew).toContain('.safeAreaInset(edge: .top, spacing: 0) { searchField }')
    expect(crew).toContain('Image(systemName: "magnifyingglass")')
    expect(crew).toContain('TextField(isHitterOnly ? "Search players or parents" : "Search students or parents", text: $search')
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
    const list = readFileSync('src/app/(app)/students/student-list.tsx', 'utf8')
    expect(list).toContain('p.searchUsername.toLowerCase().startsWith(bare)')
    expect(list).toContain('p.name.toLowerCase().includes(bare) || p.contactName.toLowerCase().includes(bare) || p.searchUsername.toLowerCase().startsWith(bare)')
  })

  it('takes the photo only from the authorized client read', () => {
    expect(crew).not.toMatch(/photoUrl:\s*(client\.playerName|"[^"]*")/)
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
  })

  it('keeps the existing upcoming list, Message, payments and camps, and moves the private notes editor here from the roster row with the same command', () => {
    for (const kept of ['student.message', 'student.header', 'student.comingUp', 'AppLink.manageSession(id: sessionId)', 'AppLink.manageEvent(id: camp.eventId, tab: "signups")']) expect(detail).toContain(kept)
    expect(detail).toContain('Section { StudentNotesEditor(playerId: student.playerId, notes: student.notes, reload: reload) }')
    expect(detail).toContain('ClientNotesInput(playerId: playerId, notes: draft.isEmpty ? nil : draft)')
    expect(detail).toContain('try await session.api.run(.clientsUpdate')
    expect(detail).toContain('.accessibilityIdentifier("student.notes")')
  })
})
