import Foundation
import Testing
@testable import VamoKit

struct ToastSuccessStyleTests {
    private static func source(_ name: String) -> String {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let url = directory.appendingPathComponent("Vamoverse", isDirectory: true).appendingPathComponent(name)
        return (try? String(contentsOf: url, encoding: .utf8)) ?? ""
    }

    private static func count(of needle: String, in text: String) -> Int { text.components(separatedBy: needle).count - 1 }

    private static func section(of text: String, from start: String, to end: String) -> String {
        guard let from = text.range(of: start), let to = text.range(of: end, range: from.upperBound..<text.endIndex) else { return "" }
        return String(text[from.lowerBound..<to.lowerBound])
    }

    private static var view: String {
        let toasts = source("Toasts.swift")
        guard let from = toasts.range(of: "private struct ToastView: View {") else { return "" }
        return String(toasts[from.lowerBound...])
    }

    @Test func theToastIsDeepSageWithWhiteTextAndTheApprovedGeometry() {
        #expect(EmeraldPearl.toast.fill == EmeraldPearl.green && EmeraldPearl.toast.foreground == EmeraldPearl.white && EmeraldPearl.toast.actionBorder == EmeraldPearl.white)
        #expect(EmeraldPearl.contrast(EPColor(EmeraldPearl.toast.foreground), over: EmeraldPearl.toast.fill) >= 5.2, "white on Deep Sage by colour arithmetic only (about 5.24:1); this is not a mounted measurement")
        typealias G = EmeraldPearl.Geometry
        #expect(G.toastRadius == 14 && G.toastBottomInset == 12 && G.toastMaxWidth == 330 && G.toastHorizontalPadding == 16 && G.toastVerticalPadding == 10)
    }

    @Test(.enabled(if: !ToastSuccessStyleTests.view.isEmpty)) func theToastViewIsOneDeepSageSurfaceWithWhiteCenteredMessageForEveryKind() {
        let view = Self.view
        #expect(view.contains(".background(RoundedRectangle(cornerRadius: EmeraldPearl.Geometry.toastRadius, style: .continuous).fill(EP.green))"))
        #expect(view.contains(".foregroundStyle(EP.white)") && view.contains(".font(.system(size: 14, weight: .semibold))") && view.contains(".multilineTextAlignment(.center)"))
        #expect(view.contains(".frame(maxWidth: EmeraldPearl.Geometry.toastMaxWidth)") && view.contains(".padding(.horizontal, EmeraldPearl.Geometry.toastHorizontalPadding)") && view.contains(".padding(.vertical, EmeraldPearl.Geometry.toastVerticalPadding)"))
        #expect(!view.contains("regularMaterial") && !view.contains("Color.red") && !view.contains(".shadow(") && !view.contains("EP.tintMint") && !view.contains("isSuccess"))
        #expect(!view.contains("Color.green") && !view.contains("EP.lime") && !view.contains("EP.deep"))
    }

    @Test(.enabled(if: !ToastSuccessStyleTests.view.isEmpty)) func theActionKeepsTheRealButtonCallbackAndIdentifierWithAWhiteOnePointOutlineThatDoesNotChangeLayout() {
        let view = Self.view
        let action = Self.section(of: view, from: "if let label = toast.actionLabel {", to: "        .foregroundStyle(EP.white)")
        #expect(!action.isEmpty)
        #expect(action.contains("Button(label, action: act)") && action.contains(".font(.system(size: 14, weight: .semibold))") && action.contains(".buttonStyle(.borderless)"))
        #expect(action.contains("RoundedRectangle(cornerRadius: 8, style: .continuous).strokeBorder(EP.white, lineWidth: 1).padding(.horizontal, -8).padding(.vertical, -4).allowsHitTesting(false)"))
        #expect(action.contains(".accessibilityIdentifier(\"toast.action\")"))
        #expect(!action.contains("underline") && !action.contains("buttonStyle(.plain)") && !action.contains("buttonStyle(.bordered"))
    }

