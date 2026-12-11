import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

// Source pins: 6.6 E1–E4 section content (temp cluster).
const app = (name: string) => readFileSync(`ios-native/Vamoverse/${name}`, 'utf8')
const kit = (name: string) => readFileSync(`ios-native/VamoKit/Sources/VamoKit/${name}`, 'utf8')

describe('event detail sections (6.6 E1-E4)', () => {
  it('renders Plan text or the empty copy', () => {
    const view = app('EventDetailSections.swift')
    expect(view).toContain('struct EventPlanSection: View')
    expect(view).toContain('let plan: String?')
    expect(view).toContain('.accessibilityIdentifier("eventDetails.plan")')
    expect(view).toContain('Text("No plan posted yet.")')
    expect(view).toContain('.accessibilityIdentifier("eventDetails.planEmpty")')
  })

  it('renders announcement rows from GroupDetails records or the empty copy', () => {
    const view = app('EventDetailSections.swift')
    expect(view).toContain('struct EventAnnouncementsSection: View')
    expect(view).toContain('let items: [AnnouncementRecord]')
    expect(view).toContain('RecordAvatar(author: record.author')
    expect(view).toContain('GroupDetailsCopy.announcementLine(')
    expect(view).toContain('Text("No announcements yet.")')
    expect(view).toContain('Button("Announce") { onAnnounce() }')
    expect(view).toContain('.accessibilityIdentifier("eventDetails.announce")')
    expect(view).toContain('.accessibilityIdentifier("eventDetails.announcementsEmpty")')
    expect(view).toContain('.accessibilityIdentifier("eventDetails.announcement.\\(record.id)")')
  })

  it('renders a tolerant photo grid or the empty copy', () => {
    const view = app('EventDetailSections.swift')
    expect(view).toContain('struct EventPhotosSection: View')
    expect(view).toContain('let photos: [EventPhoto]')
    expect(view).toContain('LazyVGrid')
    expect(view).toContain('Text("No shared photos.")')
    expect(view).toContain('.accessibilityIdentifier("eventDetails.photosEmpty")')
    expect(view).toContain('.accessibilityIdentifier("eventDetails.photo.\\(photo.id)")')
    const photo = kit('EventPhoto.swift')
    expect(photo).toContain('public let imageUrl: String?')
    expect(photo).toContain('public let caption: String?')
  })
})
