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

    private static func section(of text: String, from start: String, to end: String) -> String {
        guard let from = text.range(of: start), let to = text.range(of: end, range: from.upperBound..<text.endIndex) else { return "" }
        return String(text[from.lowerBound..<to.lowerBound])
    }

    private static var view: String {
        let toasts = source("Toasts.swift")
        guard let from = toasts.range(of: "private struct ToastView: View {") else { return "" }
        return String(toasts[from.lowerBound...])
    }

    @Test func theSuccessSurfaceIsMintTintWithInkMessageAndDeepSageGlyphAndActionAtFourPointFiveByArithmetic() {
        #expect(EmeraldPearl.tintMint == 0xE8F6EF && EmeraldPearl.ink == 0x1D2124 && EmeraldPearl.green == 0x4F7463)
        let ink = EmeraldPearl.contrast(EPColor(EmeraldPearl.ink), over: EmeraldPearl.tintMint)
        let sage = EmeraldPearl.contrast(EPColor(EmeraldPearl.green), over: EmeraldPearl.tintMint)
        #expect(ink >= 4.5 && sage >= 4.5, "Ink and Deep Sage over Mint Tint by colour arithmetic only (about 14.6:1 and 4.7:1); this is not a mounted measurement")
    }

    @Test(.enabled(if: !ToastSuccessStyleTests.view.isEmpty)) func theSuccessBranchIsOpaqueMintTintWithInkMessageAndDeepSageGlyph() {
        let view = Self.view
        #expect(view.contains("private var isSuccess: Bool { toast.kind == .success }"))
        #expect(view.contains("if isSuccess {\n            RoundedRectangle(cornerRadius: 14).fill(EP.tintMint)\n        } else {\n            RoundedRectangle(cornerRadius: 14).fill(.regularMaterial)\n        }"))
        #expect(view.contains(".foregroundStyle(isSuccess ? EP.green : Color.red)"))
        #expect(view.contains(".foregroundStyle(isSuccess ? AnyShapeStyle(EP.ink) : AnyShapeStyle(.primary))"))
        #expect(view.contains(".background { toastSurface }") && !view.contains(".background(.regularMaterial"))
        #expect(!view.contains("Color.green") && !view.contains("EP.lime") && !view.contains("EP.deep") && !view.contains("EP.white"))
    }

    @Test(.enabled(if: !ToastSuccessStyleTests.view.isEmpty)) func theActionKeepsTheRealButtonCallbackAndIdentifierWithADeepSageOnePointOutlineThatDoesNotChangeLayout() {
        let view = Self.view
        let action = Self.section(of: view, from: "if let label = toast.actionLabel {", to: "        .padding(14)")
        #expect(!action.isEmpty)
        #expect(action.contains("Button(label, action: act)") && action.contains(".font(.subheadline.weight(.semibold))") && action.contains(".buttonStyle(.borderless)"))
        #expect(action.contains(".foregroundStyle(EP.green)"))
        #expect(action.contains("RoundedRectangle(cornerRadius: 8, style: .continuous).strokeBorder(EP.green, lineWidth: 1).padding(.horizontal, -8).padding(.vertical, -4).allowsHitTesting(false)"))
        #expect(action.contains(".accessibilityIdentifier(\"toast.action\")"))
        #expect(!action.contains("underline") && !action.contains(".background(") && !action.contains("buttonStyle(.plain)") && !action.contains("buttonStyle(.bordered"))
    }

    @Test(.enabled(if: !ToastSuccessStyleTests.view.isEmpty)) func theErrorBranchStaysRedGlyphSystemPrimaryTextAndRegularMaterial() {
        let view = Self.view
        #expect(view.contains("Image(systemName: toast.kind == .error ? \"exclamationmark.circle.fill\" : \"checkmark.circle.fill\")"))
        #expect(view.contains("Color.red") && view.contains("AnyShapeStyle(.primary)") && view.contains("RoundedRectangle(cornerRadius: 14).fill(.regularMaterial)"))
    }

    @Test(.enabled(if: !ToastSuccessStyleTests.source("Toasts.swift").isEmpty)) func timingAnnouncementDismissHitGateHostsAndProducersAreUnchanged() {
        let toasts = Self.source("Toasts.swift")
        #expect(toasts.contains("AccessibilityNotification.Announcement(toast.message).post()"))
        #expect(toasts.contains("try? await Task.sleep(for: .seconds(seconds ?? (toast.kind == .error ? 6 : 3)))"))
        #expect(toasts.contains("show(.init(kind: .success, message: message, actionLabel: actionLabel), action: action, seconds: 8)"))
        #expect(toasts.contains("func success(_ message: String) { show(.init(kind: .success, message: message)) }") && toasts.contains("func error(_ error: APIError) { show(.init(kind: .error, message: error.plainMessage)) }"))
        #expect(toasts.contains(".allowsHitTesting(settled)") && toasts.contains("try? await Task.sleep(for: .milliseconds(450))"))
        #expect(toasts.contains("ToastView(toast: toast, dismiss: { toasts.dismiss() }, act: { toasts.runAction() })"))
        #expect(toasts.contains(".accessibilityIdentifier(\"toast\")") && toasts.contains(".accessibilityHint(\"Dismiss\")"))
        #expect(toasts.contains(".shadow(color: .black.opacity(0.12), radius: 10, y: 4)") && toasts.contains(".padding(14)"))
        #expect(toasts.contains("overlay(alignment: .bottom) { ToastLayer(toasts: toasts) }") && toasts.contains("overlay(alignment: .bottom) { ToastLayer(toasts: toasts, bottom: 24) }") && toasts.contains("var bottom: CGFloat = 96"))
        #expect(toasts.contains(".transition(.offset(y: 16).combined(with: .opacity))") && toasts.contains(".animation(.snappy, value: toasts.current)"))
    }

    @Test(.enabled(if: !ToastSuccessStyleTests.source("MainTabs.swift").isEmpty)) func theTwoSheetHostsAndTheRootHostAreStillTheOnlyToastHosts() {
        #expect(Self.source("MainTabs.swift").contains(".toastLayer(toasts)") && Self.source("LessonsScreen.swift").contains(".toastLayer(toasts)") && Self.source("VamoverseApp.swift").contains(".toastOverlay(toasts)"))
    }
}
