import Foundation
import Testing
@testable import VamoKit

struct FamilyAddF15Tests {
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

    @Test(.enabled(if: FamilyAddF15Tests.appSources != nil)) func theAddChildPaneUsesTheCenteredFamilyHeader() {
        let family = Self.source("FamilyScreen.swift")
        for token in ["FamilyHeader(title: title, back: { goBack() })",
                      "AddJuniorSection(reload: reload, added: { addOpener = false; pane = .index }, siblings: juniors)"] {
            #expect(family.contains(token), "\(token)")
        }
        #expect(!family.contains("EPPageHeader(title: \"Add your child\""), "the add pane wears the centered header now")
    }

    @Test(.enabled(if: FamilyAddF15Tests.appSources != nil)) func theChildPaneTitlesTheFirstNameWithoutAnAvatarHeader() {
        let family = Self.source("FamilyScreen.swift")
        #expect(family.contains("if let name = juniors.first(where: { $0.id == id }).map({ firstWord($0.displayName) }), !name.isEmpty { return name }"))
        #expect(!family.contains("EPPageHeader(title: junior.displayName") && !family.contains("Avatar(name: junior.displayName, photoUrl: junior.photoUrl, size: 26)"))
        #expect(!family.contains("family.identity"), "the header carries the name, so the gray in-content heading goes")
    }
}
