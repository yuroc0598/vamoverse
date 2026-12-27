import Foundation
import Testing
@testable import VamoKit

struct GuardianPillTests {
    private static func schedule(_ file: String, edit: (inout [String: Any]) -> Void = { _ in }) throws -> PublicSchedule {
        let fixture = try #require(FixtureTests.fixtures.first { $0.file == file })
        var data = try #require(try JSONSerialization.jsonObject(with: fixture.data) as? [String: Any])
        edit(&data)
        return try VamoJSON.decoder().decode(PublicSchedule.self, from: JSONSerialization.data(withJSONObject: data))
    }

    private static func withFirstBooked(_ file: String, mineChild: Any?, mine: String? = "booked") throws -> SessionView {
        let result = try schedule(file) { data in
            var sessions = data["sessions"] as? [[String: Any]] ?? []
            sessions[0]["mine"] = mine as Any? ?? NSNull()
            if let mineChild { sessions[0]["mineChild"] = mineChild } else { sessions[0].removeValue(forKey: "mineChild") }
            data["sessions"] = sessions
        }
        return result.sessions[0]
    }

    @Test func onlyABookedSessionWithAChildFirstNameShowsThePlainFirstNameBookedPill() {
        #expect(GuardianPill.text(mine: "booked", child: MineChild(firstName: "Leo")) == "Leo booked")
        #expect(GuardianPill.text(mine: "booked", child: MineChild(firstName: "Zoë")) == "Zoë booked")
        #expect(GuardianPill.text(mine: "booked", child: MineChild(firstName: "  Leo  ")) == "Leo booked")
        #expect(GuardianPill.text(mine: "booked", child: nil) == nil)
        #expect(GuardianPill.text(mine: "booked", child: MineChild(firstName: "")) == nil)
        #expect(GuardianPill.text(mine: "booked", child: MineChild(firstName: "   ")) == nil)
        for state in [nil, "invited", "waitlisted", "requested", "offered", "Booked", "other"] as [String?] {
            #expect(GuardianPill.text(mine: state, child: MineChild(firstName: "Leo")) == nil, "\(state ?? "nil")")
        }
    }

    @Test func theTextIsNeverPossessiveOrPaddedAndNeverCarriesAnythingButTheNameAndTheWordBooked() throws {
        let text = try #require(GuardianPill.text(mine: "booked", child: MineChild(firstName: "Leo")))
        #expect(text == "Leo booked" && !text.contains("’") && !text.contains("'") && !text.lowercased().contains("you"))
    }

    @Test func theRecordedGuestAndSignedInFixturesStillDecodeAndCarryNoChildPill() throws {
        for file in ["schedule.public.guest.coach.json", "schedule.public.guest.hitter.json", "schedule.public.player.coach.json", "schedule.public.parent.coach.json"] {
            let sessions = try Self.schedule(file).sessions
            let clean = sessions.allSatisfy { $0.mineChild == nil && $0.guardianPillText == nil }
        #expect(!sessions.isEmpty && clean, "\(file)")
        }
        let parent = try Self.schedule("schedule.public.parent.coach.json").sessions
        #expect(parent.contains { $0.mine == "booked" })
    }

    @Test func aServerChildFirstNameOnABookedSessionBecomesThePillAndTheGenericMineStaysUntouched() throws {
        let session = try Self.withFirstBooked("schedule.public.parent.coach.json", mineChild: ["firstName": "Leo"])
        #expect(session.mine == "booked" && session.mineChild?.child == MineChild(firstName: "Leo"))
        #expect(session.guardianPillText == "Leo booked")
    }

    @Test func nullMissingAndNonBookedNeverProduceThePillAndExtraKeysAreNeverSurfaced() throws {
        #expect(try Self.withFirstBooked("schedule.public.parent.coach.json", mineChild: NSNull()).guardianPillText == nil)
        #expect(try Self.withFirstBooked("schedule.public.parent.coach.json", mineChild: nil).guardianPillText == nil)
        for state in ["invited", "waitlisted", "requested"] {
            let session = try Self.withFirstBooked("schedule.public.parent.coach.json", mineChild: ["firstName": "Leo"], mine: state)
            #expect(session.guardianPillText == nil, "\(state)")
        }
        let session = try Self.withFirstBooked("schedule.public.parent.coach.json", mineChild: ["firstName": "Leo", "lastName": "Rivera", "playerId": "pl_1", "birthDate": "2015-01-01"])
        #expect(session.guardianPillText == "Leo booked")
        #expect(session.guardianPillText?.contains("Rivera") == false && session.guardianPillText?.contains("pl_1") == false)
    }

    @Test func aMalformedChildNeverFailsTheWholeScheduleAndNeverProducesThePill() throws {
        let malformed: [Any] = ["Leo", 5, [], [String: Any](), ["firstName": 5], ["firstName": NSNull()], ["first": "Leo"], ["firstName": ["Leo"]]]
        for value in malformed {
            let session = try Self.withFirstBooked("schedule.public.parent.coach.json", mineChild: value)
            #expect(session.guardianPillText == nil, "\(value)")
            #expect(session.mine == "booked")
        }
        let whole = try Self.schedule("schedule.public.parent.coach.json") { data in
            var sessions = data["sessions"] as? [[String: Any]] ?? []
            for index in sessions.indices { sessions[index]["mineChild"] = "garbage" }
            data["sessions"] = sessions
        }
        #expect(whole.sessions.count == 42 && whole.sessions.allSatisfy { $0.guardianPillText == nil })
    }

