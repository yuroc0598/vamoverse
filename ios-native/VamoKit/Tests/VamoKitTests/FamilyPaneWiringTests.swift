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
                      ".navigationBarBackButtonHidden(shown != .index)", "Button { pane = .index } label: { Label(\"Family\", systemImage: \"chevron.left\") }", ".accessibilityIdentifier(\"family.back\")",
                      "AddJuniorSection(reload: reload, added: { pane = .index })", "JuniorSection(junior: junior, reload: reload, removed: { pane = .index })"] {
            #expect(family.contains(token), "\(token)")
        }
        #expect(!family.contains("NavigationLink"), "no pushed child route, so no child identifier travels in a link")
    }

    @Test(.enabled(if: FamilyPaneWiringTests.appSources != nil)) func aChildThatIsNoLongerManagedFallsBackToTheIndexAndANewSessionResetsTheScreen() {
        let family = Self.source("FamilyScreen.swift")
        #expect(family.contains("if case .child(let id) = pane, !juniors.contains(where: { $0.id == id }) { return .index }"))
        #expect(family.contains("if let kid, juniors.contains(where: { $0.id == kid }) { pane = .child(kid) } else if startsOnAdd { pane = .add }"))
        #expect(family.contains(".id(meScope(session) ?? \"\")"))
    }

    @Test(.enabled(if: FamilyPaneWiringTests.appSources != nil)) func theAddChildResumeStillOpensTheFormAndReturnsToTheCaller() {
        let family = Self.source("FamilyScreen.swift")
        #expect(family.contains("startsOnAdd: welcome || navigator.resume?.backAfterAddingChild == true"))
        for token in ["if navigator.resume?.backAfterAddingChild == true {", "navigator.resume?.playerIds.append(added.id)", "navigator.resume?.backAfterAddingChild = false", "navigator.pop()"] {
            #expect(family.contains(token), "\(token)")
        }
        #expect(family.contains(".onDisappear { if navigator.resume?.backAfterAddingChild == true { navigator.resume = nil } }"))
        #expect(family.contains("PhotoButton(playerId: junior.id, name: junior.displayName, photoUrl: junior.photoUrl, size: 56, saved: reload)"))
    }
}