    @Test(.enabled(if: !ToastSuccessStyleTests.view.isEmpty)) func theErrorToastKeepsTheSameSurfaceAndAddsOnlyANoncolorCue() {
        let view = Self.view
        let cue = Self.section(of: view, from: "if toast.kind == .error {", to: "Text(toast.message)")
        #expect(cue.contains("Image(systemName: \"exclamationmark.circle\").accessibilityHidden(true)"), "a white glyph, hidden from VoiceOver, that is shown for errors only")
        #expect(Self.count(of: "exclamationmark.circle", in: view) == 1 && !view.contains("checkmark"), "the success toast has no glyph and is unchanged")
        #expect(view.contains(".fill(EP.green)") && view.contains(".foregroundStyle(EP.white)"), "errors share the Deep Sage surface and white text")
        let toasts = Self.source("Toasts.swift")
        #expect(toasts.contains("func error(_ error: APIError) { show(.init(kind: .error, message: error.plainMessage)) }"), "the original actionable copy is untouched")
        #expect(toasts.contains("try? await Task.sleep(for: .seconds(seconds ?? (toast.kind == .error ? 6 : 3)))"), "timing is untouched")
    }

    @Test(.enabled(if: !ToastSuccessStyleTests.source("Toasts.swift").isEmpty)) func timingAnnouncementDismissHitGateHostsAndProducersAreUnchanged() {
        let toasts = Self.source("Toasts.swift")
        #expect(toasts.contains("AccessibilityNotification.Announcement(toast.kind == .error ? \"Error: \\(toast.message)\" : toast.message).post()") && Self.count(of: "AccessibilityNotification.Announcement(", in: toasts) == 1, "exactly one announcement, prefixed for errors")
        #expect(toasts.contains("try? await Task.sleep(for: .seconds(seconds ?? (toast.kind == .error ? 6 : 3)))"))
        #expect(toasts.contains("show(.init(kind: .success, message: message, actionLabel: actionLabel), action: action, seconds: 8)"))
        #expect(toasts.contains("func success(_ message: String) { show(.init(kind: .success, message: message)) }") && toasts.contains("func error(_ error: APIError) { show(.init(kind: .error, message: error.plainMessage)) }"))
        #expect(toasts.contains(".allowsHitTesting(settled)") && toasts.contains("try? await Task.sleep(for: .milliseconds(450))"))
        #expect(toasts.contains("ToastView(toast: toast, dismiss: { toasts.dismiss() }, act: { toasts.runAction() })"))
        #expect(toasts.contains(".accessibilityIdentifier(\"toast\")") && toasts.contains(".accessibilityHint(\"Dismiss\")"))
        #expect(!toasts.contains(".shadow(") && toasts.contains(".padding(.bottom, EmeraldPearl.Geometry.toastBottomInset)"))
        #expect(toasts.contains("overlay(alignment: .bottom) { ToastLayer(toasts: toasts) }") && !toasts.contains("ToastLayer(toasts: toasts, bottom") && !toasts.contains("var bottom: CGFloat") && toasts.contains("ZStack(alignment: .bottom)"))
        #expect(toasts.contains(".transition(.offset(y: 16).combined(with: .opacity))") && toasts.contains(".animation(.snappy, value: toasts.current)"))
    }

    @Test(.enabled(if: !ToastSuccessStyleTests.source("MainTabs.swift").isEmpty)) func everyErrorSheetShowsItsOwnToasts() {
        let covered = ["EventCampActions.swift", "ClassWaitlistSection.swift", "GroupReportScreen.swift", "AddToGroupSheet.swift", "CoachProfileEdit.swift", "MoveStatusScreen.swift", "InviteSheet.swift", "SessionCancelSheet.swift", "CoachMoveSheet.swift", "EditSessionForm.swift", "FamilyAskSheet.swift"]
        for name in covered {
            let text = Self.source(name)
            #expect(text.contains("toasts.error") || text.contains("toasts.warn"), "\(name) still calls for toasts")
            #expect(text.contains(".toastLayer(toasts)"), "\(name) shows its own toasts above the sheet")
        }
        #expect(Self.source("CoachProfileEdit.swift").components(separatedBy: ".toastLayer(toasts)").count == 3, "both coach sheets show their own toasts")
    }

    @Test(.enabled(if: !ToastSuccessStyleTests.source("MainTabs.swift").isEmpty)) func theTwoSheetHostsAndTheRootHostAreStillTheOnlyToastHosts() {
        #expect(Self.source("MainTabs.swift").contains(".toastLayer(toasts)") && Self.source("LessonsScreen.swift").contains(".toastLayer(toasts)") && Self.source("VamoverseApp.swift").contains(".toastOverlay(toasts)"))
    }
}
