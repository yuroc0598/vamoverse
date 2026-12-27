import Foundation
import Testing
@testable import VamoKit

struct SetupFlowTests {
    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        if FileManager.default.fileExists(atPath: candidate.appendingPathComponent("OnboardingScreen.swift").path) { return candidate }
        var overlay = URL(fileURLWithPath: #filePath)
        overlay.deleteLastPathComponent()
        let app = overlay.appendingPathComponent("app", isDirectory: true)
        return FileManager.default.fileExists(atPath: app.appendingPathComponent("OnboardingScreen.swift").path) ? app : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    @Test func savedKidsAreTrackedByIdWithACountCheck() throws {
        try #require(Self.appSources != nil)
        let screen = Self.source("OnboardingScreen.swift")
        #expect(screen.contains("savedKidIds: [UUID]"))
        #expect(screen.contains("!savedKidIds.contains($0.id)"))
        #expect(screen.contains("done.kids.count == sent.count"))
        #expect(!screen.contains("savedKids.contains"))
    }

    @Test func wayBackOpensBeforeBusinessSetup() throws {
        try #require(Self.appSources != nil)
        let screen = Self.source("OnboardingScreen.swift")
        guard let start = screen.range(of: "private func submitFinal()"),
              let end = screen.range(of: "private func submitStep(", range: start.upperBound..<screen.endIndex) else {
            Issue.record("submitFinal not found")
            return
        }
        let body = String(screen[start.lowerBound..<end.lowerBound])
        guard let wayBack = body.range(of: "resume?.link"),
              let business = body.range(of: "done.next == \"business\"") else {
            Issue.record("submitFinal branches not found")
            return
        }
        #expect(wayBack.lowerBound < business.lowerBound, "the camp link first, setup waits on the card")
        #expect(body.contains("navigator.pending = .onboarding(step: \"offerings\")"), "pending survives the reload that replaces onboarding with tabs")
        #expect(Self.source("MainTabs.swift").contains("if case .onboarding(\"offerings\"?, _) = link { navigator.open(.coachCalendar(view: nil, player: nil), isProvider: account.isProvider) }"), "Calendar below the entry, back never lands in Chat")
    }

    @Test func skipLandsOnTheCalendarTabNeverItsSettings() throws {
        try #require(Self.appSources != nil)
        let screen = Self.source("OnboardingScreen.swift")
        #expect(screen.components(separatedBy: "?? .coachCalendar(view: nil, player: nil)").count == 3, "defer and resume fall back to the tab")
        #expect(!screen.contains("?? .calendar"))
        let setup = Self.source("OfferingsSetup.swift")
        #expect(setup.components(separatedBy: "?? .coachCalendar(view: nil, player: nil)").count == 3, "entry skip and finish fall back to the tab")
        #expect(!setup.contains("?? .calendar"))
    }

    @Test(.enabled(if: SetupFlowTests.appSources != nil)) func pushedSetupPagesBringNoStackOfTheirOwn() {
        #expect(!Self.source("OfferingsSetup.swift").contains("NavigationStack("))
        let screen = Self.source("OnboardingScreen.swift")
        #expect(screen.components(separatedBy: "NavigationStack(path:").count == 2, "one stack left: the fresh-signup root")
        guard let body = screen.range(of: "var body: some View {"),
              let resumed = screen.range(of: "if resume {", range: body.upperBound..<screen.endIndex),
              let stack = screen.range(of: "NavigationStack(path:", range: body.upperBound..<screen.endIndex) else {
            Issue.record("OnboardingScreen body not found")
            return
        }
        #expect(resumed.lowerBound < stack.lowerBound, "pushed resumes render stepView directly")
    }

    @Test func halfFilledChildSurvivesSkip() throws {
        try #require(Self.appSources != nil)
        let screen = Self.source("OnboardingScreen.swift")
        #expect(screen.contains("drafts.kidName = kidName"))
        #expect(screen.contains("drafts.kidYear = kidYear"))
        #expect(screen.contains("_kidName = State(initialValue: drafts?.kidName"))
    }

    @Test func setupKidSendsTheYearAndNoDay() throws {
        let data = try VamoJSON.encoder().encode(SetupKidInput(displayName: "Avery", level: nil, guardianConsent: true, birthYear: 2016))
        let json = try #require(JSONSerialization.jsonObject(with: data) as? [String: Any])
        #expect(json["birthYear"] as? Int == 2016)
        #expect(json["birthDate"] == nil)
        #expect(json["level"] == nil)
    }

    @Test func onboardingOmitsUnsetLeftOutFields() throws {
        let data = try VamoJSON.encoder().encode(OnboardingInput(displayName: "Dana", username: nil, adult: true, playsTennis: false, level: nil, booksForKids: true, kids: [], offersCoaching: false, offersHitting: false))
        let json = try #require(JSONSerialization.jsonObject(with: data) as? [String: Any])
        #expect(json["username"] == nil)
        #expect(json["level"] == nil)
        #expect(json["city"] == nil)
        #expect(json["displayName"] as? String == "Dana")
    }

    @Test func continueSetupLinkCarriesTheStep() {
        #expect(AppLink.parse("/onboarding?step=kids") == .onboarding(step: "kids"))
        #expect(AppLink.parse("/onboarding") == .onboarding(step: nil))
        #expect(AppLink.onboarding(step: "goals").path == "/onboarding?step=goals")
        #expect(AppLink.onboarding(step: nil).path == "/onboarding")
    }

    @Test func mePageCarriesTheOpenSetupStep() throws {
        let open = try JSONDecoder().decode(MePage.self, from: Data(#"{"groups": [], "setup": {"step": "kids"}}"#.utf8))
        #expect(open.setup?.step == "kids")
        let closed = try JSONDecoder().decode(MePage.self, from: Data(#"{"groups": []}"#.utf8))
        #expect(closed.setup == nil)
    }

    @Test func theDeferCallSendsRolesAndOmitsWhatIsMissing() throws {
        let data = try VamoJSON.encoder().encode(SetupLaterInput(adult: true, displayName: "Dana", roles: ["parent"], kids: []))
        let json = try #require(JSONSerialization.jsonObject(with: data) as? [String: Any])
        #expect(json["adult"] as? Bool == true)
        #expect(json["displayName"] as? String == "Dana")
        #expect(json["roles"] as? [String] == ["parent"])
        #expect(json["city"] == nil)
        #expect(json["level"] == nil)
        #expect(Operation.setupLater.path == "/v1/me/setup/later")
        #expect(Operation.setupLater.idempotent)
    }

    @Test func theWizardGatesContinueOnValidContent() throws {
        try #require(Self.appSources != nil)
        let onboarding = Self.source("OnboardingScreen.swift")
        #expect(onboarding.contains("if hasRole {"), "Continue only with a role on Get started")
        #expect(onboarding.contains("if !name.trimmingCharacters(in: .whitespaces).isEmpty {"), "Continue only with a name on About you")
        #expect(onboarding.contains("if !kids.isEmpty {"), "Continue only with a child on Children")
        #expect(onboarding.contains("if !goals.isEmpty {"), "Continue only with a pick on Goals")
        #expect(onboarding.contains("copy(\"skipToast\", \"You can finish setup in Me any time.\")"))
        #expect(onboarding.contains(".accessibilityIdentifier(\"setup.textUpdates\")"))
    }

    @Test func theWizardOpensOnTheServerStep() throws {
        try #require(Self.appSources != nil)
        let onboarding = Self.source("OnboardingScreen.swift")
        #expect(onboarding.contains("case \"kids\": return .children"))
        #expect(onboarding.contains("resume = startStep != nil"))
        #expect(onboarding.contains("navigator.pending = navigator.resume?.link ?? .coachCalendar(view: nil, player: nil)"))
    }
}
