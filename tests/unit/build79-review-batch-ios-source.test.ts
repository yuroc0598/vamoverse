import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const lesson = readFileSync('ios-native/Vamoverse/LessonDetailScreen.swift', 'utf8')
const todo = readFileSync('ios-native/Vamoverse/TodoAttendanceScreen.swift', 'utf8')
const lessons = readFileSync('ios-native/Vamoverse/LessonsScreen.swift', 'utf8')
const offering = readFileSync('ios-native/Vamoverse/OfferingScreens.swift', 'utf8')
const single = readFileSync('ios-native/Vamoverse/SingleLessonScreen.swift', 'utf8')
const packs = readFileSync('ios-native/Vamoverse/PacksScreens.swift', 'utf8')
const packEditor = readFileSync('ios-native/VamoKit/Sources/VamoKit/PackEditor.swift', 'utf8')
const money = readFileSync('ios-native/VamoKit/Sources/VamoKit/MoneyParse.swift', 'utf8')
const push = readFileSync('ios-native/Vamoverse/Push.swift', 'utf8')
const app = readFileSync('ios-native/Vamoverse/VamoverseApp.swift', 'utf8')

describe('79 review batch (H5 lesson notes, M4 comma prices, M6 cold-start push)', () => {
  it('saves the lesson note on leave without a cancellation toast', () => {
    expect(lesson).toContain('saveNow(LessonDetail.clamp(draft))')
    expect(lesson).toContain('guard !Task.isCancelled else { return }')
    expect(todo).toContain('saveNotesNow(data, text: text)')
    expect(todo).toContain('guard !Task.isCancelled else { return }')
  })

  it('parses every price field through the shared locale-aware parser with a Saved-as line', () => {
    expect(money).toContain('public enum MoneyParse')
    expect(money).toContain('Locale.current.decimalSeparator')
    expect(lessons).toContain('MoneyParse.cents(price)')
    expect(offering).toContain('MoneyParse.cents(form.price)')
    expect(single).toContain('MoneyParse.cents(price)')
    expect(packs).toContain('MoneyParse.cents(draft.priceText)')
    expect(packEditor).toContain('MoneyParse.cents(text)')
    expect(lessons).toContain('MoneyParse.savedLine(preview)')
  })

  it('holds a cold-start notification link until the navigator exists', () => {
    expect(push).toContain('var pendingLink: AppLink?')
    expect(push).toContain('else { pendingLink = pending }')
    expect(app).toContain('appDelegate.pendingLink = nil')
  })

  it('asks the stop-series question with the confirm card', () => {
    expect(offering).toContain('.accessibilityIdentifier("offering.stopSeries")')
    expect(offering).toContain('struct StopSeriesCard: View')
    expect(offering).toContain('EPConfirmCard(')
    expect(offering).toContain('StopSeriesCard(preview: preview, cardId: "offering.stop.card"')
    expect(offering).toContain('.accessibilityIdentifier("\\(cardId).keep")')
    expect(offering).not.toContain('.alert(stopPreview?.title')
  })
})

