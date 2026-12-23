import SwiftUI
import VamoKit

@MainActor @Observable
final class Toasts {
    struct Toast: Identifiable, Equatable {
        enum Kind { case error, success }
        let id = UUID()
        let kind: Kind
        let message: String
        var actionLabel: String? = nil
    }

    private(set) var current: Toast?
    private(set) var action: (@MainActor () async -> Void)?
    var alert: String?
    private var dismissal: Task<Void, Never>?

    func error(_ error: APIError) { show(.init(kind: .error, message: error.plainMessage)) }
    func warn(_ message: String, seconds: Int = 30) { show(.init(kind: .error, message: message), seconds: seconds) }
    func success(_ message: String) { show(.init(kind: .success, message: message)) }

    func success(_ message: String, actionLabel: String, action: @escaping @MainActor () async -> Void) {
        show(.init(kind: .success, message: message, actionLabel: actionLabel), action: action, seconds: 8)
    }

    func runAction() {
        guard let action else { return }
        dismiss()
        Task { await action() }
    }

    func markedPaid(_ result: MarkPaidResult, session: SessionStore, undo: @escaping @MainActor () async throws(APIError) -> UnmarkPaidResult) {
        let message = result.message ?? Labels.shared.markPaidCopy("done", fallback: "Marked paid")
        success(message, actionLabel: result.undoLabel ?? Labels.shared.markPaidCopy("undo", fallback: "Undo")) { [weak self] in
            do throws(APIError) {
                let undone = try await undo()
                session.dataChanged()
                self?.success(undone.message ?? Labels.shared.markPaidCopy("undone", fallback: "Back to not paid"))
            } catch {
                session.handle(error)
                self?.error(error)
            }
        }
    }

    func dismiss() {
        dismissal?.cancel()
        current = nil
        action = nil
    }

    private func show(_ toast: Toast, action: (@MainActor () async -> Void)? = nil, seconds: Int? = nil) {
        guard toast.message != APIError.superseded.message else { return }
        current = toast
        self.action = action
        AccessibilityNotification.Announcement(toast.kind == .error ? "Error: \(toast.message)" : toast.message).post()
        dismissal?.cancel()
        dismissal = Task { [weak self] in
            try? await Task.sleep(for: .seconds(seconds ?? (toast.kind == .error ? 6 : 3)))
            guard !Task.isCancelled else { return }
            self?.current = nil
        }
    }
}

extension View {
    func toastOverlay(_ toasts: Toasts) -> some View {
        alert(toasts.alert ?? "", isPresented: Binding { toasts.alert != nil } set: { if !$0 { toasts.alert = nil } }) { Button("OK") {} }
        .overlay(alignment: .bottom) { ToastLayer(toasts: toasts) }
    }
}

extension View {
    func toastLayer(_ toasts: Toasts) -> some View {
        overlay(alignment: .bottom) { ToastLayer(toasts: toasts) }
    }
}

private struct ToastLayer: View {
    let toasts: Toasts

    var body: some View {
        GeometryReader { geo in
            ZStack(alignment: .bottom) {
                if let toast = toasts.current {
                    ToastView(toast: toast, dismiss: { toasts.dismiss() }, act: { toasts.runAction() })
                        .padding(.horizontal)
                        .padding(.bottom, EmeraldPearl.Geometry.toastBottomInset)
                        .offset(y: Self.dockDrop(parentBottom: geo.frame(in: .global).maxY))
                        .transition(.offset(y: 16).combined(with: .opacity))
                        .id(toast.id)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottom)
        }
        .allowsHitTesting(toasts.current != nil)
        .animation(.snappy, value: toasts.current)
    }

    private static func dockDrop(parentBottom: CGFloat) -> CGFloat {
        let screenH = UIApplication.shared.connectedScenes
            .compactMap { $0 as? UIWindowScene }
            .flatMap(\.windows)
            .first(where: \.isKeyWindow)?.bounds.height ?? 0
        guard screenH > 0 else { return 0 }
        return max(0, screenH - parentBottom + EmeraldPearl.Geometry.toastBottomInset - 13)
    }
}

private struct ToastView: View {
    let toast: Toasts.Toast
    let dismiss: () -> Void
    let act: () -> Void
    @State private var settled = false

    var body: some View {
        HStack(alignment: .center, spacing: 10) {
            Button(action: dismiss) {
                HStack(spacing: 8) {
                    if toast.kind == .error {
                        Image(systemName: "exclamationmark.circle").accessibilityHidden(true)
                    }
                    Text(toast.message)
                        .font(.system(size: 14, weight: .semibold))
                        .multilineTextAlignment(.center)
                        .lineLimit(4)
                        .accessibilityLabel(toast.message)
                }
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("toast")
            .accessibilityHint("Dismiss")
            if let label = toast.actionLabel {
                Button(label, action: act)
                    .font(.system(size: 14, weight: .semibold))
                    .buttonStyle(.borderless)
                    .overlay { RoundedRectangle(cornerRadius: 8, style: .continuous).strokeBorder(EP.white, lineWidth: 1).padding(.horizontal, -8).padding(.vertical, -4).allowsHitTesting(false) }
                    .padding(.horizontal, 8)
                    .accessibilityIdentifier("toast.action")
            }
        }
        .foregroundStyle(EP.white)
        .padding(.horizontal, EmeraldPearl.Geometry.toastHorizontalPadding)
        .padding(.vertical, EmeraldPearl.Geometry.toastVerticalPadding)
        .background(RoundedRectangle(cornerRadius: EmeraldPearl.Geometry.toastRadius, style: .continuous).fill(EP.green))
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: EmeraldPearl.Geometry.toastMaxWidth)
        .allowsHitTesting(settled)
        .task {
            try? await Task.sleep(for: .milliseconds(450))
            settled = true
        }
    }
}
