import Foundation
import Testing
@testable import VamoKit

struct ResumeBookingTests {
    @Test func openTimesKeepsTheCoachPath() {
        #expect(AppLink.openTimes(slug: "kim", date: "2026-12-07", startsAt: "2026-12-07T15:00:00.000Z", playerId: nil, role: "hitting").path == "/p/kim")
    }

    @Test func iso8601RoundTripsThroughParseDate() {
        let date = ChangeMobileTests.fixedDate("2026-12-07T15:00:00.000Z")
        #expect(VamoJSON.parseDate(VamoJSON.iso8601(date)) == date)
    }

    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("MeScreen.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    private static func section(of text: String, from start: String, to end: String) -> String {
        guard let from = text.range(of: start), let to = text.range(of: end, range: from.upperBound..<text.endIndex) else { return "" }
        return String(text[from.lowerBound..<to.lowerBound])
    }

    @Test(.enabled(if: ResumeBookingTests.appSources != nil)) func aPickedTimeSurvivesSignInWithTheCoachPageBehind() throws {
        let book = Self.section(of: Self.source("AvailabilityBookScreen.swift"), from: "private func choose(_ slot: OpenAvailability.Slot) {", to: "private var kindTitle: String {")
        #expect(book.contains("Resume(link: .openTimes(slug: slug, date: selected, startsAt: VamoJSON.iso8601(slot.startsAt), playerId: nil, role: role), base: .provider(slug: slug, invite: nil))"))
        let screen = Self.source("AvailabilityBookScreen.swift")
        #expect(screen.contains("private func preselectMissed(_ open: OpenAvailability) -> Bool {"))
        #expect(screen.contains("Text(\"That time was just taken. Pick another time.\")"))
        let tabs = Self.source("MainTabs.swift")
        #expect(tabs.contains("if let base = navigator.resume?.base, navigator.resume?.link == link {"))
        let navigator = Self.source("Navigator.swift")
        #expect(navigator.contains("case .openTimes(let slug, let date, let startsAt, let playerId, let role): AvailabilityBookScreen(slug: slug, role: role, startDate: date, startTime: startsAt, startPlayer: playerId)"))
        #expect(navigator.contains("var base: AppLink? = nil"))
    }

    @Test(.enabled(if: ResumeBookingTests.appSources != nil)) func setupKeepsItsStepAndHidesTheDeadBack() throws {
        let setup = Self.source("OnboardingScreen.swift")
        for mark in ["var path: [String] = []", "drafts.path = path.map(\\.rawValue)",
                     "_path = State(initialValue: resume ? [] : drafts?.path.compactMap(SetupStep.init(rawValue:)) ?? [])",
                     ".onChange(of: path) { _, _ in saveDrafts() }",
                     "showsBack: resume || !path.isEmpty"] {
            #expect(setup.contains(mark), Comment(rawValue: mark))
        }
        let book = Self.source("AvailabilityBookScreen.swift")
        #expect(book.contains("if error.reason == \"setup_required\" {"))
    }

    @Test(.enabled(if: ResumeBookingTests.appSources != nil)) func aPickedPackReopensAfterSignIn() throws {
        let provider = Self.source("ProviderScreen.swift")
        #expect(provider.contains("Resume(link: .provider(slug: slug, invite: invite), packId: pack.id)"))
        #expect(provider.contains("private func restorePack() {"))
        #expect(provider.contains("navigator.resume = resume"))
        #expect(provider.contains(".onAppear { restorePack() }"))
    }
}
