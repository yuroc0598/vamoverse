import Foundation
import Testing
@testable import VamoKit

/// UX6 text-colour audit: every light-appearance secondary or destructive text draws the shared Secondary Text (#61686B), Ink or Badge Red role,
/// and every dark branch keeps the previous system value. Source pins plus colour arithmetic over the real foreground/background pairs.
struct SecondaryTextAuditTests {
    private static let directory: URL = {
        var url = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { url.deleteLastPathComponent() }
        return url.appendingPathComponent("Vamoverse", isDirectory: true)
    }()

    private static func source(_ name: String) -> String { (try? String(contentsOf: directory.appendingPathComponent(name), encoding: .utf8)) ?? "" }
    private static var present: Bool { !source("SagePaint.swift").isEmpty }
    private static var files: [String] {
        ((try? FileManager.default.contentsOfDirectory(atPath: directory.path)) ?? []).filter { $0.hasSuffix(".swift") && $0 != "SagePaint.swift" }.sorted()
    }

    @Test func theSecondaryAndDestructiveRolesClearFourPointFiveOnTheirRealSurfacesByArithmetic() {
        let text = EPColor(EmeraldPearl.readable)
        for (surface, name) in [(EmeraldPearl.white, "white page"), (EmeraldPearl.tintMint, "Mint Tint card"), (EmeraldPearl.headerMint, "Header Mint")] {
            #expect(EmeraldPearl.contrast(text, over: surface) >= 4.5, "Secondary Text over \(name)")
        }
        #expect(EmeraldPearl.contrast(EPColor(EmeraldPearl.red), over: EmeraldPearl.white) >= 4.5 && EmeraldPearl.contrast(EPColor(EmeraldPearl.red), over: EmeraldPearl.tintMint) >= 4.5, "Badge Red destructive label")
        #expect(EmeraldPearl.contrast(EPColor(EmeraldPearl.ink), over: EmeraldPearl.white) >= 4.5)
        #expect(EmeraldPearl.readable == 0x61686B && EmeraldPearl.red == 0xA7202D, "colour arithmetic only; not a mounted measurement")
    }

    @Test(.enabled(if: SecondaryTextAuditTests.present)) func theRolesAreSharedInLightAndTheSystemValueInDark() {
        let paint = Self.source("SagePaint.swift")
        for token in ["static let secondaryText = Color.epRole(EP.readable, dark: .secondary)", "static let destructive = Color.epRole(EP.red, dark: .red)",
                      "var body: some View { Text(title).foregroundStyle(SagePaint.secondaryText) }", "var body: some View { content.foregroundStyle(SagePaint.secondaryText) }"] {
            #expect(paint.contains(token), "\(token)")
        }
    }

    @Test(.enabled(if: SecondaryTextAuditTests.present)) func noCallerDrawsSystemSecondaryTextOrASystemGrayHeaderOrFooter() {
        var offenders: [String] = []
        let paint = Self.source("SagePaint.swift")
        #expect(paint.contains("struct SageHeader: View") && paint.contains("Text(title).foregroundStyle(SagePaint.secondaryText)"), "SageHeader draws secondary")
        #expect(Self.source("SessionsScreen.swift").contains("Text(title).font(.footnote.weight(.bold)).tracking(0.5).textCase(.uppercase).foregroundStyle(SagePaint.secondaryText)"), "sectionHeader draws secondary")
        #expect(Self.source("ManageSessionScreen.swift").contains("private var playersHeader"), "players header is the reviewed custom header")
        for name in Self.files {
            let text = Self.source(name)
            if text.contains(".foregroundStyle(.secondary)") { offenders.append("\(name): .foregroundStyle(.secondary)") }
            for marker in ["} header: {", "} footer: {"] {
                var rest = Substring(text)
                while let r = rest.range(of: marker) {
                    let after = rest[r.upperBound...]
                    let head = after.drop(while: { $0.isWhitespace })
                    let forth = String(after.prefix(500))
                    let ok = head.hasPrefix("SageCopy {") || head.hasPrefix("SageHeader(") || head.hasPrefix("sectionHeader(") || head.hasPrefix("playersHeader")
                        || (head.hasPrefix("Text(") && forth.contains("SagePaint.secondaryText"))
                        || (head.hasPrefix("HStack {") && forth.contains("SageHeader("))
                    if !ok { offenders.append("\(name): \(marker) not a shared header") }
                    rest = after
                }
            }
            var scan = Substring(text)
            while let r = scan.range(of: "Section(") {
                let before = scan[..<r.lowerBound]
                let isMember = before.last.map { $0.isLetter || $0.isNumber || $0 == "_" } ?? false
                let after = scan[r.upperBound...]
                if !isMember, !after.hasPrefix("header:"), !after.hasPrefix("footer:"), !after.hasPrefix("isExpanded"), !after.hasPrefix(")"), let close = after.firstIndex(of: "\n") {
                    let line = after[..<close]
                    if line.hasSuffix(") {") { offenders.append("\(name): Section(...) string header: \(line.prefix(60))") }
                }
                scan = after
            }
        }
        #expect(offenders.isEmpty, "\(offenders.joined(separator: "; "))")
    }

