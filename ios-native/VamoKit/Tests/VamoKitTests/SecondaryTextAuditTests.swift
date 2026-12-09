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
        for name in Self.files {
            let text = Self.source(name)
            if text.contains(".foregroundStyle(.secondary)") { offenders.append("\(name): .foregroundStyle(.secondary)") }
            for marker in ["} header: {", "} footer: {"] {
                var rest = Substring(text)
                while let r = rest.range(of: marker) {
                    let after = rest[r.upperBound...]
                    if !after.hasPrefix(" SageCopy {") { offenders.append("\(name): \(marker) not wrapped in SageCopy") }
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
        #expect(settings.contains("Button(role: .destructive) { typed = \"\"; asking = true } label: {\n                Text(\"Delete my account\")\n                    .font(.subheadline.weight(.semibold))\n                    .foregroundStyle(SagePaint.destructive)"), "outer Delete destructive label")
        #expect(settings.contains("SageCopy {\n                Text(\"Payment records are kept for accounting, without your details.\")\n                    .font(.footnote)") && settings.contains(".font(.subheadline)\n                .foregroundStyle(EP.text(.primary, on: .white))"), "Delete description (Ink, as in frame 89) and footer")
        let calendar = Self.source("CalendarScreen.swift")
        #expect(calendar.contains("Text(subtitle(provider)).font(.caption).epText(.secondary)"), "Calendar sync provider status")
        #expect(calendar.contains("Text(provider.title).font(.subheadline.weight(.semibold)).epText(.primary)") && calendar.contains("Text(instruction)") && calendar.contains(".epText(.secondary)"), "Calendar provider rows, sheet instructions")
        #expect(calendar.contains("Button(CalendarSyncCopy.disconnect, role: .destructive)"), "Disconnect stays destructive")
    }

    @Test(.enabled(if: SecondaryTextAuditTests.present)) func theSystemRenderedAlertAndDialogButtonsAreLeftToTheSystem() {
        let me = Self.source("MeScreen.swift")
        #expect(me.contains("Button(\"Sign out\", role: .destructive) { session.signOut() }"), "alert button is system chrome")
        #expect(Self.source("CalendarScreen.swift").contains("Button(CalendarSyncCopy.back, role: .cancel) {}"))
    }

    @Test(.enabled(if: SecondaryTextAuditTests.present)) func placeholdersUseTheSecondaryRoleInLightAndTheSystemPlaceholderInDark() {
        let components = Self.source("Components.swift")
        #expect(components.contains("UIColor { $0.userInterfaceStyle == .dark ? .placeholderText : UIColor(EP.readable) }"))
        #expect(components.components(separatedBy: "UIColor(EP.readable) }").count - 1 == 2, "field and multiline hint")
        for (file, token) in [("ChatSearchBand.swift", "prompt: Text(\"Search\").foregroundStyle(SagePaint.secondaryText)"), ("CrewScreen.swift", "prompt: Text(isHitterOnly ? \"Search players or parents\" : \"Search students or parents\").foregroundStyle(SagePaint.secondaryText)"),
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
        #expect(Self.source("BookingScreen.swift").contains("Button(role: .destructive) { Task { await cancel() } } label: { Text(detail.cancelLabel ?? shortCancelLabel).frame(maxWidth: .infinity) }\n                                .buttonStyle(.borderedProminent)"), "immediate cancel keeps the system on-fill label")
    }
}
