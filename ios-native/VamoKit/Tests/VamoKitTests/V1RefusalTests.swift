import Foundation
import Testing
@testable import VamoKit

struct V1RefusalTests {
    struct Recorded: Sendable {
        let operation: String
        let body: Data
    }

    static let recorded = Result { try read() }

    private static func read() throws -> [Recorded] {
        let folder = ProcessInfo.processInfo.environment["VAMO_FIXTURES_DIR"].map { URL(fileURLWithPath: $0).appending(path: "V1") }
            ?? Bundle.module.url(forResource: "V1", withExtension: nil)
        let text = try String(contentsOf: try #require(folder).appending(path: "v1-refusals.txt"), encoding: .utf8)
        return text.split(separator: "\n").map { line in
            let parts = line.split(separator: " ", maxSplits: 1)
            return Recorded(operation: String(parts[0]), body: Data(parts[1].utf8))
        }
    }

    typealias Read = @Sendable (APIError) -> Bool

    static func fresh<T: Decodable>(_ type: T.Type, _ key: String) -> Read {
        { (MoveConflict.value(from: $0, key: key) as T?) != nil }
    }

    static let readers: [String: Read] = [
        "answerCoachMoveRequest.card": fresh(MoveCard.self, "card"),
        "answerMoveRequest.card": fresh(MoveCard.self, "card"),
        "bookOpenTime.now": { $0.termsChangedConflict() != nil },
        "bookOpenTime.was": { $0.termsChangedConflict() != nil },
        "cancelBooking.cancelQuote": fresh(CancelQuote.self, "cancelQuote"),
        "cancelDay.preview": fresh(DayCancelPreview.self, "preview"),
        "cancelEventDay.preview": fresh(CampCancelPreview.self, "preview"),
        "cancelRegistrationDay.cancelQuote": fresh(CancelQuote.self, "cancelQuote"),
        "cancelRegistrationDays.cancelQuote": fresh(CancelQuote.self, "cancelQuote"),
        "cancelRegistrations.cancelQuote": fresh(CancelQuote.self, "cancelQuote"),
        "cancelSession.preview": fresh(CoachCancelPreview.self, "preview"),
        "cantMakeItMoveRequest.card": fresh(MoveCard.self, "card"),
        "createBooking.quote": { $0.joinQuoteConflict() != nil },
        "createBookingMoveRequest.card": fresh(MoveCard.self, "card"),
        "createCoachMoveRequest.card": fresh(MoveCard.self, "card"),
        "createLessonRequest.card": { $0.lessonCardConflict() != nil },
        "createOffering.other": { $0.clashConflict() != nil },
        "declineRegistrationInvite.declinePreview": fresh(DeclineInvitePreview.self, "declinePreview"),
        "moveNowOpenRequest.card": fresh(MoveCard.self, "card"),
        "moveSession.clash": { SessionMoveClash.clash(from: $0) != nil },
        "okMoveRequest.card": fresh(MoveCard.self, "card"),
        "previewCancelRegistrationDays.cancelQuote": fresh(CancelQuote.self, "cancelQuote"),
        "requestDayMove.card": fresh(MoveCard.self, "card"),
        "takeOffer.booking": { $0.bookingConflict() != nil },
        "takeOffer.place": { $0.waitPlaceConflict() != nil },
    ]

    static let askedAgainInstead: Set<String> = ["createCoachMoveRequest.preview", "requestDayMove.preview", "createBooking.quote after version_changed"]

    static func refusal(_ body: Data) -> APIError? {
        do throws(APIError) {
            _ = try APIClient.decode(body, status: 409, label: "refusal") as Ignored
            return nil
        } catch {
            return error
        }
    }

    @Test func theAppReadsTheFreshCardOfEveryRefusal() throws {
        let recorded = try Self.recorded.get()
        #expect(recorded.count > 20)
        var seen: Set<String> = []
        for one in recorded {
            let error = try #require(Self.refusal(one.body))
            #expect(!error.message.isEmpty && error.code != "internal", "\(one.operation) lost the server's words")
            guard case .object(let details)? = error.details else { continue }
            for (key, value) in details {
                guard case .object = value else { continue }
                let field = "\(one.operation).\(key)", after = "\(field) after \(error.reason ?? "")"
                let name = Self.askedAgainInstead.contains(after) ? after : field
                seen.insert(name)
                if Self.askedAgainInstead.contains(name) { continue }
                let read = try #require(Self.readers[name], "nobody in the app reads \(name)")
                #expect(read(error), "the app can't read \(name)")
            }
        }
        #expect(seen == Set(Self.readers.keys).union(Self.askedAgainInstead))
    }
}
