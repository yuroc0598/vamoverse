import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const signup = readFileSync('ios-native/Vamoverse/EventSignup.swift', 'utf8')
const events = readFileSync('ios-native/VamoKit/Sources/VamoKit/Events.swift', 'utf8')
const moves = readFileSync('ios-native/VamoKit/Sources/VamoKit/MoveCancel.swift', 'utf8')

describe('camp cancel question on the iPhone (281, 15, 279, 299)', () => {
  it('decodes the camp quote with registrationId instead of bookingId', () => {
    expect(moves).toContain('public let bookingId: String?')
    expect(moves).toContain('public let registrationId: String?')
    expect(events).toContain('public let cancelQuote: CancelQuote?')
  })

  it('carries the question fields on both registration cancel calls', () => {
    expect(events).toContain('public let playerIds: [String]?')
    expect(events).toContain('public let version: String?')
    expect(events).toContain('public let reasonKey: String?')
    expect(events).toContain('public let note: String?')
    expect(signup).toContain('DayCancelBulkInput(dayId: dayId, token: token, playerIds: req.playerIds, version: req.version, reasonKey: req.reasonKey, note: req.note)')
    expect(signup).toContain('SignupCancelBulkInput(eventId: eventId, token: token, playerIds: req.playerIds, version: req.version, reasonKey: req.reasonKey, note: req.note)')
  })

  it('asks with the shared question view when the server sends a quote', () => {
    expect(signup).toContain('dayQuote = DayQuotePreview(dayId: day.id, quote: quote)')
    expect(signup).toContain('showDayQuestion = true')
    expect(signup).toContain('MoveCancelQuestionView(quote: preview.quote, sessionKind: detail.event.kind == "match" ? "tournament" : detail.event.kind, sessionTitle: detail.event.title')
    expect(signup).toContain('BookingCancelled(summary: "", message: result.message)')
  })

  it('asks the whole sign-up question with its own words when days are left', () => {
    expect(signup).toContain('if d.registration.status == "waitlisted" { confirmCancel = true } else { Task { await previewWholeCancel(d, reload) } }')
    expect(signup).toContain('CampWholeCancelView(quote: quote, event: detail.event')
    expect(signup).toContain('CampWholeCancel.title(playerCount:')
    expect(signup).toContain('CampWholeCancel.whatLine(eventTitle:')
    expect(signup).toContain('CampWholeCancel.scopeLine(total:')
    expect(signup).toContain('CampWholeCancel.question(money:')
    expect(signup).toContain('canPickAll: !tournament')
  })

  it('asks again for the one child that is picked, so the first tap works', () => {
    expect(signup).toContain('ask: { (ids: [String]) async throws(APIError) -> CancelQuote in try await session.api.run(.previewCancelRegistrations, SignupCancelBulkInput(eventId: detail.registration.eventId, token: token, playerIds: ids)) }')
    expect(signup).toContain('ask: { (ids: [String]) async throws(APIError) -> CancelQuote in try await session.api.run(.previewCancelRegistrationDays, DayCancelBulkInput(dayId: day.id, token: token, playerIds: ids)) }')
    const day = readFileSync('ios-native/Vamoverse/MoveStatusScreen.swift', 'utf8')
    expect(signup).toContain('version: (one ?? live).version')
    expect(day).toContain('version: allInSeries ? quote.version : (one ?? live).version')
    for (const view of [signup, day]) {
      expect(view).toContain('guard ids.count < live.players.count')
    }
  })

  it('says once who sees the reason', () => {
    expect(signup).not.toContain('MoveCancelCopy.seesThis(coachFirst: coachFirst)')
  })

  it('words tournaments as spots with a started block and day still-pay', () => {
    expect(signup).toContain('Text(d.event.kind == "match" ? "Cancel spot" : "Cancel sign-up")')
    expect(signup).toContain('CampWholeCancel.titleTournament(firstName:')
    expect(signup).toContain('if tournament, player?.money.started == true')
    expect(signup).toContain('CampWholeCancel.startedRule(coachFirst: coachFirst)')
    expect(signup).toContain('.accessibilityIdentifier("campWhole.started")')
  })

  it('reopens the sheet with the new child ticked after Family (237)', () => {
    expect(signup).toContain('.onAppear { Task { await resumeAnother(eventId: d.event.id) } }')
    expect(signup).toContain('case .event(let id, _, _, _) = resume.link, id == eventId else { return }')
    expect(signup).toContain('anotherPlayerIds = resume.playerIds')
    expect(signup).toContain('EventSignUpSheet(page: page, playerIds: anotherPlayerIds)')
  })

  it('names the partner when the code is the one from a valid link (233)', () => {
    expect(signup).toContain('if let invite = page.partnerInvite, invite.valid, let link = linkCode, !link.isEmpty, partnerCode == link {')
    expect(signup).toContain('return "Play with \\(invite.partnerName)"')
    expect(signup).toContain('Text(codePartnerLabel).tag("code")')
  })

  it('names every child on a shared bill (209)', () => {
    expect(signup).toContain('let players = d.balanceDueCents > 0 ? d.payFor?.playersText : d.order?.playersText')
    expect(signup).toContain('"\\(players ?? d.registration.playerName) · \\(d.groupLine ?? d.registration.optionLabel)"')
  })

  it('one day left opens the full question except on the waitlist', () => {
    expect(signup).toContain('if d.registration.status == "waitlisted" { confirmCancel = true } else { Task { await previewWholeCancel(d, reload) } }')
  })
})
