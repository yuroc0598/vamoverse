import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const manage = readFileSync('ios-native/Vamoverse/ManageSessionScreen.swift', 'utf8')
const move = readFileSync('ios-native/Vamoverse/CoachMoveSheet.swift', 'utf8')

describe('coach session cancel + move (build #11, mock details order)', () => {
  it('shows Edit / Move before the Cancel section', () => {
    const moveAt = manage.indexOf('CoachMoveSheet(sessionId: s.id')
    const cancelAt = manage.indexOf('CancelSessionSection(session: s')
    expect(moveAt).toBeGreaterThan(-1)
    expect(cancelAt).toBeGreaterThan(moveAt)
    expect(manage).toContain('.accessibilityIdentifier("manage.move")')
    expect(manage).toContain('Button("Edit") { editing = true }')
  })

  it('offers one date or all that follow inline, previews the change, and tells who is booked', () => {
    for (const s of [
      'Picker("Scope", selection: $scope)',
      'Text("Just \\(VamoFormat.monthDay(startsAt, timeZone: timeZone))").tag("one")',
      '.accessibilityIdentifier("coachMove.scope")',
      'preview = try await session.api.run(.previewCoachMove, CoachMovePreviewInput(wish: wish))',
      'MoveCoachCopy.sameChange(days:',
      '.accessibilityIdentifier("coachMove.whosBooked")',
      'MoveBoxButton(title: moveNow ? MoveCoachCopy.moveAnyway : MoveCoachCopy.askAnyway',
      '.accessibilityIdentifier("coachMove.overlapGo")',
      '.accessibilityIdentifier("coachMove.overlapBack")',
      'MoveCoachCopy.sentLine(preview: preview, total: card.counts.total)',
    ]) expect(move).toContain(s)
  })

  it('the Move sheet shows New day and New time pickers with the place below', () => {
    expect(move).toContain('Text(MoveCoachCopy.newDay).font(.headline)')
    expect(move).toContain('.accessibilityIdentifier("coachMove.day")')
    expect(move).toContain('Text(MoveCoachCopy.newTime).font(.headline)')
    expect(move).toContain('.accessibilityIdentifier("coachMove.time")')
    expect(move).toContain('Text(MoveCoachCopy.whereLabel).font(.headline)')
    expect(move).toContain('CourtPicker(courtId: $courtId, place: $newPlace, courts: courts, scope: "coachMove")')
  })

  it('the preview, the wish and the clash check run on the chosen day and time', () => {
    expect(move.split('parts(newStart)')).toHaveLength(6)
    expect(move).toContain('.task(id: signature) { await loadPreview(clearChanged: true) }')
    expect(move).toContain('if !preview.clashes.isEmpty, clashFor == nil')
    expect(move).toContain('MoveCoachCopy.clashLine(title: clash.title, start: clash.startsAt, end: clash.endsAt, timeZone: timeZone)')
  })

  it('the sheet has Where and the booked card', () => {
    for (const s of [
      'CourtPicker(courtId: $courtId, place: $newPlace, courts: courts, scope: "coachMove")',
      '.accessibilityIdentifier("coachMove.whosBooked")',
      'MoveCoachCopy.whosBooked',
      '.accessibilityIdentifier("coachMove.sees")',
      '.accessibilityIdentifier("coachMove.untilThen")',
      'MoveCoachCopy.movedNowLine(preview: preview)',
    ]) expect(move).toContain(s)
  })

  it('offers Stop series on a series date with the question card', () => {
    expect(manage).toContain('!s.offeringId.isEmpty && s.oneTime != true')
    expect(manage).toContain('.accessibilityIdentifier("manage.stopSeries")')
    expect(manage).toContain('StopSeriesCard(preview: preview, cardId: "manage.stop.card"')
    expect(manage).toContain('store.api.run(.previewStopOffering, OfferingIdInput(offeringId: offeringId))')
    expect(manage).toContain('store.api.run(.stopOffering, ArchiveInput(offeringId: offeringId, cancelBooked: cancelBooked))')
  })
})
