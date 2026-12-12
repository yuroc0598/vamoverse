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

    @Test(.enabled(if: FamilyAddF15Tests.appSources != nil)) func theAddChildPaneUsesTheLeadingTitlePageHeader() {
        let family = Self.source("FamilyScreen.swift")
        for token in ["EPPageScreen(title: nil, header: {", "EPPageHeader(title: \"Add your child\", back: { goBack() })",
                      "AddJuniorSection(reload: reload, added: { addOpener = false; pane = .index })"] {
            #expect(family.contains(token), "\(token)")
        }
    }

    @Test(.enabled(if: FamilyAddF15Tests.appSources != nil)) func theJuniorPageUsesTheAvatarPageHeaderWithoutADuplicateNameHeading() {
        let family = Self.source("FamilyScreen.swift")
        for token in ["EPPageHeader(title: junior.displayName, back: { pane = .index }",
                      "Avatar(name: junior.displayName, photoUrl: junior.photoUrl, size: 26)"] {
            #expect(family.contains(token), "\(token)")
        }
        #expect(!family.contains("family.identity"), "the header carries the name, so the gray in-content heading goes")
    }
}
