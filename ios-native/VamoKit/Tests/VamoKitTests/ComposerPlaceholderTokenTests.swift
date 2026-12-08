import Foundation
import Testing
@testable import VamoKit

struct ComposerPlaceholderTokenTests {
    private static func source(_ name: String) -> String {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let url = directory.appendingPathComponent("Vamoverse", isDirectory: true).appendingPathComponent(name)
        return (try? String(contentsOf: url, encoding: .utf8)) ?? ""
    }

    @Test func theComposerPlaceholderIsTheSharedSecondaryTextRoleAndClearsFourPointFiveOnWhite() {
        #expect(EmeraldPearl.contrast(EPColor(EmeraldPearl.readable), over: EmeraldPearl.white) >= 4.5, "token arithmetic only (the shared secondary text over white); not a mounted measurement")
    }

    @Test(.enabled(if: !ComposerPlaceholderTokenTests.source("Components.swift").isEmpty)) func onlyTheChatComposerPassesAPlaceholderColorAndOtherFieldsKeepTheSystemPlaceholder() {
        let components = Self.source("Components.swift")
        #expect(components.contains("    var placeholderColor: UIColor? = nil\n") && components.contains("hint.textColor = placeholderColor ?? UIColor { $0.userInterfaceStyle == .dark ? .placeholderText : UIColor(EP.readable) }"))
        #expect(components.components(separatedBy: "placeholderColor").count - 1 == 2)
        let inbox = Self.source("InboxScreens.swift")
        #expect(inbox.contains("onSelection: selectionHandler, placeholderColor: UIColor(EP.readable))"))
        #expect(inbox.components(separatedBy: "placeholderColor:").count - 1 == 1)
        #expect(inbox.contains("MultilineField(label: \"Message\", placeholder: \"Message\", text: textBinding, lines: 1...5, doneBar: false, identifier: \"conversation.composer\", focusRequest: focusRequest,"))
        for name in ["CrewScreen.swift", "EventForm.swift", "EventScreens.swift", "GroupDetailsEditScreen.swift", "GroupDetailsScreen.swift", "OfferingScreens.swift"] {
            #expect(!Self.source(name).contains("placeholderColor"), "\(name)")
        }
    }
}
