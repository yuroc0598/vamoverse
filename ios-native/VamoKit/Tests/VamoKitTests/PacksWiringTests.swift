import Foundation
import Testing
@testable import VamoKit

struct PacksWiringTests {
    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("PacksScreens.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) throws -> String {
        let root = try #require(appSources)
        return try String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)
    }

    private static func section(of text: String, from start: String, to end: String) -> String {
        guard let from = text.range(of: start), let to = text.range(of: end, range: from.upperBound..<text.endIndex) else { return "" }
        return String(text[from.lowerBound..<to.lowerBound])
    }

    @Test func theAppSourceAnchorIsPresentWhenTheVerificationRunRequiresIt() {
        let required = ProcessInfo.processInfo.environment["VAMO_REQUIRE_APP_SOURCES"] == "1"
        #expect(Self.appSources != nil || !required)
    }

    @Test(.enabled(if: PacksWiringTests.appSources != nil)) func theHostsAreTheNamedInsertionPointsAndNoHostFileIsTouched() throws {
        let packs = try Self.source("PacksScreens.swift")
        for token in ["struct LessonsPacksHost: View {\n    var hittingOnly = false", "struct ProviderPacksSection: View {\n    let packs: [CreditPackage]\n    let provider: PublicSchedule.Provider\n    var invite: String? = nil\n    var onPurchased: @MainActor () async -> Void = {}"] {
            #expect(packs.contains(token), "\(token)")
        }
        for name in ["Navigator.swift", "MainTabs.swift", "MeScreen.swift", "SettingsScreens.swift"] { let text = try Self.source(name); #expect(!text.contains("PackEditorScreen"), "\(name)") }
        let navigator = try Self.source("Navigator.swift")
        #expect(!navigator.contains("LessonsPacksHost"))
        let navigatorPackLines = navigator.split(separator: "\n").filter({ $0.contains("packEditor") }).map(String.init)
        #expect(navigatorPackLines == ["        case .packEditor(let id, let hittingOnly): PackEditorRoute(packId: id, hittingOnly: hittingOnly)"])
    }

    @Test(.enabled(if: PacksWiringTests.appSources != nil)) func theListShowsEveryPackWithItsStateAndANewPackRowThroughTheTypedCommands() throws {
        let packs = try Self.source("PacksScreens.swift")
        for token in ["session.api.run(.listPackages, NoInput())", "PackText.summary(pack)", "Text(VamoFormat.money(pack.priceCents))", "PackText.state(active: pack.active)", "Text(PackText.newPack)", "PackText.heading",
                      "\"packs.new\"", "\"packs.row.\\(pack.id)\"", "PackDraft(pack)", "PackDraft.fresh(hittingOnly: hittingOnly)"] {
            #expect(packs.contains(token), "\(token)")
        }
        #expect(packs.components(separatedBy: "session.api.run(").count - 1 == 5)
        for token in ["NavigationLink(value: AppLink.packEditor(id: pack.id, hittingOnly: pack.kinds == [\"hitting\"]))", "NavigationLink(value: AppLink.packEditor(id: nil, hittingOnly: hittingOnly))",
                      "struct PackEditorRoute: View {", "PackDraft.fresh(hittingOnly: hittingOnly)", "PackDraft(pack)", ".packEditor"] {
            #expect(packs.contains(token), "\(token)")
        }
        #expect(!packs.contains("NavigationLink {"))
        for token in ["session.api.run(.listPackages, NoInput())", "paySheet = .pack(pack: pack, coachFirst: first"] { #expect(packs.contains(token), "\(token)") }
        #expect(!packs.contains("packagesSave") && !packs.contains("packages.delete"))
    }

    @Test(.enabled(if: PacksWiringTests.appSources != nil)) func theNewPackIdIsCreatedOncePerFormAndEveryAutosaveIsSingleFlightWithNoRefreshWhileEditing() throws {
        let packs = try Self.source("PacksScreens.swift")
        #expect(packs.contains("_draft = State(initialValue: draft)") && packs.components(separatedBy: "PackDraft.fresh(").count - 1 == 1)
        for token in ["@State private var queue = PackSaveQueue()", "guard queue.requested() else { return false }", "again = queue.finished()", "if input != lastSaved {", "refresh: false", ".onChange(of: draft) { _, _ in scheduleSave() }",
                      "try? await Task.sleep(for: .milliseconds(400))", "if savedOnce { session.dataChanged() }", "PackText.status(isNew: draft.isNew, savedOnce: savedOnce, notice: notice)"] {
            #expect(packs.contains(token), "\(token)")
        }
        #expect(packs.components(separatedBy: "session.dataChanged()").count - 1 == 1)
    }

    @Test(.enabled(if: PacksWiringTests.appSources != nil)) func hidingIsAConfirmedActiveFalseSaveWithTheTruthfulCopyAndNeverADelete() throws {
        let packs = try Self.source("PacksScreens.swift")
        for token in [".alert(PackText.hideTitle, isPresented: $confirmingHide)", "Button(PackText.hideConfirm, role: .destructive) { Task { await hide() } }", "Text(PackText.hideBody)", "draft = draft.hidden()", "toasts.success(PackText.hiddenToast)",
                      "if exists && draft.active {", "Text(PackText.hideAction)", "\"packs.hide\"", "Toggle(PackText.showOnProfile, isOn: $draft.active)"] {
            #expect(packs.contains(token), "\(token)")
        }
        let hide = Self.section(of: packs, from: "private func hide() async {", to: "private func remove() async {")
        #expect(!hide.isEmpty && !hide.contains("removePackage") && !hide.contains("delete") && !hide.contains("Delete"), "hiding saves, the separate Delete stays out of it")
    }

    @Test(.enabled(if: PacksWiringTests.appSources != nil)) func theEditorHasEveryApprovedFieldAndShowsLengthOnlyWhereItIsSold() throws {
        let packs = try Self.source("PacksScreens.swift")
        for token in ["KeypadField(label: \"Name\"", "\"Lesson type\"", "ForEach(PackKind.allCases, id: \\.self)", "FindPill(title: kind.label, selected: draft.kinds.contains(kind), wraps: true) { draft.toggle(kind) }", "if PackKinds.needsDuration(draft.kinds) {",
                      "EPSegmented(selection: $draft.lengthMinutes, options: draft.lengthOptions.map", "Text(draft.countLabel)", "draft.setLessons(draft.lessons - 1)", "draft.setLessons(draft.lessons + 1)", "KeypadField(label: \"Price\", text: $draft.priceText, alignment: .natural)", "draft.perLessonHint",
                      "EPSegmented(selection: $draft.validDays, options: draft.validityOptions.map", "FieldErrorText(error: fieldError, field: \"priceCents\")",
                      "PackBox {", ".toggleStyle(EPToggleStyle(showLabel: false))", "alignment: .natural)"] {
            #expect(packs.contains(token), "\(token)")
        }
        for label in ["Name", "Lesson type", "Length", "Valid for"] {
            #expect(packs.contains("Text(\"\(label)\").font(.subheadline).epText(.primary)"), "\(label)")
        }
        for label in ["draft.countLabel", "draft.priceLabel"] {
            #expect(packs.contains("Text(\(label)).font(.subheadline).epText(.primary)"), "\(label)")
        }
    }

    @Test(.enabled(if: PacksWiringTests.appSources != nil)) func thePublicSectionShowsEveryActivePackWithItsOwnBuyAndHidesForTheCoachAndForUnpaidProviders() throws {
        let packs = try Self.source("PacksScreens.swift")
        for token in ["if provider.acceptsPayments && !packs.isEmpty {", "ForEach(packs) { pack in row(pack) }", "if !isSelf {", "Button(\"Buy\") { buy(pack) }", "PackText.publicTerms(pack)", "Text(VamoFormat.money(pack.priceCents))",
                      "visitorSignUp.start(Resume(link: .provider(slug: provider.slug, invite: invite)))", "paySheet = .pack(pack: pack, coachFirst: first", ".checkoutSession($checkout) { _ in Task { await onPurchased() } }", "\"packs.buy.\\(pack.id)\""] {
            #expect(packs.contains(token), "\(token)")
        }
        let pay = try Self.source("PackPaySheet.swift")
        #expect(pay.contains("PackText.publicSummary(pack)") && pay.contains("PackText.useByLine(kinds: pack.kinds"), "the pay sheet names the number and the kinds")
        #expect(!packs.contains("durationMinutes != nil") && !packs.contains("kinds == [\"private\"]") && packs.components(separatedBy: ".checkoutSession(").count - 1 == 1)
    }

    @Test(.enabled(if: PacksWiringTests.appSources != nil)) func theScreenFileHasNoHexColorOrPaletteOfItsOwn() throws {
        let packs = try Self.source("PacksScreens.swift")
        #expect(packs.range(of: #"#[0-9A-Fa-f]{6}"#, options: .regularExpression) == nil && packs.range(of: #"Color\((hex|red):"#, options: .regularExpression) == nil && !packs.contains(".colorScheme") && !packs.contains("FindFlow"))
    }
}
