import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

// Source pins: E3 camp actions, Announce sheet, plan chips (6.6 gap closeout).
const app = (name: string) => readFileSync(`ios-native/Vamoverse/${name}`, 'utf8')

describe('event camp actions + announce + plan chips', () => {
  it('renders Camp details and side-by-side Cancel / Cancel day', () => {
    const view = app('EventCampActions.swift')
    expect(view).toContain('struct EventCampActions: View')
    expect(view).toContain('Text("Camp details")')
    expect(view).toContain('.accessibilityIdentifier("eventDetails.campDetails")')
    expect(view).toContain('Text("Cancel day")')
    expect(view).toContain('navigator.open(.cancelDay(date: dayDate), isProvider: true)')
    expect(view).toContain('.accessibilityIdentifier("eventDetails.cancelDay")')
    expect(view).toContain('Text("Cancel")')
    expect(view).toContain('.accessibilityIdentifier("eventDetails.cancel")')
  })

  it('posts announcements through the existing announce flow', () => {
    const view = app('EventCampActions.swift')
    expect(view).toContain('struct EventAnnounceSheet: View')
    expect(view).toContain('session.api.run(.messagesAnnounce, AnnounceInput(threadId: threadId, body: body))')
    expect(view).toContain('GroupRecords.announceBody(draft)')
    expect(view).toContain('toasts.success(GroupAnnounceCopy.success)')
    expect(view).toContain('.accessibilityIdentifier("eventDetails.announceSend")')
  })

  it('renders skill chips from the day-plan list with the note under', () => {
    const view = app('EventCampActions.swift')
    expect(view).toContain('struct EventPlanChips: View')
    expect(view).toContain('ForEach(LessonDetail.skills, id: \\.self)')
    expect(view).toContain('LessonDetail.skillLabel(skill)')
    expect(view).toContain('let focus: SessionFocus?')
    expect(view).toContain('await onToggle(LessonDetail.toggled(skill, in: selected))')
    expect(view).toContain('.accessibilityIdentifier("eventDetails.planSkill.\\(skill)")')
    expect(view).toContain('.accessibilityIdentifier("eventDetails.planNote")')
  })
})
