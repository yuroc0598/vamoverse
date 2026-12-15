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

    @Test(.enabled(if: FamilyPaneWiringTests.appSources != nil)) func theFamilyScreenIsAnIndexThatOpensOneOwnedChildOrTheAddFormAndBacksOutLocally() {
        let family = Self.source("FamilyScreen.swift")
        for token in ["private enum Pane: Equatable {", "case child(String)", "Button { pane = .child(junior.id) } label: { kidRow(junior) }", ".accessibilityIdentifier(\"family.kid\")", ".accessibilityIdentifier(\"family.add\")",
                      ".navigationBarBackButtonHidden(shown != .index)", "Button { goBack() } label: { Label(\"Family\", systemImage: \"chevron.left\") }", ".accessibilityIdentifier(\"family.back\")",
                      "AddJuniorSection(reload: reload, added: { addOpener = false; pane = .index })", "JuniorSection(junior: junior, tick: sectionTick, reload: reload, removed: { pane = .index })",
                      "Button { pane = .add } label: { HubLabel(title: \"Add your child\", symbol: \"person.badge.plus\").frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle()) }",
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

    @Test(.enabled(if: FamilyPaneWiringTests.appSources != nil)) func theAddChildResumeStillOpensTheFormAndReturnsToTheCaller() {
        let family = Self.source("FamilyScreen.swift")
        for token in ["if navigator.resume?.backAfterAddingChild == true {", "navigator.resume?.playerIds.append(newJunior.id)", "navigator.resume?.backAfterAddingChild = false", "navigator.pop()"] {
            #expect(family.contains(token), "\(token)")
        }
        #expect(family.contains(".onDisappear { if navigator.resume?.backAfterAddingChild == true { navigator.resume = nil } }"))
        #expect(family.contains("Avatar(name: junior.displayName, photoUrl: junior.photoUrl, size: 36)"))
    }
}
