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
        #expect(inbox.contains("onSelection: selectionHandler, placeholderColor: UIColor(EP.readable),"))
        #expect(inbox.components(separatedBy: "placeholderColor:").count - 1 == 1)
        #expect(inbox.contains("MultilineField(label: \"Message\", placeholder: placeholder, text: textBinding, lines: 1...5, doneBar: true, identifier: \"conversation.composer\", focusRequest: focusRequest,"))
        #expect(inbox.contains("placeholder: composerPlaceholder(conversation)"))
        for name in ["CrewScreen.swift", "EventForm.swift", "EventScreens.swift", "GroupDetailsEditScreen.swift", "GroupDetailsScreen.swift", "OfferingScreens.swift"] {
            #expect(!Self.source(name).contains("placeholderColor"), "\(name)")
        }
    }

    @Test(.enabled(if: !ComposerPlaceholderTokenTests.source("EventForm.swift").isEmpty)) func theEventFormUsesBoxedFieldsAndNoInlinePickers() {
        let form = Self.source("EventForm.swift")
        #expect(form.components(separatedBy: " Picker(").count - 1 == 2 && !form.contains("EPSegmented(selection: $d.kind"), "frames 06/07/118: camp and tournament are separate forms, no kind switcher")
        #expect(form.contains("Picker(\"Price\", selection:") && form.contains("Picker(\"Late fee after that\", selection:") && form.components(separatedBy: ".pickerStyle(.segmented)").count - 1 == 2, "only the price mode and the late fee pick segmented")
        #expect(form.contains("FormBoxedPicker(label: \"For\"") && form.contains("CourtPicker(courtId: $d.courtId") && form.components(separatedBy: "FormDayPair(firstLabel: \"First day\", first: $d.startDate, lastLabel: \"Last day\", last: $d.endDate, lowerBoundLast: d.startDate").count - 1 == 2, "frames 06/07/118 boxed selects and paired dates, camp and tournament each")
        let pair = form.components(separatedBy: "struct FormDayPair: View {").last?.components(separatedBy: "\n}\n").first ?? ""
        #expect(pair.components(separatedBy: "FormBoxedDate(label: ").count - 1 == 2 && pair.contains("HStack(spacing: 16) {") && pair.components(separatedBy: "showsPicker: false").count - 1 == 2 && pair.components(separatedBy: "FormDatePicker(").count - 1 == 2, "two boxed days side by side, the opened month below them in full width")
        #expect(!form.contains(" DatePicker("), "frames 06/07 date/time fields render boxed, never bare rows")
        let components = Self.source("Components.swift")
        #expect(components.contains("struct FormBoxedPicker<") && components.contains("struct FormBoxedDate"), "boxed field chrome lives beside FormField")
        #expect(components.contains("var boxed = false"), "boxed chrome is opt-in; unflagged forms keep current chrome")
    }

    @Test(.enabled(if: !ComposerPlaceholderTokenTests.source("Components.swift").isEmpty)) func theComposerClearsSentTextOnAFocusedField() {
        let components = Self.source("Components.swift")
        #expect(components.contains("if (!view.isFirstResponder || onTextEdit != nil || text.isEmpty), view.markedTextRange == nil, view.text != text {"))
        #expect(components.contains("coordinator.applying = true"))
        #expect(components.contains("view.text = text"))
        #expect(components.contains("coordinator.hint?.isHidden = !text.isEmpty"))
    }
}
