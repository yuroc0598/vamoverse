import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const read = (path: string) => readFileSync(`ios-native/${path}`, 'utf8')
const inbox = read('Vamoverse/InboxScreens.swift')
const look = read('Vamoverse/ChatLook.swift')
const models = read('VamoKit/Sources/VamoKit/PlayerModels.swift')
const list = read('VamoKit/Sources/VamoKit/ChatList.swift')
const dates = read('VamoKit/Sources/VamoKit/ChatEventDates.swift')

describe('Native Chat-list event dates source contract', () => {
  it('adds the optional civil eventDates to the thread DTO additively and keeps it through local copies', () => {
    expect(models).toContain('public struct ThreadEventDates: Decodable, Sendable, Equatable {\n    public let startDate: String\n    public let endDate: String')
    expect(models).toContain('public let eventDates: ThreadEventDates?')
    expect(models).toContain('photoTiles: [ThreadPhotoTile] = [],\n                eventDates: ThreadEventDates? = nil) {')
    expect(models).toContain('eventDates: try? c.decodeIfPresent(ThreadEventDates.self, forKey: .eventDates))')
    expect(models).toContain('case id, kind, title, username, photoUrl, subtitle, providerId, mode, muted, past, lastMessageAt, lastMessage, lastMessageMine, photoTiles, unread, swipeLeft, eventDates')
    expect(list).toContain('lastMessageMine: lastMessageMine, photoTiles: photoTiles, eventDates: eventDates)')
    expect(models.match(/self\.init\(id: try c\.decode\(String\.self, forKey: \.id\), kind: try c\.decode\(String\.self, forKey: \.kind\), title: try c\.decode\(String\.self, forKey: \.title\),\n                  username:/g)).toHaveLength(1)
  })

  it('formats the approved examples from civil dates only, with both years across a year, and gives nothing for an impossible span', () => {
    expect(dates).toContain('if a == b { return "\\(short[a.month - 1]) \\(a.day)" }')
    expect(dates).toContain('if a.year != b.year { return "\\(short[a.month - 1]) \\(a.day), \\(a.year)–\\(short[b.month - 1]) \\(b.day), \\(b.year)" }')
    expect(dates).toContain('if a.month == b.month { return "\\(short[a.month - 1]) \\(a.day)–\\(b.day)" }')
    expect(dates).toContain('return "\\(short[a.month - 1]) \\(a.day)–\\(short[b.month - 1]) \\(b.day)"')
    expect(dates).toContain('(a.year, a.month, a.day) <= (b.year, b.month, b.day)')
    expect(dates).toContain('guard let a = civil(startDate), let b = civil(endDate)')
    expect(dates).toContain('guard kind == "event", let eventDates else { return nil }')
    for (const banned of ['TimeZone.current', 'Date()', 'DateFormatter', 'Calendar.current']) expect(dates).not.toContain(banned)
  })

  it('shows the dates in the trailing cell of event rows only, keeps the time for everything else and for search results, and wraps instead of clipping', () => {
    expect(inbox).toContain('private func threadRow(_ thread: MessageThread, showsEventDates: Bool = true) -> some View {')
    expect(inbox).toContain('if showsEventDates, let dates = thread.eventDateText { ChatRowEventDates(text: dates, spoken: thread.eventDateSpoken) } else if let at = thread.lastMessageAt { ChatRowTime(at: at) }')
    expect(inbox).toContain('ForEach(result.threads) { threadRow($0, showsEventDates: false) }')
    expect(inbox).toContain('Section { ForEach(sections.live) { threadRow($0) } }')
    expect(inbox).toContain('if thread.muted { Image(systemName: "bell.slash.fill")')
    expect(inbox.match(/eventDateText/g)).toHaveLength(1)
    const view = look.slice(look.indexOf('struct ChatRowEventDates: View {'), look.indexOf('struct ChatRowMetrics'))
    for (const token of ['.multilineTextAlignment(.trailing)', '.fixedSize(horizontal: false, vertical: true)', '.frame(maxWidth: width, alignment: .trailing)', '.layoutPriority(1)', '.accessibilityLabel(spoken ?? text)']) expect(view).toContain(token)
    for (const banned of ['lineLimit', 'truncationMode', 'minimumScaleFactor']) expect(view).not.toContain(banned)
    expect(look).toContain('Text(VamoFormat.chatTime(at, timeZone: defaultTimeZone)).font(.system(size: size))')
    for (const name of ['ChatSearchScreen.swift', 'ChatSearchBand.swift', 'GroupDetailsScreen.swift', 'GroupDetailsEditScreen.swift', 'MeScreen.swift', 'SettingsScreens.swift']) {
      const text = read(`Vamoverse/${name}`)
      expect(text, name).not.toMatch(/eventDates|eventDateText|ChatRowEventDates/)
    }
  })
})
