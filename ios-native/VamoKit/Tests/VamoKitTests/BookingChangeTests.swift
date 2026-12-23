import Foundation
import Testing
import VamoKit

struct BookingChangeTests {
    private func decode<T: Decodable>(_ type: T.Type, _ text: String) throws -> T {
        try VamoJSON.decoder().decode(type, from: Data(text.utf8))
    }

    @Test func aMissingChangeReadsAsNone() throws {
        let missing = try decode(BookingChange.self, #"{"rev":null}"#)
        #expect(!missing.isPending && !missing.isAccepted && missing.rev == nil)
    }

    @Test func theChangeShapeDecodesPendingAndAccepted() throws {
        let pending = try decode(BookingChange.self, #"{"rev":"2026-12-10T15:00:00Z","state":"pending"}"#)
        #expect(pending.isPending && !pending.isAccepted && pending.rev == "2026-12-10T15:00:00Z")
        let accepted = try decode(BookingChange.self, #"{"rev":"2026-12-10T15:00:00Z","state":"accepted"}"#)
        #expect(accepted.isAccepted && !accepted.isPending)
    }

    @Test func missingCountsStaySilent() throws {
        let missing = try decode(ChangeCounts.self, #"{}"#)
        #expect(!missing.hasMove && missing.total == 0)
    }

    @Test func theCountsShapeDecodesEveryBucket() throws {
        let full = try decode(ChangeCounts.self, #"{"rev":"2026-12-10T15:00:00Z","pending":1,"accepted":1,"declined":1}"#)
        #expect(full.total == 3 && full.hasMove)
    }

    @Test func theRosterRowsJoinByBookingIdAndIgnoreTheRest() throws {
        let rows = try decode([RosterChangeRow].self, #"[{"bookingId":"bkg_1","change":"accepted","playerName":"Noah"},{"bookingId":"bkg_2","change":null},{"playerName":"Leo"}]"#)
        #expect(BookingChangeLogic.replyMap(rows) == ["bkg_1": "accepted"], "null and missing rows never surface")
    }

    @Test func theAnswerResultsCarryRevAndServerMessage() throws {
        let accept = try decode(AcceptChangeResult.self, #"{"bookingId":"bkg_1","rev":"2026-12-10T15:00:00Z"}"#)
        #expect(accept.bookingId == "bkg_1" && !accept.rev.isEmpty, "rev pins the latest revision")
        let decline = try decode(DeclineChangeResult.self, #"{"bookingId":"bkg_1","status":"cancelled","message":"Cancelled free."}"#)
        #expect(decline.status == "cancelled" && decline.message == "Cancelled free.")
        #expect(ChangeAnswerInput(bookingId: "bkg_1").token == nil, "signed-in parents answer without a token")
    }

    @Test func theCopyMatchesTheMockAndTheCoachSummaryOmitsZeroBuckets() {
        #expect(BookingChangeCopy.accept == "Accept change" && BookingChangeCopy.decline == "Decline")
        #expect(BookingChangeCopy.learnerLine(state: "pending") == "Pending acceptance")
        #expect(BookingChangeCopy.learnerLine(state: "accepted") == "Confirmed · Change accepted")
        #expect(BookingChangeCopy.learnerLine(state: "declined") == "Declined")
        #expect(BookingChangeCopy.replyLabel(state: "pending") == "Pending" && BookingChangeCopy.replyLabel(state: nil) == nil)
        #expect(BookingChangeCopy.coachSummary(counts: ChangeCounts(pending: 1, accepted: 1, declined: 1)) == "1 of 3 accepted · 1 pending · 1 declined")
        #expect(BookingChangeCopy.coachSummary(counts: ChangeCounts(accepted: 2)) == "2 of 2 accepted")
        #expect(BookingChangeCopy.coachSummary(counts: ChangeCounts(pending: 1)) == "Pending acceptance")
        #expect(BookingChangeCopy.coachSummary(counts: ChangeCounts(declined: 1)) == "Declined")
        #expect(BookingChangeCopy.responses == "Student responses" && !BookingChangeCopy.declineMessage.isEmpty)
    }

    @Test func theDeclineDialogNamesChildSlotCourtAndConsequence() {
        let full = BookingChangeCopy.declineDetail(child: "Noah", when: "Tue, Dec 1 · 4:30 PM – 6:00 PM", court: "Fremont Tennis Center", previously: "Tue, Dec 1 · 4:00 PM – 5:30 PM", coach: "Alex", kind: "private")
        #expect(full.contains("Noah · Tue, Dec 1 · 4:30 PM – 6:00 PM · Fremont Tennis Center"))
        #expect(full.contains("Previously Tue, Dec 1 · 4:00 PM – 5:30 PM"))
        #expect(full.contains("If you decline, the lesson is cancelled and Alex is told."))
        let bare = BookingChangeCopy.declineDetail(child: nil, when: "Tue, Dec 1", court: nil, previously: nil, coach: "Alex", kind: "private")
        #expect(bare == "Tue, Dec 1\nIf you decline, the lesson is cancelled and Alex is told.")
    }

    @Test func theNewCommandsHitTheFrozenRoutes() {
        #expect(Call<BookingInput, BookingDetail>.getBooking.operation.name == "getBooking")
        #expect(Call<ChangeAnswerInput, AcceptChangeResult>.acceptLessonChange.operation.name == "acceptLessonChange")
        #expect(Call<ChangeAnswerInput, DeclineChangeResult>.declineLessonChange.operation.name == "declineLessonChange")
        #expect(Call<SessionIdInput, SessionView>.getCoachSession.operation.name == "getCoachSession")
        #expect(Call<SessionIdInput, [RosterEntry]>.getRoster.operation.name == "getRoster")
    }
}
