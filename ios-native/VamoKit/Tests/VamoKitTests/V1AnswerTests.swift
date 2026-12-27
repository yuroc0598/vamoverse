import Foundation
import Testing
@testable import VamoKit

struct V1AnswerTests {
    struct Recorded: Sendable {
        let operation: String
        let answer: Data
    }

    static let recorded = Result { try read() }

    private static func read() throws -> [Recorded] {
        let folder = ProcessInfo.processInfo.environment["VAMO_FIXTURES_DIR"].map { URL(fileURLWithPath: $0).appending(path: "V1") }
            ?? Bundle.module.url(forResource: "V1", withExtension: nil)
        let text = try String(contentsOf: try #require(folder).appending(path: "v1-answers.txt"), encoding: .utf8)
        return text.split(separator: "\n").map { line in
            let parts = line.split(separator: " ", maxSplits: 1)
            return Recorded(operation: String(parts[0]), answer: Data(parts[1].utf8))
        }
    }

    struct Reader: Sendable {
        let operation: String
        let type: String
        let only: String?
        let read: @Sendable (Data) throws -> Void

        init<I, O>(_ call: Call<I, O>, only: String? = nil) {
            let mine = call.operation
            operation = Operation.all.first { $0.method == mine.method && $0.path == mine.path }?.name ?? mine.name
            type = String(describing: O.self)
            self.only = only
            read = { _ = try VamoJSON.decoder().decode(Answer<O>.self, from: $0) }
        }

        func reads(_ one: Recorded) -> Bool {
            guard operation == one.operation else { return false }
            guard let only else { return true }
            return String(decoding: one.answer, as: UTF8.self).contains(only)
        }
    }

    static let otherTypes: [Reader] = [
        Reader(Call<UpdateAnswerInput, UpdateAnswerResult>.cancelBooking),
        Reader(Call<OnboardingInput, OnboardingDone>.completeOnboarding),
        Reader(Call<DayMoveSendInput, CoachMoveResult>.dayMoveAsk),
        Reader(Call<DayMoveSendInput, CoachMoveResult>.dayMoveNow),
        Reader(Call<DayMovePreviewInput, CoachMovePreview>.dayMovePreview),
        Reader(Call<PlayerProfileInput, PersonRole>.getPersonRole),
        Reader(Call<PlayerProfileInput, ViewerBroadcastRole>.getViewerRole),
        Reader(Call<NoInput, MyPayments>.listPayments),
        Reader(Call<ThreadIdInput, GroupMembership>.listThreadMembers),
        Reader(Call<ThreadIdInput, AdultGroupMembers>.listThreadMembers, only: "\"admin\":true"),
        Reader(Call<GroupAnnouncementsInput, GroupRecordPage<AnnouncementRecord>>.listThreadRecords, only: "\"pinned\":"),
        Reader(Call<NoInput, [ThreadPinRow]>.listThreads),
        Reader(Call<NoInput, WaitingLessonList>.listWaitingForLessons),
        Reader(Call<OfferingMoveInput, Notified>.moveOffering),
        Reader(Call<EventIdInput, CampCancelPreview>.previewCancelEvent),
        Reader(Call<EventDayInput, CampCancelPreview>.previewCancelEventDay),
        Reader(Call<RemoveRegistrationInput, RegistrationMoneyResult>.removeRegistration),
        Reader(Call<CoachRateInput, CoachRateSaved>.updateCoachSettings),
        Reader(Call<NoInput, SyncConnectionList>.getSyncConnections),
        Reader(Call<SyncAuthorizeInput, SyncAuthorization>.authorizeSyncConnection),
        Reader(Call<SyncChooseInput, SyncConnection>.chooseSyncCalendar),
        Reader(Call<SyncGrantInput, SyncConnection>.claimSyncGrant),
        Reader(Call<SyncPathInput, SyncCalendarList>.listSyncCalendars),
        Reader(Call<SyncPathInput, SyncConnection>.removeSyncConnection),
    ]

    @Test func theAppReadsWhatTheServerReallyAnswers() throws {
        let recorded = try Self.recorded.get()
        #expect(recorded.count > 400)
        for one in recorded {
            guard let probe = V1DriftTests.probes[one.operation], !Self.isAnnouncements(one) else { continue }
            do {
                try probe.decode(one.answer)
            } catch {
                Issue.record("\(one.operation) at '\(V1DriftTests.decodingPath(of: error))': \(error)")
            }
        }
    }

    static func isAnnouncements(_ one: Recorded) -> Bool {
        otherTypes.contains { $0.operation == "listThreadRecords" && $0.reads(one) }
    }

    @Test(arguments: otherTypes) func everyOtherTypeOfTheAppReadsThemToo(_ reader: Reader) throws {
        let mine = try Self.recorded.get().filter(reader.reads)
        #expect(!mine.isEmpty, "no recorded answer of \(reader.operation) for \(reader.type)")
        for one in mine {
            do {
                try reader.read(one.answer)
            } catch {
                Issue.record("\(reader.operation) as \(reader.type) at '\(V1DriftTests.decodingPath(of: error))': \(error)")
            }
        }
    }

    @Test func aHeldSpotThatGotDearerBringsASentenceInsteadOfALink() throws {
        let answers = try Self.recorded.get().filter { $0.operation == "openRegistrationCheckout" }.map { try VamoJSON.decoder().decode(SpotCheckout.self, from: $0.answer) }
        let dearer = try #require(answers.first { $0.checkoutUrl == nil })
        let price = try #require(dearer.repriced)
        #expect(price.line == "It now costs \(VamoFormat.money(price.nowCents)), not \(VamoFormat.money(price.wasCents)). Nothing was booked or charged.")
        #expect(answers.contains { $0.checkoutUrl != nil && $0.repriced == nil })
    }
}
