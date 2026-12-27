import Foundation
import Testing
@testable import VamoKit

struct FamilyPaneWiringTests {
    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("FamilyScreen.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    private static func section(of text: String, from start: String, to end: String) -> String {
        guard let from = text.range(of: start), let to = text.range(of: end, range: from.upperBound..<text.endIndex) else { return "" }
        return String(text[from.lowerBound..<to.lowerBound])
    }

    @Test(.enabled(if: FamilyPaneWiringTests.appSources != nil)) func theFamilyScreenIsAnIndexThatOpensOneOwnedChildOrTheAddFormAndBacksOutLocally() {
        let family = Self.source("FamilyScreen.swift")
        for token in ["private enum Pane: Equatable {", "case child(String)", "Button { pane = .child(junior.id) } label: { kidRow(junior) }", ".accessibilityIdentifier(\"family.kid\")", ".accessibilityIdentifier(\"family.add\")",
                      "FamilyHeader(title: title, back: { goBack() })", "private struct FamilyHeader: View {", ".accessibilityIdentifier(\"family.back\")",
                      "AddJuniorSection(reload: reload, added: { addOpener = false; pane = .index }, siblings: juniors)", "JuniorSection(junior: junior, reload: reload, siblings: juniors, removed: { pane = .index })",
                      "AddChildIcon()",
                      ".toggleStyle(EPToggleStyle())"] {
            #expect(family.contains(token), "\(token)")
        }
        #expect(!family.contains("NavigationLink"), "no pushed child route, so no child identifier travels in a link")
    }

    @Test(.enabled(if: FamilyPaneWiringTests.appSources != nil)) func aChildThatIsNoLongerManagedFallsBackToTheIndexAndANewSessionResetsTheScreen() {
        let family = Self.source("FamilyScreen.swift")
        #expect(family.contains("if case .child(let id) = pane, !juniors.contains(where: { $0.id == id }) { return .index }"))
        #expect(family.contains("if let kid, juniors.contains(where: { $0.id == kid }) { pane = .child(kid) } else if startsOnAdd { pane = .add }"))
        let loaded = family.range(of: "Loaded(load:")
        let identity = family.range(of: "        .id(meScope(session) ?? \"\")")
        let hub = family.range(of: "FamilyHub(welcome:")
        #expect(loaded != nil && identity != nil && hub != nil && hub!.lowerBound > loaded!.lowerBound && identity!.lowerBound > hub!.lowerBound, "the session identity wraps Loaded itself, so a new session never paints the old cached children")
        #expect(!family.contains("                .id(meScope(session)"), "not only the hub")
    }

    @Test(.enabled(if: FamilyPaneWiringTests.appSources != nil)) func theEstablishedAddAnchorOpensTheAddFormEvenWithNoChildren() {
        let family = Self.source("FamilyScreen.swift")
        #expect(family.contains("static let add = \"add\"") && family.contains("if kid == FamilyAnchor.add { pane = .add; addOpener = true }"))
        #expect(AppLink.parse("/settings/family#add") == .family(welcome: false, kid: "add"))
        #expect(AppLink.parse("/settings/family#ply_1") == .family(welcome: false, kid: "ply_1"))
        #expect(AppLink.parse("/settings/family") == .family(welcome: false))
    }

    @Test(.enabled(if: FamilyPaneWiringTests.appSources != nil)) func anAddFormLandedOnFromAnOpenerGoesBackToTheOpenerAndOrdinaryBackStaysLocal() {
        let family = Self.source("FamilyScreen.swift")
        for token in ["@State private var addOpener = false", "if kid == FamilyAnchor.add { pane = .add; addOpener = true }", "if shown == .add && addOpener {", "dismiss()", "pane = .index"] {
            #expect(family.contains(token), "\(token)")
        }
        #expect(family.contains("startsOnAdd: welcome || navigator.resume?.backAfterAddingChild == true"), "resume and welcome keep landing on Add with a local Back")
        #expect(!family.contains("addOpener = true } else if startsOnAdd"), "only the explicit add anchor counts as an opener")
    }

    @Test(.enabled(if: FamilyPaneWiringTests.appSources != nil)) func theChildPaneEditsNameYearLevelAndGenderWithSaveOnlyAndARemoveCard() {
        let family = Self.source("FamilyScreen.swift")
        let editor = Self.section(of: family, from: "private struct JuniorSection: View {", to: "struct BirthYearSheet: View {")
        for token in ["FormField(\"Name\", text: $name, contentType: .name, capitalization: .words, identifier: \"family.editName\")",
                      "Text(\"Birth year\")", ".accessibilityIdentifier(\"family.birthYear\")",
                      "Text(\"Level (optional)\")", "RatingScreen(player: junior, reload: reload, close: { ratingShown = false })",
                      "Text(\"Gender\")", ".accessibilityIdentifier(\"family.gender\")",
                      "Button(action: save)",
                      ".buttonStyle(EPButtonStyle(role: .primary))",
                      ".accessibilityIdentifier(\"family.save\")",
                      "FamilyField(error: nameError)",
                      "Text(verbatim: ",
                      "toasts.success(\"Saved.\")",
                      "Text(\"Remove \\(first)\").foregroundStyle(SagePaint.destructive)",
                      ".accessibilityIdentifier(\"family.remove\")",
                      "FamilyAskCopy.removeMessage(first: first, openRequests: junior.openRequests)",
                      "Button(\"View \\(first)’s bookings\") { navigator.open(AppLink.parse(\"/calendar?player=\\(junior.id)\"), isProvider: session.account?.isProvider ?? false) }",
                      "if error.reason == \"kid_has_upcoming\"", "if error.reason == \"kid_payments_settling\"",
                      "UpdatePlayerInput(playerId: junior.id, displayName: newName, birthDate: newBirthDate, gender: newGender, ntrp: RatingScreen.numberOrEmpty(junior.ntrp), utrSingles: RatingScreen.numberOrEmpty(junior.utrSingles), utrDoubles: RatingScreen.numberOrEmpty(junior.utrDoubles), wtn: RatingScreen.numberOrEmpty(junior.wtn), utrProfileId: junior.utrProfileId, tier: junior.tier, birthYear: newBirthYear"] {
            #expect(editor.contains(token), "\(token)")
        }
        #expect(editor.contains("newBirthDate = \"\\(year)\" + birthDate.dropFirst(4)"), "an exact birth date keeps its month and day")
        #expect(!editor.contains("LearnerHistorySection(") && !editor.contains("ProgressRadarView("))
    }

    @Test(.enabled(if: FamilyPaneWiringTests.appSources != nil)) func theAddChildResumeStillOpensTheFormAndReturnsToTheCaller() {
        let family = Self.source("FamilyScreen.swift")
        for token in ["if navigator.resume?.backAfterAddingChild == true {", "navigator.resume?.playerIds.append(newJunior.id)", "navigator.resume?.backAfterAddingChild = false", "navigator.pop()"] {
            #expect(family.contains(token), "\(token)")
        }
        #expect(family.contains(".onDisappear { if navigator.resume?.backAfterAddingChild == true { navigator.resume = nil } }"))
        #expect(family.contains("Avatar(name: junior.displayName, photoUrl: junior.photoUrl, size: 40)"))
    }
}
