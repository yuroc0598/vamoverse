import Foundation
import Testing
@testable import VamoKit

struct OfferingsSetupTests {
    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        if FileManager.default.fileExists(atPath: candidate.appendingPathComponent("OfferingsSetup.swift").path) { return candidate }
        var overlay = URL(fileURLWithPath: #filePath)
        overlay.deleteLastPathComponent()
        let app = overlay.appendingPathComponent("app", isDirectory: true)
        return FileManager.default.fileExists(atPath: app.appendingPathComponent("OfferingsSetup.swift").path) ? app : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    @Test func setupHoursSendsRangesAndGap() throws {
        let data = try VamoJSON.encoder().encode(SetHoursInput(hours: [CoachHourBlock(weekday: 1, startTime: "15:00", endTime: "20:00")], gapMinutes: 95))
        let json = try #require(JSONSerialization.jsonObject(with: data) as? [String: Any])
        let hours = try #require(json["hours"] as? [[String: Any]])
        #expect(hours.count == 1)
        #expect(hours[0]["weekday"] as? Int == 1)
        #expect(hours[0]["startTime"] as? String == "15:00")
        #expect(hours[0]["courtId"] == nil)
        #expect(json["gapMinutes"] as? Int == 95)
    }

    @Test func setupFlowDecodesMissingSteps() throws {
        let flow = try JSONDecoder().decode(CoachSetupFlow.self, from: Data(#"{"steps": [{"key": "offer", "done": true}, {"key": "hours", "done": false}], "missing": ["hours"]}"#.utf8))
        #expect(flow.missing == ["hours"])
        #expect(flow.steps.count == 2)
    }

    @Test func coachUpdateSendsMinutesAndGroupSize() throws {
        let settings = try JSONDecoder().decode(ProviderSettings.self, from: Data(#"{"id": "pr_1", "slug": "rio", "displayName": "Rio", "offersCoaching": true, "offersHitting": false, "timezone": "UTC", "cancelWindowHours": 24, "lateCancelFeePct": 100, "noShowFeePct": 100, "listed": true, "chargesEnabled": false, "payoutsEnabled": false, "safetyStatus": "clear", "payHow": {"methodChoices": []}}"#.utf8))
        var input = ProviderUpdateInput(settings)
        input.privateMinutes = 60
        input.groupCapacity = 2
        let data = try VamoJSON.encoder().encode(input)
        let json = try #require(JSONSerialization.jsonObject(with: data) as? [String: Any])
        #expect(json["privateMinutes"] as? Int == 60)
        #expect(json["groupCapacity"] as? Int == 2)
    }

    @Test func theCardLinkOpensOfferingsDirectly() {
        #expect(AppLink.parse("/onboarding?step=offerings&direct=1") == .onboarding(step: "offerings", direct: true))
        #expect(AppLink.onboarding(step: "offerings", direct: true).path == "/onboarding?step=offerings&direct=1")
        #expect(AppLink.onboarding(step: "offerings").path == "/onboarding?step=offerings")
    }

    @Test func certNamesMatchWithoutCaseOrSpaces() {
        #expect(CertNameMatch.normalized("USPTA") == CertNameMatch.normalized("uspta"))
        #expect(CertNameMatch.normalized("Level 2") == CertNameMatch.normalized("level2"))
        #expect(CertNameMatch.isRename(from: "USPTA", to: "USPTA") == false)
        #expect(CertNameMatch.isRename(from: "USPTA", to: "USPT") == true)
        #expect(CertNameMatch.isRename(from: "PTR", to: "P TR") == false)
        #expect(CertNameMatch.isRename(from: "USPTA", to: "USTA") == true)
        #expect(CertNameMatch.isRename(from: "USPTA", to: "XYZ") == false)
    }

    @Test func entryOwnsItsStackAndStepsResolve() throws {
        try #require(Self.appSources != nil)
        let setup = Self.source("OfferingsSetup.swift")
        #expect(!setup.contains("NavigationStack("), "pushed pages render directly; a second stack is dropped")
        #expect(setup.contains("stepView(path.last ?? 1)"))
        #expect(setup.contains(".id(path.last ?? 1)"), "each step opens at the top")
        #expect(setup.contains("routePath: [OfferingsRoute]"))
        #expect(setup.contains("routePath.append(.wizard(") && setup.contains("rootBack: { routePath = [] }"))
        #expect(setup.contains("if otherUndone {\n            if let rootBack { rootBack() } else { dismiss() }"), "after the first offering the entry is back for the second")
        #expect(setup.components(separatedBy: "if let onBack { onBack() } else { dismiss() }").count == 3, "Back and Finish setup lead to the entry")
        #expect(setup.contains("startStep: Int? = nil"))
        #expect(Self.source("Navigator.swift").contains("OfferingsDirectView(account: account, offering: kind, stepKey: step, edit: edit)"))
        #expect(setup.contains("case \"offer\": return 1") && setup.contains("case \"page\": return 5"))
        #expect(setup.contains("_groupOn = State(initialValue: draft?.groupOn ?? (settings.rateGroupCents != nil))"))
        #expect(setup.contains("if !editMode {"))
        #expect(setup.contains("toasts.success(\"Saved.\")"))
        #expect(setup.contains("OfferingsDraftStore.save(") && setup.contains(".onDisappear { saveDraft() }"))
        #expect(setup.contains("draft?.price ?? Self.dollars("))
        #expect(setup.contains("clearStep(1)") && setup.contains("OfferingsDraftStore.clear(userId: userId, offering: offering)"))
        let editProfile = Self.source("EditProfileScreen.swift")
        #expect(editProfile.contains("\"editProfile.hitting\"") && editProfile.contains("offering: \"hitter\", step: \"offer\", edit: true"))
        let profile = Self.source("MeProfile.swift")
        #expect(profile.contains("continueSetupRow") && profile.contains("\"me.continueSetup\""))
        let calendar = Self.source("CoachCalendar.swift")
        #expect(calendar.contains("OfferingsSetupCard(flow: flow)"))
        #expect(setup.contains("struct OfferingsSetupCard: View {") && setup.contains("let flow: CoachSetupFlow"), "the card renders the flow it is given")
        #expect(calendar.contains("loadSetupFlow()") && calendar.contains(".onAppear"))
        #expect(calendar.contains("session.dataVersion"))
    }

    @Test func photoFailureWarnsAndDeadCodeIsGone() throws {
        try #require(Self.appSources != nil)
        let setup = Self.source("OfferingsSetup.swift")
        #expect(setup.contains("toasts.warn(\"The photo didn’t upload. Try again.\", seconds: 6)"))
        #expect(!setup.contains("mergeHours"))
    }

    @Test func setupFlowDerivesMissingWhenTheServerOmitsIt() throws {
        let full = try JSONDecoder().decode(CoachSetupFlow.self, from: Data(#"{"steps": [{"key": "offer", "done": true}, {"key": "hours", "done": false}], "missing": ["hours"]}"#.utf8))
        #expect(full.missing == ["hours"])
        let legacy = try JSONDecoder().decode(CoachSetupFlow.self, from: Data(#"{"steps": [{"key": "offer", "done": true}, {"key": "hours", "done": false}]}"#.utf8))
        #expect(legacy.missing == ["hours"])
        let done = try JSONDecoder().decode(CoachSetupFlow.self, from: Data(#"{"steps": [{"key": "offer", "done": true}], "missing": []}"#.utf8))
        #expect(done.missing.isEmpty)
    }

    @Test func theEntryMatchesTheMock() throws {
        try #require(Self.appSources != nil)
        let setup = Self.source("OfferingsSetup.swift")
        #expect(setup.contains("\"Two offerings, same 5 steps each\""))
        #expect(setup.contains("\"Set up one, then the other. You can edit both later.\""))
        #expect(setup.contains("\"Offerings, courts, availability\""))
        #expect(setup.contains("\"Five steps. You can edit them later.\""))
        #expect(setup.contains("entryStart(\"Set up coaching\", .coaching, id: \"offering.entry.start.coaching\")"))
        #expect(setup.contains("EPPageScreen(title: nil, header: { EPPageHeader(title: \"Offerings setup\", back: { dismiss() }) })"), "one Back, and the band over the full width")
        #expect(setup.contains("EPPageScreen(title: nil, header: { EPPageHeader(title: \"Next steps\""))
        #expect(setup.contains(".accessibilityIdentifier(\"offering.entry.skip\")"))
    }

    @Test func theStepsValidateBeforeNext() throws {
        try #require(Self.appSources != nil)
        let setup = Self.source("OfferingsSetup.swift")
        #expect(setup.contains("toasts.warn(\"Add a price.\", seconds: 6)"))
        #expect(setup.contains("toasts.warn(\"Add a group size and per-player price.\", seconds: 6)"))
        #expect(setup.contains("toasts.warn(\"Mark at least one hour.\", seconds: 6)"))
        #expect(setup.contains("toasts.warn(\"Pick a court.\", seconds: 6)"))
        #expect(setup.contains("toasts.warn(\"Pick at least one way to get paid.\", seconds: 6)"))
        #expect(setup.contains("toasts.warn(\"Add your Venmo or Zelle.\", seconds: 6)"))
    }

    @Test func theWizardStartsAtTheFirstMissingStep() throws {
        try #require(Self.appSources != nil)
        let setup = Self.source("OfferingsSetup.swift")
        #expect(setup.contains("SetupResume.firstMissingStep(rateCents: rate, minutes: minutes, missing: flow?.missing ?? [])"))
        #expect(setup.contains("Text(\"Finish setup so people can book you.\")"))
        #expect(setup.contains(".onboarding(step: \"offerings\", direct: true)"))
    }

    @Test func resumeLandsOnPriceWithoutHoursPayWithoutAMethodAndStartWithNothing() {
        #expect(SetupResume.firstMissingStep(rateCents: 8000, minutes: 60, missing: ["hours", "pay"]) == 2)
        #expect(SetupResume.firstMissingStep(rateCents: 8000, minutes: 60, missing: ["pay"]) == 3)
        #expect(SetupResume.firstMissingStep(rateCents: nil, minutes: nil, missing: ["offer", "hours", "pay"]) == 1)
        #expect(SetupResume.firstMissingStep(rateCents: 8000, minutes: 60, missing: []) == 1)
    }

    @Test func resumeAndDirectViewsSetSettingsOnlyAfterTheStepsArrive() throws {
        try #require(Self.appSources != nil)
        let setup = Self.source("OfferingsSetup.swift")
        for view in ["struct OfferingsDirectView: View {", "struct OfferingsResumeView: View {"] {
            guard let start = setup.range(of: view) else { Issue.record("\(view) not found"); return }
            let tail = String(setup[start.lowerBound...])
            guard let steps = tail.range(of: "flow = steps"), let settings = tail.range(of: "settings = loaded") else {
                Issue.record("load order not found after \(view)"); return
            }
            #expect(steps.lowerBound < settings.lowerBound, "\(view) builds the wizard with the steps in hand")
        }
    }
}