    @Test func theOtherSessionDecodersCarryNoChildFieldAndStillDecodeTheRecordedSessions() throws {
        let fixture = try #require(FixtureTests.fixtures.first { $0.file.hasPrefix("find.sessions") })
        let data = fixture.data
        let sessions = try VamoJSON.decoder().decode([SessionView].self, from: data)
        #expect(!sessions.isEmpty && sessions.allSatisfy { $0.mineChild == nil && $0.guardianPillText == nil })
    }

    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("ProviderScreen.swift").path) ? candidate : nil
    }()

    private static func appSource(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    private static func allAppSources() -> [(name: String, text: String)] {
        guard let root = appSources, let names = try? FileManager.default.contentsOfDirectory(atPath: root.path) else { return [] }
        return names.filter { $0.hasSuffix(".swift") }.sorted().map { ($0, appSource($0)) }
    }

    @Test func theAppSourceAnchorIsPresentWhenTheVerificationRunRequiresIt() {
        let required = ProcessInfo.processInfo.environment["VAMO_REQUIRE_APP_SOURCES"] == "1"
        let present = Self.appSources != nil
        print("GUARDIAN PILL gate: required=\(required) appSourcesPresent=\(present)")
        #expect(present || !required)
    }

    @Test(.enabled(if: GuardianPillTests.appSources != nil)) func theOverrideExistsOnlyAtTheProviderProfileCallSiteAndEverySessionRowKeepsItsGenericFallbackChain() {
        var users: [String] = []
        for (name, text) in Self.allAppSources() where text.contains("guardianBooked") || text.contains("guardianPillText") || text.contains("mineChild") { users.append(name) }
        #expect(users == ["Components.swift", "ProviderScreen.swift", "SeriesScreen.swift"])
        #expect(Self.appSource("ProviderScreen.swift").contains("return \"You’re booked\"") && Self.appSource("SeriesScreen.swift").contains("SeriesWords.legacy(mine:"), "each surface falls back to the generic text")
        let provider = Self.appSource("ProviderScreen.swift")
        #expect(!provider.contains("guardianBooked") && !provider.contains("SessionRow(") && !provider.contains("guardianPillText"))
        let components = Self.appSource("Components.swift")
        #expect(components.contains("init(session: SessionView, showPrice: Bool = true, typeLine: String? = nil, guardianBooked: String? = nil) {"))
        #expect(components.contains("StatusBadge(text: guardianBooked ?? mine?.text ?? session.statusLabel ??"))
        #expect(components.contains("let mine = session.mine.flatMap(SessionRow.mineBadge)"))
        #expect(components.contains("variant: mine?.variant ?? (invitedOnly ? tag.variant : session.isFull ? \"muted\" : \"success\"))"))
        for token in ["Labels.shared.sessionMineCopy(state, fallback: \"You’re booked\"), \"success\"", "Labels.shared.sessionMineCopy(state, fallback: \"You’re invited\"), \"warning\"", "Labels.shared.sessionMineCopy(state, fallback: \"You’re on the waitlist\"), \"muted\"", "Labels.shared.sessionMineCopy(state, fallback: \"Waiting for the coach’s OK\"), \"muted\""] {
            #expect(components.contains(token), "\(token)")
        }
        #expect(components.components(separatedBy: "guardianBooked").count - 1 == 2)
    }

    @Test(.enabled(if: GuardianPillTests.appSources != nil)) func noOtherSurfaceNoSearchNoCampAndNoLoggingTouchesTheChildName() {
        for other in ["FindScreen.swift", "CoachCalendar.swift", "CalendarDayGrid.swift", "HomeScreen.swift", "EventScreens.swift", "SessionScreen.swift", "BookingScreen.swift", "Tracking.swift", "InboxScreens.swift"] {
            let text = Self.appSource(other)
            #expect(!text.contains("mineChild") && !text.contains("guardianPill") && !text.contains("guardianBooked"), "\(other)")
        }
        let provider = Self.appSource("ProviderScreen.swift")
        #expect(provider.contains("session.api.run(.getCoachSchedule, SlugInput(slug: slug))") && !provider.contains("searchable"))
        #expect(!provider.contains("Tracking") || !provider.contains("guardianPillText"))
    }

    @Test func theOfferRowsUseTheCoachPricesOneRowEach() throws {
        let head = try VamoJSON.decoder().decode(CoachPageHead.self, from: Data(#"""
        {"userId":"usr_1","follow":null,"prices":[{"label":"Private","priceText":"$90","durationMinutes":60},{"label":"Junior private","priceText":"$70","durationMinutes":60},{"label":"Group, up to 4 players","priceText":"$55","durationMinutes":null},{"label":"Paid hitting","priceText":"$60","durationMinutes":90}]}
        """#.utf8))
        #expect(head.prices.map { OfferRates.title(label: $0.label, minutes: $0.durationMinutes) } == ["Private 60 min", "Junior private 60 min", "Group · 2 players", "Paid hitting 90 min"])
        #expect(head.prices.map { OfferRates.price($0) } == ["$90", "$70", "$55 per player", "$60"])
        #expect(head.prices.map { OfferRates.kind(label: $0.label) } == ["lesson", "lesson", "group", "hitting"])
        #expect(OfferRates.title(label: "Group", minutes: nil) == "Group" && OfferRates.title(label: "Private", minutes: 0) == "Private")
    }

    @Test func aCoachPageWithoutPricesHasNoRows() throws {
        #expect(try VamoJSON.decoder().decode(CoachPageHead.self, from: Data(#"{"userId":null}"#.utf8)).prices.isEmpty)
    }
}
