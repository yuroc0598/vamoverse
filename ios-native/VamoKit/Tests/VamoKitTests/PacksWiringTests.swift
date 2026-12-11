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

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    @Test func theAppSourceAnchorIsPresentWhenTheVerificationRunRequiresIt() {
        let required = ProcessInfo.processInfo.environment["VAMO_REQUIRE_APP_SOURCES"] == "1"
        #expect(Self.appSources != nil || !required)
    }

    @Test(.enabled(if: PacksWiringTests.appSources != nil)) func theHostsAreTheNamedInsertionPointsAndNoHostFileIsTouched() {
        let packs = Self.source("PacksScreens.swift")
        for token in ["struct LessonsPacksHost: View {\n    var hittingOnly = false", "struct ProviderPacksSection: View {\n    let packs: [CreditPackage]\n    let provider: PublicSchedule.Provider\n    var invite: String? = nil\n    var onPurchased: @MainActor () async -> Void = {}"] {
            #expect(packs.contains(token), "\(token)")
        }
        for name in ["Navigator.swift", "MainTabs.swift", "MeScreen.swift", "SettingsScreens.swift"] { #expect(!Self.source(name).contains("PackEditorScreen"), "\(name)") }
        #expect(!Self.source("Navigator.swift").contains("LessonsPacksHost"))
        let navigatorPackLines = Self.source("Navigator.swift").split(separator: "\n").filter({ $0.contains("pack") }).map(String.init)
        #expect(navigatorPackLines == ["        case .packEditor(let id, let hittingOnly): PackEditorRoute(packId: id, hittingOnly: hittingOnly)"])
    }

    @Test(.enabled(if: PacksWiringTests.appSources != nil)) func theListShowsEveryPackWithItsStateAndANewPackRowThroughTheTypedCommands() {
        let packs = Self.source("PacksScreens.swift")
        for token in ["session.api.run(.packagesList, NoInput())", "PackText.terms(pack)", "PackText.summary(pack)", "PackText.state(active: pack.active)", "Text(PackText.newPack)", "PackText.heading",
                      "\"packs.new\"", "\"packs.row.\\(pack.id)\"", "PackDraft(pack)", "PackDraft.fresh(hittingOnly: hittingOnly)"] {
            #expect(packs.contains(token), "\(token)")
        }
        #expect(packs.components(separatedBy: "session.api.run(").count - 1 == 4)
        for token in ["NavigationLink(value: AppLink.packEditor(id: pack.id, hittingOnly: hittingOnly))", "NavigationLink(value: AppLink.packEditor(id: nil, hittingOnly: hittingOnly))",
                      "struct PackEditorRoute: View {", "PackDraft.fresh(hittingOnly: hittingOnly)", "PackDraft(pack)", ".packEditor"] {
            #expect(packs.contains(token), "\(token)")
        }
        #expect(!packs.contains("NavigationLink {"))
        for token in ["session.api.run(.packagesList, NoInput())", "session.api.run(.packSave, input)", "session.api.run(.packagesBuy, PackageBuyInput(packageId: pack.id))"] { #expect(packs.contains(token), "\(token)") }
        #expect(!packs.contains("packagesSave") && !packs.contains("packages.delete"))
    }

    @Test(.enabled(if: PacksWiringTests.appSources != nil)) func theNewPackIdIsCreatedOncePerFormAndEveryAutosaveIsSingleFlightWithNoRefreshWhileEditing() {
        let packs = Self.source("PacksScreens.swift")
        #expect(packs.contains("_draft = State(initialValue: draft)") && packs.components(separatedBy: "PackDraft.fresh(").count - 1 == 1)
        for token in ["@State private var queue = PackSaveQueue()", "guard queue.requested() else { return false }", "again = queue.finished()", "if input != lastSaved {", "refresh: false", ".onChange(of: draft) { _, _ in scheduleSave() }",
                      "try? await Task.sleep(for: .milliseconds(400))", "if savedOnce { session.dataChanged() }", "PackText.status(isNew: draft.isNew, savedOnce: savedOnce, notice: notice)"] {
            #expect(packs.contains(token), "\(token)")
        }
        #expect(packs.components(separatedBy: "session.dataChanged()").count - 1 == 1)
    }

    @Test(.enabled(if: PacksWiringTests.appSources != nil)) func hidingIsAConfirmedActiveFalseSaveWithTheTruthfulCopyAndNeverADelete() {
        let packs = Self.source("PacksScreens.swift")
        for token in [".alert(PackText.hideTitle, isPresented: $confirmingHide)", "Button(PackText.hideConfirm, role: .destructive) { Task { await hide() } }", "Text(PackText.hideBody)", "draft = draft.hidden()", "toasts.success(PackText.hiddenToast)",
                      "if exists && draft.active {", "Text(PackText.hideAction)", "\"packs.hide\"", "Toggle(PackText.showOnProfile, isOn: $draft.active)"] {
            #expect(packs.contains(token), "\(token)")
        }
        #expect(!packs.contains("Delete") && !packs.contains("delete") && !packs.contains("Pack deleted"))
    }

    @Test(.enabled(if: PacksWiringTests.appSources != nil)) func theEditorHasEveryApprovedFieldAndShowsLengthOnlyWhereItIsSold() {
        let packs = Self.source("PacksScreens.swift")
        for token in ["KeypadField(label: \"Name\"", "\"Lesson type\"", "ForEach(PackKind.allCases, id: \\.self)", "FindPill(title: kind.label, selected: draft.kinds.contains(kind), wraps: true) { draft.toggle(kind) }", "if PackKinds.needsDuration(draft.kinds) {",
                      "EPSegmented(selection: $draft.lengthMinutes, options: draft.lengthOptions.map", "Text(\"Number of lessons\")", "draft.setLessons(draft.lessons - 1)", "draft.setLessons(draft.lessons + 1)", "KeypadField(label: \"Price\", text: $draft.priceText, alignment: .natural)", "draft.perLessonHint",
                      "EPSegmented(selection: $draft.validDays, options: draft.validityOptions.map", "FieldErrorText(error: fieldError, field: \"priceCents\")",
                      "PackBox {", ".toggleStyle(EPToggleStyle())", "alignment: .natural)"] {
            #expect(packs.contains(token), "\(token)")
        }
        for label in ["Name", "Lesson type", "Length", "Number of lessons", "Price", "Valid for"] {
            #expect(packs.contains("Text(\"\(label)\").font(.subheadline).epText(.primary)"), "\(label)")
        }
    }

    @Test(.enabled(if: PacksWiringTests.appSources != nil)) func thePublicSectionShowsEveryActivePackWithItsOwnBuyAndHidesForTheCoachAndForUnpaidProviders() {
        let packs = Self.source("PacksScreens.swift")
        for token in ["if provider.acceptsPayments && !packs.isEmpty {", "ForEach(packs) { pack in row(pack) }", "if !isSelf {", "Button(\"Buy \\(VamoFormat.money(pack.priceCents))\") { buy(pack) }", "PackText.publicTerms(pack)", "PackText.publicSummary(pack)",
                      "visitorSignUp.start(Resume(link: .provider(slug: provider.slug, invite: invite)))", "HostedPage(url: link.checkoutUrl)", ".checkoutSession($checkout) { _ in Task { await onPurchased() } }", "\"packs.buy.\\(pack.id)\""] {
            #expect(packs.contains(token), "\(token)")
        }
        #expect(!packs.contains("durationMinutes != nil") && !packs.contains("kinds == [\"private\"]") && packs.components(separatedBy: ".checkoutSession(").count - 1 == 1)
    }

    @Test(.enabled(if: PacksWiringTests.appSources != nil)) func theScreenFileHasNoHexColorOrPaletteOfItsOwn() {
        let packs = Self.source("PacksScreens.swift")
        #expect(packs.range(of: #"#[0-9A-Fa-f]{6}"#, options: .regularExpression) == nil && packs.range(of: #"Color\((hex|red):"#, options: .regularExpression) == nil && !packs.contains(".colorScheme") && !packs.contains("FindFlow"))
    }
}