    @Test(.enabled(if: SecondaryTextAuditTests.present)) func theNamedSettingsSurfacesDrawTheApprovedRoles() {
        let me = Self.source("MeScreen.swift")
        let help = Self.source("HelpSupportScreens.swift")
        #expect(help.contains("Text(ContactUsCopy.placeholder)\n                                    .epText(.secondary)"), "Contact us placeholder")
        #expect(help.contains("Text(entry.text)\n                                .font(.subheadline)\n                                .epText(.primary)"), "Help body")
        #expect(help.contains("EPSectionHeading(entry.title)"), "Help headings")
        let settings = Self.source("SettingsScreens.swift")
        let flow = Self.source("DeleteAccountFlow.swift")
        #expect(flow.contains("Button(\"Continue to verification\") { onContinue() }") && flow.contains(".disabled(!blockers.canDelete)") && flow.contains(".accessibilityIdentifier(\"account.delete.continue\")"), "Continue gates on the server blockers")
        #expect(settings.contains("permanently removes your profile") && flow.contains("Then you can delete the account.") && settings.contains(".font(.subheadline)\n                .foregroundStyle(EP.text(.primary, on: .white))"), "Delete description (Ink, as in frame 89) and the cancel-first line")
        let calendar = Self.source("CalendarScreen.swift")
        #expect(calendar.contains("Text(subtitle(provider))") && calendar.contains("EP.text(.secondary, on: .white)"), "Calendar sync provider status draws secondary")
        #expect(calendar.contains("Text(provider.title).font(.system(size: 17, weight: .semibold)).epText(.primary)"), "Calendar provider title draws primary")
        #expect(calendar.contains("Text(CalendarSyncCopy.chooseCalendar).font(.subheadline).epText(.secondary)"), "Calendar sheet instructions draw secondary")
        #expect(calendar.contains("cardId: \"calendar.disconnect.card\"") && !calendar.contains("actionTone:"), "Disconnect asks in a destructive card")
    }

    @Test(.enabled(if: SecondaryTextAuditTests.present)) func theSystemRenderedAlertAndDialogButtonsAreLeftToTheSystem() {
        let me = Self.source("MeScreen.swift")
        #expect(me.contains("Button(\"Sign out\", role: .destructive) { session.signOut() }"), "alert button is system chrome")
    }

    @Test(.enabled(if: SecondaryTextAuditTests.present)) func placeholdersUseTheSecondaryRoleInLightAndTheSystemPlaceholderInDark() {
        let components = Self.source("Components.swift")
        #expect(components.contains("UIColor { $0.userInterfaceStyle == .dark ? .placeholderText : UIColor(EP.readable) }"))
        #expect(components.components(separatedBy: "UIColor(EP.readable) }").count - 1 == 2, "field and multiline hint")
        for (file, token) in [("ChatSearchBand.swift", "prompt: Text(\"Search\").foregroundStyle(SagePaint.secondaryText)"), ("CrewScreen.swift", "prompt: Text(\"Search\").foregroundStyle(SagePaint.secondaryText)"),
                              ("ChatSearchScreen.swift", "prompt: Text(ChatSearchCopy.placeholder).foregroundStyle(SagePaint.secondaryText)"), ("AssistantSheet.swift", "prompt: Text(\"e.g. Move Tuesday’s group lesson to 7pm\").foregroundStyle(SagePaint.secondaryText)"),
                              ("CalendarAvailabilitySheet.swift", "prompt: Text(BlockCopy.notePlaceholder).foregroundStyle(SagePaint.secondaryText), axis: .vertical"), ("GroupDetailsEditScreen.swift", "prompt: Text(GroupDetailsEditCopy.time).foregroundStyle(SagePaint.secondaryText)"),
                              ("AdultGroupAdminViews.swift", "prompt: Text(AdultGroupAdminCopy.renameField).foregroundStyle(SagePaint.secondaryText)")] {
            #expect(Self.source(file).contains(token), "\(file)")
        }
    }

    @Test(.enabled(if: SecondaryTextAuditTests.present)) func noProminentTintedButtonGetsARedLabelOnItsRedFill() {
        #expect(EmeraldPearl.contrast(EPColor(EmeraldPearl.white), over: EmeraldPearl.red) >= 4.5, "the system on-fill label stays white on the Badge Red fill by arithmetic")
        var offenders: [String] = []
        for name in Self.files {
            let lines = Self.source(name).components(separatedBy: "\n")
            for (index, line) in lines.enumerated() where line.contains(".buttonStyle(.borderedProminent)") {
                var span: [String] = []
                var back = index
                while back >= max(0, index - 14) {
                    span.append(lines[back])
                    if lines[back].contains("Button(") { break }
                    back -= 1
                }
                if span.contains(where: { $0.contains("SagePaint.destructive)") && !$0.contains(".tint(SagePaint.destructive)") }) { offenders.append("\(name):\(index + 1)") }
            }
        }
        #expect(offenders.isEmpty, "red label on a prominent fill: \(offenders.joined(separator: ", "))")
        let components = Self.source("Components.swift")
        #expect(components.contains("} label: { Text(confirmLabel).frame(maxWidth: .infinity) }\n                    .buttonStyle(.borderedProminent)\n                    .tint(SagePaint.destructive)"), "ReasonSheet confirmation keeps the system on-fill label on the Badge Red fill")
        #expect(!components.contains("Text(confirmLabel).foregroundStyle"))
        #expect(Self.source("BookingScreen.swift").contains("Button(role: .destructive) { Task { await cancel() } } label: { Text(detail.cancelLabel ?? shortCancelLabel).frame(maxWidth: .infinity) }") && Self.source("BookingScreen.swift").contains(".buttonStyle(EPButtonStyle(role: .destructive))"), "immediate cancel keeps the destructive style")
    }
}
