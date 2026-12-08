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
        current = toast
        self.action = action
        AccessibilityNotification.Announcement(toast.message).post()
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
        overlay(alignment: .bottom) { ToastLayer(toasts: toasts, bottom: 24) }
    }
}

private struct ToastLayer: View {
    let toasts: Toasts
    var bottom: CGFloat = 96

    var body: some View {
        ZStack(alignment: .bottom) {
            if let toast = toasts.current {
                ToastView(toast: toast, dismiss: { toasts.dismiss() }, act: { toasts.runAction() })
                    .padding(.horizontal)
                    .padding(.bottom, bottom)
                    .transition(.offset(y: 16).combined(with: .opacity))
                    .id(toast.id)
            }
        }
        .animation(.snappy, value: toasts.current)
    }
}

private struct ToastView: View {
    let toast: Toasts.Toast
    let dismiss: () -> Void
    let act: () -> Void
    @State private var settled = false

    private var isSuccess: Bool { toast.kind == .success }

    @ViewBuilder private var toastSurface: some View {
        if isSuccess {
            RoundedRectangle(cornerRadius: 14).fill(EP.tintMint)
        } else {
            RoundedRectangle(cornerRadius: 14).fill(.regularMaterial)
        }
    }

    var body: some View {
        HStack(alignment: .center, spacing: 10) {
            Button(action: dismiss) {
                HStack(alignment: .firstTextBaseline, spacing: 10) {
                    Image(systemName: toast.kind == .error ? "exclamationmark.circle.fill" : "checkmark.circle.fill")
                        .foregroundStyle(isSuccess ? EP.green : Color.red)
                    Text(toast.message)
                        .font(.subheadline)
                        .foregroundStyle(isSuccess ? AnyShapeStyle(EP.ink) : AnyShapeStyle(.primary))
                        .multilineTextAlignment(.leading)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("toast")
            .accessibilityHint("Dismiss")
            if let label = toast.actionLabel {
                Button(label, action: act)
                    .font(.subheadline.weight(.semibold))
                    .buttonStyle(.borderless)
                    .foregroundStyle(EP.green)
                    .overlay { RoundedRectangle(cornerRadius: 8, style: .continuous).strokeBorder(EP.green, lineWidth: 1).padding(.horizontal, -8).padding(.vertical, -4).allowsHitTesting(false) }
                    .accessibilityIdentifier("toast.action")
            }
        }
        .padding(14)
        .background { toastSurface }
        .shadow(color: .black.opacity(0.12), radius: 10, y: 4)
        .allowsHitTesting(settled)
        .task {
            try? await Task.sleep(for: .milliseconds(450))
            settled = true
        }
    }
}
